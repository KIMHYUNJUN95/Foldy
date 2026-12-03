import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 재류카드 · 직원 서류 점검 수정(2026-12-03, 202612030102) — 마이그레이션 정적 확인 + 실제 역할로 표 권한 · 정책 · 열람 기록 칸 ·
 * 자동 읽기 횟수 함수 · 저장소 상한. 문서: docs/engineering/05-rls-permissions.md 「직원 서류 점검 수정(2026-12-03)」.
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/staff-documents-hardening-migration.test.ts
 */

const FILE = "202612030102_staff_documents_hardening.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const TABLES = ["staff_id_documents", "staff_document_print_logs", "staff_id_ocr_reads"] as const;
const FN_SIG = "public.record_staff_id_ocr_read(uuid, uuid, uuid, text, text, timestamptz, integer, integer)";

describe("직원 서류 점검 수정 — 파일", () => {
  it("파일 전체가 한 거래(begin; … commit;)", () => {
    const body = CODE.trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
  });

  it("세 표 모두 anon · authenticated 전부 회수, authenticated 에 다시 주는 grant 없음", () => {
    for (const t of TABLES) {
      expect(CODE).toContain(`revoke all on table public.${t} from anon, authenticated;`);
      expect(CODE).not.toMatch(new RegExp(`grant [^;]* on (table )?public\\.${t} to [^;]*authenticated`));
    }
  });

  it("읽기 정책에 is_platform_admin() 갈래 없음(결정 B)", () => {
    const policy = CODE.match(/create policy "own or staff_documents\.view can read id documents"[\s\S]*?\);/)?.[0] ?? "";
    expect(policy).toContain("has_capability");
    expect(policy).not.toContain("is_platform_admin");
  });

  it("횟수 함수는 security invoker · search_path 비움 · service_role 만 실행", () => {
    expect(CODE).toMatch(/security invoker\s+set search_path = ''/);
    expect(CODE).toContain(`revoke all on function ${FN_SIG}\n  from public, anon, authenticated;`);
    expect(CODE).toContain(`grant execute on function ${FN_SIG}\n  to service_role;`);
    expect(CODE).toContain("pg_advisory_xact_lock");
    expect(CODE).toMatch(/where r\.organization_id = p_organization_id\s+and r\.user_id = p_user_id/);
  });

  it("버킷: 4MB · jpeg 만", () => {
    expect(CODE).toMatch(/file_size_limit = 4194304/);
    expect(CODE).toMatch(/allowed_mime_types = array\['image\/jpeg'\]/);
  });

  it("실제 조직 id 를 담지 않는다", () => {
    expect(SQL).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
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
const ORG2 = "00000000-0000-4000-8000-00000000000b";
const MEMBER = "00000000-0000-4000-8000-000000000001";
const MEMBER2 = "00000000-0000-4000-8000-000000000002";
const DOC = "00000000-0000-4000-8000-0000000000d1";

/** 적용 전 운영과 같은 모양 — 표 단위 grant all(anon · authenticated 에 TRUNCATE 포함) + 개발자 갈래가 있는 읽기 정책 + 8MB 버킷. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create schema if not exists storage;
  create or replace function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;

  create table public.organizations (id uuid primary key);
  insert into public.organizations values ('${ORG}'), ('${ORG2}');
  create table public.profiles (id uuid primary key);
  insert into public.profiles values ('${MEMBER}'), ('${MEMBER2}');
  create or replace function public.is_platform_admin() returns boolean language sql stable as $f$ select true $f$;
  create or replace function public.has_capability(org uuid, uid uuid, cap text) returns boolean language sql stable as $f$ select false $f$;

  create table public.staff_id_documents (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id),
    user_id uuid not null references public.profiles(id),
    front_path text not null
  );
  insert into public.staff_id_documents (id, organization_id, user_id, front_path) values ('${DOC}', '${ORG}', '${MEMBER}', 'x');
  alter table public.staff_id_documents enable row level security;
  create policy "own or staff_documents.view can read id documents" on public.staff_id_documents for select to authenticated
    using (user_id = (select auth.uid()) or (select public.is_platform_admin())
      or public.has_capability(organization_id, (select auth.uid()), 'staff_documents.view'));

  create table public.staff_document_print_logs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id),
    printed_by uuid references public.profiles(id),
    user_id uuid not null references public.profiles(id),
    document_id uuid not null,
    printed_at timestamptz not null default now()
  );
  insert into public.staff_document_print_logs (organization_id, printed_by, user_id, document_id) values ('${ORG}', '${MEMBER}', '${MEMBER}', '${DOC}');
  alter table public.staff_document_print_logs enable row level security;

  create table public.staff_id_ocr_reads (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id),
    user_id uuid not null references public.profiles(id),
    document_id uuid not null,
    consent_version text not null,
    locale text not null check (locale in ('ko', 'ja', 'en')),
    created_at timestamptz not null default now()
  );
  alter table public.staff_id_ocr_reads enable row level security;

  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  insert into storage.buckets values ('staff-documents', 'staff-documents', false, 8388608, array['image/jpeg', 'image/png', 'image/webp']);

  grant all on all tables in schema public to anon, authenticated, service_role;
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

const SINCE = "2000-01-01T00:00:00Z";

function callRecord(db: Db, org: string, user: string, userLimit: number, orgLimit: number) {
  return db.query<{ ok: boolean }>(
    "select public.record_staff_id_ocr_read($1, $2, $3, 'v1', 'ko', $4::timestamptz, $5, $6) as ok",
    [org, user, DOC, SINCE, userLimit, orgLimit],
  );
}

describe("직원 서류 점검 수정 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[staff-documents-hardening-migration] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("직원 서류 점검 수정 — PGlite(실제 역할)", () => {
  let db: Db;
  let truncateBefore: { code: string; message: string } | null = { code: "unset", message: "" };

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    truncateBefore = await asRole(db, "authenticated", MEMBER, async () => {
      await db.exec("begin");
      try {
        return await errorOf(() => db.query("truncate public.staff_id_ocr_reads"));
      } finally {
        await db.exec("rollback");
      }
    });
    await db.exec(SQL);
    await db.exec(SQL); // 두 번 돌려도 같은 결과(멱등).
  });

  it("적용 전에는 authenticated 가 TRUNCATE 할 수 있었다(재현)", () => {
    expect(truncateBefore).toBeNull();
  });

  it("anon · authenticated 는 세 표에 읽기 · 쓰기 · TRUNCATE 모두 불가", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const t of TABLES) {
        for (const stmt of [`select * from public.${t}`, `delete from public.${t}`, `truncate public.${t}`]) {
          const err = await asRole(db, role, MEMBER, () => errorOf(() => db.query(stmt)));
          expect(err?.code, `${role}: ${stmt}`).toBe("42501");
        }
      }
    }
  });

  it("읽기 정책에서 개발자 갈래가 빠졌다", async () => {
    const { rows } = await db.query<{ qual: string }>(
      "select qual from pg_policies where tablename = 'staff_id_documents' and policyname = 'own or staff_documents.view can read id documents'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].qual).not.toContain("is_platform_admin");
  });

  it("인쇄 기록: action 칸 — 기존 줄은 print, view 는 넣을 수 있고 그 밖은 거절", async () => {
    const { rows } = await db.query<{ action: string }>("select action from public.staff_document_print_logs");
    expect(rows.map((r) => r.action)).toEqual(["print"]);
    await asRole(db, "service_role", null, () =>
      db.query(
        "insert into public.staff_document_print_logs (organization_id, printed_by, user_id, document_id, action) values ($1, $2, $2, $3, 'view')",
        [ORG, MEMBER, DOC],
      ),
    );
    const bad = await errorOf(() =>
      db.query(
        "insert into public.staff_document_print_logs (organization_id, user_id, document_id, action) values ($1, $2, $3, 'download')",
        [ORG, MEMBER, DOC],
      ),
    );
    expect(bad?.code).toBe("23514");
  });

  it("횟수 함수: authenticated · anon 은 실행 불가", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      const err = await asRole(db, role, MEMBER, () => errorOf(() => callRecord(db, ORG, MEMBER, 10, 200)));
      expect(err?.code, role).toBe("42501");
    }
  });

  it("횟수 함수: 사람 한도까지만 넣고, 넘으면 false · 기록 없음", async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 4; i += 1) {
      const { rows } = await asRole(db, "service_role", null, () => callRecord(db, ORG, MEMBER, 3, 200));
      results.push(rows[0].ok);
    }
    expect(results).toEqual([true, true, true, false]);
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.staff_id_ocr_reads where user_id = $1", [MEMBER]);
    expect(rows[0].n).toBe(3);
  });

  it("횟수 함수: 조직 한도는 다른 사람 몫도 함께 센다", async () => {
    // ORG 에 이미 MEMBER 3건 — 조직 한도 4 면 MEMBER2 는 1건만.
    const first = await asRole(db, "service_role", null, () => callRecord(db, ORG, MEMBER2, 10, 4));
    const second = await asRole(db, "service_role", null, () => callRecord(db, ORG, MEMBER2, 10, 4));
    expect([first.rows[0].ok, second.rows[0].ok]).toEqual([true, false]);
    // 다른 조직은 따로 센다.
    const other = await asRole(db, "service_role", null, () => callRecord(db, ORG2, MEMBER2, 10, 4));
    expect(other.rows[0].ok).toBe(true);
  });

  it("횟수 함수: 사람 수는 그 조직 안에서만 센다(다른 조직 기록은 사람 한도에 안 들어감)", async () => {
    // MEMBER 는 ORG 에 3건(사람 한도 3 도달) — ORG2 에서는 0건부터.
    const inOrg2 = await asRole(db, "service_role", null, () => callRecord(db, ORG2, MEMBER, 3, 200));
    expect(inOrg2.rows[0].ok).toBe(true);
    const inOrg = await asRole(db, "service_role", null, () => callRecord(db, ORG, MEMBER, 3, 200));
    expect(inOrg.rows[0].ok).toBe(false);
  });

  it("횟수 함수: 잘못된 인자는 22023", async () => {
    const err = await asRole(db, "service_role", null, () => errorOf(() => callRecord(db, ORG, MEMBER, 0, 200)));
    expect(err?.code).toBe("22023");
  });

  it("버킷: 4MB · jpeg 만", async () => {
    const { rows } = await db.query<{ file_size_limit: string; allowed_mime_types: string[] }>(
      "select file_size_limit::text, allowed_mime_types from storage.buckets where id = 'staff-documents'",
    );
    expect(rows[0].file_size_limit).toBe("4194304");
    expect(rows[0].allowed_mime_types).toEqual(["image/jpeg"]);
  });

  it("service_role 은 그대로 읽고 쓴다", async () => {
    for (const t of TABLES) {
      const { rows } = await asRole(db, "service_role", null, () => db.query(`select * from public.${t}`));
      expect(rows.length, t).toBeGreaterThan(0);
    }
  });
});
