import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 제안함 수정 잠금 + 직접 쓰기 회수(2026-12-02, 202612020006) — 마이그레이션 정적 확인 + 실제 역할로 읽기 · 쓰기.
 * 문서: docs/engineering/05-rls-permissions.md 「제안함 직접 쓰기 회수 · 수정 잠금(2026-12-02)」
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/staff-suggestions-lock-revoke.test.ts
 */

const FILE = "202612020006_staff_suggestions_lock_and_revoke.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const TABLES = [
  "staff_suggestions",
  "staff_suggestion_references",
  "staff_suggestion_comments",
  "staff_suggestion_events",
] as const;

const NEW_SIG = "uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, text, text[], uuid[]";

describe("제안함 잠금 · 회수 — 파일", () => {
  it("예전 12개 인자 함수를 지우고 작성자 인자를 받는 새 함수를 만든다", () => {
    expect(CODE).toContain(
      "drop function if exists public.update_staff_suggestion(\n  uuid, uuid, text, text, text, uuid, uuid, text, uuid, text, text[], uuid[]\n);",
    );
    expect(CODE).toMatch(/p_author uuid/);
    expect(CODE).toMatch(/and created_by_user_id = p_author\s+and status = 'submitted';/);
    expect(CODE).toMatch(/if not found then\s+raise exception 'suggestion_locked'/);
    expect(CODE).toMatch(/security definer\s+set search_path = public/);
  });

  it("실행 권한은 service_role 만", () => {
    expect(CODE).toContain(`revoke all on function public.update_staff_suggestion(\n  ${NEW_SIG}\n) from public, anon, authenticated;`);
    expect(CODE).toContain(`grant execute on function public.update_staff_suggestion(\n  ${NEW_SIG}\n) to service_role;`);
  });

  it("anon 은 네 표 권한을 모두 잃고, authenticated 는 select 만 남는다", () => {
    const anon = CODE.match(/revoke all on table([^;]*)from anon;/)?.[1] ?? "";
    const revoke = CODE.match(/revoke insert, update, delete, truncate, references, trigger on table([^;]*)from authenticated;/)?.[1] ?? "";
    const grant = CODE.match(/grant select on table([^;]*)to authenticated;/)?.[1] ?? "";
    for (const t of TABLES) {
      expect(anon, t).toContain(`public.${t}`);
      expect(revoke, t).toContain(`public.${t}`);
      expect(grant, t).toContain(`public.${t}`);
    }
    expect(CODE).not.toMatch(/grant (insert|update|delete|all)/i);
    expect(CODE).not.toMatch(/create policy|drop policy|alter policy/);
  });

  it("파일 전체가 한 거래(begin; … commit;)", () => {
    const body = CODE.trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 실제 역할로 — PGlite
// ─────────────────────────────────────────────────────────────────────────────

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";
const AUTHOR = "00000000-0000-4000-8000-000000000001";
const RECIPIENT = "00000000-0000-4000-8000-000000000002";
const REF_A = "00000000-0000-4000-8000-000000000003";
const REF_B = "00000000-0000-4000-8000-000000000004";
const SUG = "10000000-0000-4000-8000-000000000001";

/** 적용 전 운영과 같은 모양 — 예전 12개 인자 함수 + 표 단위 쓰기 grant + 읽기 정책(조건은 줄였다). */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema public, auth to anon, authenticated, service_role;

  create table public.staff_suggestions (id uuid primary key, organization_id uuid not null,
    created_by_user_id uuid not null, recipient_user_id uuid not null, status text not null default 'submitted',
    title text not null, body text not null, category text, property_id uuid, property_name text,
    room_id uuid, room_label text, image_urls text[] not null default '{}');
  create table public.staff_suggestion_references (organization_id uuid not null, suggestion_id uuid not null,
    user_id uuid not null, primary key (suggestion_id, user_id));
  create table public.staff_suggestion_comments (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
    suggestion_id uuid not null, created_by_user_id uuid not null, body text not null);
  create table public.staff_suggestion_events (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
    suggestion_id uuid not null, actor_user_id uuid not null, status text not null);

  alter table public.staff_suggestions enable row level security;
  alter table public.staff_suggestion_references enable row level security;
  alter table public.staff_suggestion_comments enable row level security;
  alter table public.staff_suggestion_events enable row level security;

  create policy "participants can read staff suggestions" on public.staff_suggestions for select
    using (created_by_user_id = auth.uid() or recipient_user_id = auth.uid());
  create policy "participants can read staff suggestion references" on public.staff_suggestion_references for select using (true);
  create policy "participants can read staff suggestion comments" on public.staff_suggestion_comments for select using (true);
  create policy "participants can read staff suggestion events" on public.staff_suggestion_events for select using (true);

  grant all on all tables in schema public to anon, authenticated, service_role;

  create or replace function public.update_staff_suggestion(
    p_id uuid, p_org uuid, p_title text, p_body text, p_category text, p_recipient uuid, p_property_id uuid,
    p_property_name text, p_room_id uuid, p_room_label text, p_image_urls text[], p_reference_ids uuid[]
  ) returns uuid[] language plpgsql security definer set search_path = public as $fn$
  begin
    update public.staff_suggestions set title = p_title where id = p_id and organization_id = p_org;
    return '{}'::uuid[];
  end; $fn$;
  grant execute on function public.update_staff_suggestion(
    uuid, uuid, text, text, text, uuid, uuid, text, uuid, text, text[], uuid[]
  ) to service_role;

  insert into public.staff_suggestions (id, organization_id, created_by_user_id, recipient_user_id, title, body)
    values ('${SUG}', '${ORG}', '${AUTHOR}', '${RECIPIENT}', 'before', 'body');
  insert into public.staff_suggestion_references values ('${ORG}', '${SUG}', '${REF_A}');
  insert into public.staff_suggestion_comments (organization_id, suggestion_id, created_by_user_id, body)
    values ('${ORG}', '${SUG}', '${AUTHOR}', 'c');
  insert into public.staff_suggestion_events (organization_id, suggestion_id, actor_user_id, status)
    values ('${ORG}', '${SUG}', '${RECIPIENT}', 'reviewing');
`;

async function asRole<T>(db: Db, role: "anon" | "authenticated" | "service_role", uid: string | null, run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
  await db.exec(`set role ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
}

async function errorOf(run: () => Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { code: e.code ?? "unknown", message: e.message ?? "" };
  }
}

function callUpdate(db: Db, author: string, title: string, refs: string[]) {
  return db.query<{ old: string[] }>(
    `select public.update_staff_suggestion($1, $2, $3, $4, 'body2', null, $5, null, null, null, null, '{}'::text[], $6::uuid[]) as old`,
    [SUG, ORG, author, title, RECIPIENT, `{${refs.join(",")}}`],
  );
}

const WRITES = [
  `insert into public.staff_suggestions (id, organization_id, created_by_user_id, recipient_user_id, title, body) values (gen_random_uuid(), '${ORG}', '${AUTHOR}', '${RECIPIENT}', 'x', 'y')`,
  `update public.staff_suggestions set status = 'completed'`,
  `delete from public.staff_suggestions`,
  `insert into public.staff_suggestion_references values ('${ORG}', '${SUG}', '${REF_B}')`,
  `delete from public.staff_suggestion_references`,
  `insert into public.staff_suggestion_comments (organization_id, suggestion_id, created_by_user_id, body) values ('${ORG}', '${SUG}', '${AUTHOR}', 'x')`,
  `update public.staff_suggestion_comments set body = 'x'`,
  `insert into public.staff_suggestion_events (organization_id, suggestion_id, actor_user_id, status) values ('${ORG}', '${SUG}', '${AUTHOR}', 'completed')`,
  `truncate public.staff_suggestion_comments`,
  `truncate public.staff_suggestions cascade`,
];

describe("제안함 잠금 · 회수 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[staff-suggestions-lock-revoke] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("제안함 잠금 · 회수 — PGlite(실제 역할)", () => {
  let db: Db;
  let truncateBefore: { code: string; message: string } | null = { code: "unset", message: "" };

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    // 적용 전 빈틈 재현 — anon 이 TRUNCATE 를 할 수 있었다(거래 안에서 되돌림).
    truncateBefore = await asRole(db, "anon", null, async () => {
      await db.exec("begin");
      try {
        return await errorOf(() => db.query("truncate public.staff_suggestion_comments"));
      } finally {
        await db.exec("rollback");
      }
    });
    await db.exec(SQL);
    await db.exec(SQL); // 두 번 돌려도 같은 결과(멱등).
  }, 60_000);

  it("적용 전 — anon TRUNCATE 가 통과했다", () => {
    expect(truncateBefore).toBeNull();
  });

  it("함수는 새 서명 하나만 남는다", async () => {
    const { rows } = await db.query<{ args: string }>(
      "select pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'update_staff_suggestion'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].args).toMatch(/^p_id uuid, p_org uuid, p_author uuid,/);
  });

  it("접수 상태 + 작성자 본인 — 고치고 예전 참조를 돌려준다", async () => {
    const { rows } = await asRole(db, "service_role", null, () => callUpdate(db, AUTHOR, "after", [REF_B]));
    expect(rows[0].old).toEqual([REF_A]);
    const s = await db.query<{ title: string }>(`select title from public.staff_suggestions where id = '${SUG}'`);
    expect(s.rows[0].title).toBe("after");
    const r = await db.query<{ user_id: string }>(`select user_id from public.staff_suggestion_references where suggestion_id = '${SUG}'`);
    expect(r.rows.map((x) => x.user_id)).toEqual([REF_B]);
  });

  it("다른 사람이 작성자로 부르면 suggestion_locked — 참조도 그대로", async () => {
    const err = await asRole(db, "service_role", null, () => errorOf(() => callUpdate(db, RECIPIENT, "hijack", [])));
    expect(err?.message).toContain("suggestion_locked");
    const s = await db.query<{ title: string }>(`select title from public.staff_suggestions where id = '${SUG}'`);
    expect(s.rows[0].title).toBe("after");
    const r = await db.query(`select 1 from public.staff_suggestion_references where suggestion_id = '${SUG}'`);
    expect(r.rows).toHaveLength(1);
  });

  it("검토가 시작된 뒤 작성자 수정은 suggestion_locked — 참조 다시 쓰기도 되돌려진다", async () => {
    await db.query(`update public.staff_suggestions set status = 'reviewing' where id = '${SUG}'`);
    const err = await asRole(db, "service_role", null, () => errorOf(() => callUpdate(db, AUTHOR, "late", [REF_A])));
    expect(err?.message).toContain("suggestion_locked");
    const s = await db.query<{ title: string }>(`select title from public.staff_suggestions where id = '${SUG}'`);
    expect(s.rows[0].title).toBe("after");
    const r = await db.query<{ user_id: string }>(`select user_id from public.staff_suggestion_references where suggestion_id = '${SUG}'`);
    expect(r.rows.map((x) => x.user_id)).toEqual([REF_B]);
    await db.query(`update public.staff_suggestions set status = 'submitted' where id = '${SUG}'`);
  });

  it("authenticated · anon 은 함수를 부를 수 없다(42501)", async () => {
    expect((await asRole(db, "authenticated", AUTHOR, () => errorOf(() => callUpdate(db, AUTHOR, "x", []))))?.code).toBe("42501");
    expect((await asRole(db, "anon", null, () => errorOf(() => callUpdate(db, AUTHOR, "x", []))))?.code).toBe("42501");
  });

  it("authenticated — 쓰기 · truncate 는 권한 없음(42501)", async () => {
    for (const sql of WRITES) {
      const err = await asRole(db, "authenticated", AUTHOR, () => errorOf(() => db.query(sql)));
      expect({ sql, code: err?.code }).toEqual({ sql, code: "42501" });
    }
  });

  it("authenticated — select 는 되고 RLS 로 거른다", async () => {
    for (const t of TABLES) {
      const rows = await asRole(db, "authenticated", AUTHOR, async () => (await db.query(`select 1 from public.${t}`)).rows.length);
      expect({ t, rows }).toEqual({ t, rows: 1 });
    }
    const other = await asRole(db, "authenticated", "00000000-0000-4000-8000-000000000099", async () =>
      (await db.query("select 1 from public.staff_suggestions")).rows.length,
    );
    expect(other).toBe(0);
  });

  it("anon — 읽기 · 쓰기 · truncate 모두 권한 없음(42501)", async () => {
    for (const t of TABLES) {
      const err = await asRole(db, "anon", null, () => errorOf(() => db.query(`select 1 from public.${t}`)));
      expect({ t, code: err?.code }).toEqual({ t, code: "42501" });
      const tr = await asRole(db, "anon", null, () => errorOf(() => db.query(`truncate public.${t} cascade`)));
      expect({ t, code: tr?.code }).toEqual({ t, code: "42501" });
    }
  });

  it("service_role — 그대로 읽고 쓴다(서버 액션 경로)", async () => {
    const err = await asRole(db, "service_role", null, () =>
      errorOf(async () => {
        await db.query(`insert into public.staff_suggestion_comments (organization_id, suggestion_id, created_by_user_id, body) values ('${ORG}', '${SUG}', '${AUTHOR}', 'x')`);
        await db.query(`insert into public.staff_suggestion_events (organization_id, suggestion_id, actor_user_id, status) values ('${ORG}', '${SUG}', '${RECIPIENT}', 'completed')`);
        await db.query(`delete from public.staff_suggestion_comments where body = 'x'`);
      }),
    );
    expect(err).toBeNull();
  });
});
