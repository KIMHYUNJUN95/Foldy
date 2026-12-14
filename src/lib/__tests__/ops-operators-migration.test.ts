import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 운영자 관리 RPC(17e G-D5 범위 변경, 2026-12-14, 202612240201) — 파일 정적 확인 + 실제 역할로 부르기.
 * 문서: docs/engineering/05-rls-permissions.md 「운영자 관리 RPC」
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/ops-operators-migration.test.ts
 */

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/202612240201_platform_operators.sql"), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const RPCS = ["ops_list_operators()", "ops_list_operator_events(integer)", "ops_add_operator(text)", "ops_remove_operator(uuid)"];

describe("운영자 관리 마이그레이션 — 파일", () => {
  it("RPC 4개 — security definer · search_path 고정 · 운영자 확인 · anon 실행 없음", () => {
    for (const name of ["ops_list_operators", "ops_list_operator_events", "ops_add_operator", "ops_remove_operator"]) {
      const body = CODE.split(`create or replace function public.${name}(`)[1]?.split("$function$;")[0] ?? "";
      expect(body, name).toContain("security definer");
      expect(body, name).toContain("set search_path = ''");
      expect(body, name).toContain("raise exception 'forbidden' using errcode = '42501'");
    }
    for (const sig of RPCS) {
      expect(CODE).toContain(`revoke all on function public.${sig} from public, anon;`);
      expect(CODE).toContain(`grant execute on function public.${sig} to authenticated, service_role;`);
    }
    expect(CODE).not.toMatch(/grant [^;]*\bto (anon|public)\b/);
  });

  it("추가 · 해제는 활성 운영자 줄을 잠근 뒤 다시 확인한다(마지막 운영자 경합)", () => {
    for (const name of ["ops_add_operator", "ops_remove_operator"]) {
      const body = CODE.split(`create or replace function public.${name}(`)[1]?.split("$function$;")[0] ?? "";
      expect(body, name).toMatch(/where pa\.is_active = true order by pa\.id for update/);
    }
    expect(CODE).toContain("on conflict (user_id, role) do update set is_active = true");
  });

  it("기록 표 — RLS 켬 · 정책 없음 · API 권한 없음, 트리거 함수 실행 권한 회수", () => {
    expect(CODE).toContain("alter table public.platform_admin_events enable row level security;");
    expect(CODE).toContain("revoke all on public.platform_admin_events from public, anon, authenticated;");
    expect(CODE).not.toMatch(/create policy/);
    expect(CODE).toContain("revoke all on function public.platform_admins_log_event() from public, anon, authenticated;");
    // platform_admins 는 RLS 를 끄거나 새 권한을 주지 않는다 — 쓰기 정책 삭제 · 쓰기 권한 회수만.
    expect(CODE).not.toMatch(/alter table public\.platform_admins\b|grant [^;]*on (table )?public\.platform_admins\b/);
  });

  it("운영자 표 직접 쓰기 막기 — 예전 FOR ALL 정책 삭제 · anon/authenticated 쓰기 권한 회수, 읽기 정책은 그대로", () => {
    expect(CODE).toContain('drop policy if exists "platform admins can manage platform admins" on public.platform_admins;');
    expect(CODE).toContain("revoke insert, update, delete, truncate on public.platform_admins from public, anon, authenticated;");
    expect(CODE).not.toContain('drop policy if exists "platform admins can read platform admins"');
  });

  it("기록 트리거 — 켜기 · 끄기 · user_id 바꾸기 · 지우기 모두", () => {
    expect(CODE).toMatch(/after insert or update of is_active, user_id or delete\s+on public\.platform_admins/);
  });

  it("추가는 이메일 확인을 마친 계정이 정확히 한 줄일 때만", () => {
    const body = CODE.split("create or replace function public.ops_add_operator(")[1]?.split("$function$;")[0] ?? "";
    expect(body).toContain("u.email_confirmed_at is not null");
    expect(body).toMatch(/if v_matches <> 1 then\s+return jsonb_build_object\('status', 'not_found'\)/);
  });

  it("파일 전체가 한 거래", () => {
    const body = CODE.trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";
const C = "00000000-0000-4000-8000-0000000000c3";
const D = "00000000-0000-4000-8000-0000000000d4";
const E1 = "00000000-0000-4000-8000-0000000000e5";
const E2 = "00000000-0000-4000-8000-0000000000e6";

/** 운영과 같은 모양을 줄인 것 — 이 검사는 RPC 판정 · 권한을 본다. */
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
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz default now(), created_at timestamptz not null default now());
  create table public.profiles (id uuid primary key references auth.users(id), name text);
  create type public.platform_role as enum ('developer_super_admin');
  create table public.platform_admins (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles(id),
    role public.platform_role not null,
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    unique (user_id, role)
  );
  alter table public.platform_admins enable row level security;
  -- 운영과 같은 시작 상태: 표 권한 전부(Supabase 기본) + 예전 읽기 · 관리 정책 두 개(202605090001).
  grant all on public.platform_admins to anon, authenticated, service_role;
  create or replace function public.is_platform_admin() returns boolean language sql stable security definer set search_path = '' as
    $f$ select exists (select 1 from public.platform_admins pa where pa.user_id = (select auth.uid()) and pa.is_active) $f$;
  create policy "platform admins can read platform admins" on public.platform_admins for select using (public.is_platform_admin());
  create policy "platform admins can manage platform admins" on public.platform_admins for all
    using (public.is_platform_admin()) with check (public.is_platform_admin());
  insert into auth.users (id, email) values ('${A}', 'a@x.test'), ('${B}', 'B@X.test'), ('${C}', 'c@x.test');
  insert into auth.users (id, email, email_confirmed_at) values ('${D}', 'd@x.test', null), ('${E1}', 'dup@x.test', now()), ('${E2}', 'DUP@x.test', now());
  insert into public.profiles values ('${A}', 'Ann'), ('${B}', 'Bo'), ('${C}', 'Cy'), ('${D}', 'Di'), ('${E1}', 'Ed'), ('${E2}', 'Eve');
  insert into public.platform_admins (user_id, role) values ('${A}', 'developer_super_admin');
`;

async function asRole<T>(db: Db, role: "anon" | "authenticated", uid: string | null, run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
  await db.exec(`set role ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
}

async function errorCode(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  }
}

describe("운영자 관리 RPC — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[ops-operators-migration] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다 — 파일 머리 주석을 보세요.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("운영자 관리 RPC — PGlite(실제 역할)", () => {
  let db: Db;
  const status = async (uid: string, sql: string, params: unknown[]) =>
    asRole(db, "authenticated", uid, async () => {
      const { rows } = await db.query<{ r: { status: string } }>(sql, params);
      return rows[0].r.status;
    });
  const add = (uid: string, email: string) => status(uid, "select public.ops_add_operator($1) as r", [email]);
  const remove = (uid: string, target: string) => status(uid, "select public.ops_remove_operator($1::uuid) as r", [target]);

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(SQL);
  });

  it("운영자 아닌 사람 · anon 은 못 부른다(forbidden · 실행 권한 없음), 기록 표는 직접 못 읽는다", async () => {
    for (const sql of ["select public.ops_list_operators()", "select public.ops_add_operator('c@x.test')", `select public.ops_remove_operator('${A}')`]) {
      expect(await asRole(db, "authenticated", C, () => errorCode(() => db.query(sql))), sql).toBe("42501");
      expect(await asRole(db, "anon", null, () => errorCode(() => db.query(sql))), sql).toBe("42501");
    }
    expect(await asRole(db, "authenticated", A, () => errorCode(() => db.query("select * from public.platform_admin_events")))).toBe("42501");
  });

  it("운영자도 platform_admins 를 API 로 바로 고치거나 지울 수 없다(정책 삭제 + 권한 회수), 읽기는 된다", async () => {
    for (const sql of [
      `update public.platform_admins set is_active = false where user_id = '${A}'`,
      `delete from public.platform_admins where user_id = '${A}'`,
      `insert into public.platform_admins (user_id, role) values ('${C}', 'developer_super_admin')`,
    ]) {
      expect(await asRole(db, "authenticated", A, () => errorCode(() => db.query(sql))), sql).toBe("42501");
    }
    const { rows } = await asRole(db, "authenticated", A, () => db.query<{ n: number }>("select count(*)::int as n from public.platform_admins"));
    expect(rows[0].n).toBe(1);
    const policies = await db.query<{ policyname: string }>("select policyname from pg_policies where tablename = 'platform_admins' order by 1");
    expect(policies.rows.map((r) => r.policyname)).toEqual(["platform admins can read platform admins"]);
  });

  it("이메일 확인 전 계정 · 같은 이메일이 여러 줄이면 not_found", async () => {
    expect(await add(A, "d@x.test")).toBe("not_found");
    expect(await add(A, "dup@x.test")).toBe("not_found");
  });

  it("마지막 운영자는 해제할 수 없다(자기 자신도)", async () => {
    expect(await remove(A, A)).toBe("last_operator");
  });

  it("모르는 이메일은 not_found, 대소문자 · 공백은 맞춰 찾는다, 다시 추가는 already", async () => {
    expect(await add(A, "nobody@x.test")).toBe("not_found");
    expect(await add(A, "  b@x.TEST ")).toBe("added");
    expect(await add(A, "b@x.test")).toBe("already");
    const { rows } = await asRole(db, "authenticated", A, () =>
      db.query<{ user_id: string; is_self: boolean }>("select user_id, is_self from public.ops_list_operators()"),
    );
    expect(rows.map((r) => [r.user_id, r.is_self])).toEqual([
      [A, true],
      [B, false],
    ]);
  });

  it("해제 뒤 다시 추가는 같은 줄을 되살린다(upsert) — 기록은 add · remove · add", async () => {
    expect(await remove(A, B)).toBe("removed");
    expect(await remove(A, B)).toBe("not_operator");
    expect(await add(A, "b@x.test")).toBe("added");
    const count = await db.query<{ n: number }>(`select count(*)::int as n from public.platform_admins where user_id = '${B}'`);
    expect(count.rows[0].n).toBe(1);
    const { rows } = await asRole(db, "authenticated", A, () =>
      db.query<{ action: string; target_name: string; actor_name: string }>(
        "select action, target_name, actor_name from public.ops_list_operator_events(50) order by id",
      ),
    );
    expect(rows.filter((r) => r.target_name === "Bo").map((r) => `${r.action}:${r.actor_name}`)).toEqual(["add:Ann", "remove:Ann", "add:Ann"]);
  });

  it("둘 중 하나는 다른 운영자가 해제할 수 있고, 남은 한 명은 마지막이 된다", async () => {
    expect(await remove(B, A)).toBe("removed");
    expect(await remove(B, B)).toBe("last_operator");
    // 해제된 사람은 더는 못 부른다.
    expect(await asRole(db, "authenticated", A, () => errorCode(() => db.query("select public.ops_list_operators()")))).toBe("42501");
  });

  it("행위자 없는 쓰기(service role · SQL 편집기)와 줄 지우기도 기록된다 — 행위자 이름은 비어 있다", async () => {
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
    await db.exec(`update public.platform_admins set is_active = true where user_id = '${A}'`);
    await db.exec(`delete from public.platform_admins where user_id = '${A}'`);
    const { rows } = await db.query<{ action: string; target_name: string; actor_name: string | null }>(
      "select action, target_name, actor_name from public.platform_admin_events order by id desc limit 2",
    );
    expect(rows.map((r) => `${r.action}:${r.target_name}:${r.actor_name ?? "-"}`)).toEqual(["remove:Ann:-", "add:Ann:-"]);
  });
});
