import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * PMS 0-E — 202612070001_org_locale_columns.sql 정적 확인 + 실제 역할로 칸 · 검사 · 잠금 트리거.
 * 문서: docs/engineering/17-appendix/17a-0ABE.md 「# 0-E」 · docs/engineering/05-rls-permissions.md 「회사 시간대 · 통화 · 나라 잠금」.
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/org-locale-migration.test.ts
 */

const FILE = "202612070001_org_locale_columns.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

describe("0-E 마이그레이션 — 파일", () => {
  it("한 거래(begin; … commit;)", () => {
    const body = CODE.trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
  });

  it("네 칸 모두 not null 로 더하고, 같은 파일에서 기본값을 지운다", () => {
    for (const col of ["timezone", "currency_code", "country_code", "default_locale"]) {
      expect(CODE).toMatch(new RegExp(`add column if not exists ${col} [^,;]*not null default`));
      expect(CODE).toContain(`alter column ${col} drop default`);
    }
    expect(CODE).toMatch(/default_locale public\.app_language not null/);
  });

  it("통화 · 나라 정규식 check", () => {
    expect(CODE).toContain("check (currency_code ~ '^[A-Z]{3}$')");
    expect(CODE).toContain("check (country_code ~ '^[A-Z]{2}$')");
  });

  it("시간대 트리거 — pg_timezone_names 로 검사, insert · update of timezone", () => {
    expect(CODE).toContain("create or replace function public.assert_valid_timezone()");
    expect(CODE).toContain("pg_catalog.pg_timezone_names");
    expect(CODE).toMatch(/before insert or update of timezone on public\.organizations/);
  });

  it("잠금 트리거 — 세 칸만, is distinct from · 플랫폼 운영자 · 서비스 역할, org_locale_locked", () => {
    expect(CODE).toContain("create or replace function public.guard_org_locale_change()");
    expect(CODE).toMatch(/before update of timezone, currency_code, country_code on public\.organizations/);
    expect(CODE).toContain("is not distinct from old.timezone");
    expect(CODE).toContain("public.is_platform_admin()");
    expect(CODE).toContain("current_user in ('service_role', 'postgres', 'supabase_admin')");
    expect(CODE).toContain("org_locale_locked");
    expect(CODE).not.toMatch(/before update of [^;]*default_locale/);
  });

  it("두 함수 모두 security invoker · search_path 고정 · 실행 권한 회수", () => {
    for (const fn of ["assert_valid_timezone", "guard_org_locale_change"]) {
      const body = CODE.match(new RegExp(`create or replace function public\\.${fn}\\(\\)[\\s\\S]*?\\$\\$;`))?.[0] ?? "";
      expect(body).toContain("security invoker");
      expect(body).toContain("set search_path = ''");
      expect(CODE).toContain(`revoke all on function public.${fn}() from public, anon, authenticated;`);
    }
  });

  it("새 RLS 정책 · grant 없음", () => {
    expect(CODE).not.toMatch(/create policy/);
    expect(CODE).not.toMatch(/\bgrant\b/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 실제 역할로 — PGlite
// ─────────────────────────────────────────────────────────────────────────────

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const HARU = "00000000-0000-4000-8000-00000000000a";
const DEMO = "00000000-0000-4000-8000-00000000000b";
const OWNER = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000002";

/** 적용 전 운영과 같은 모양 — organizations 5칸 + 「owners can update organization」 정책 + 표 grant. */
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

  create type public.app_language as enum ('ko', 'ja', 'en');
  create table public.organizations (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    slug text unique,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  insert into public.organizations (id, name, slug) values ('${HARU}', 'Haru', 'haru'), ('${DEMO}', 'Foldy Demo', 'foldy-demo');

  create table public.platform_admins (user_id uuid primary key, is_active boolean not null default true);
  insert into public.platform_admins values ('${ADMIN}', true);
  create table public.memberships (organization_id uuid, user_id uuid, role text, status text);
  insert into public.memberships values ('${HARU}', '${OWNER}', 'owner', 'active');

  create or replace function public.is_platform_admin() returns boolean language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.is_active) $f$;
  create or replace function public.is_owner(org uuid) returns boolean language sql stable security definer set search_path = public as
    $f$ select exists (select 1 from public.memberships m where m.organization_id = org and m.user_id = auth.uid() and m.role = 'owner' and m.status = 'active') $f$;

  alter table public.organizations enable row level security;
  create policy "members can read own organization" on public.organizations for select
    using (public.is_owner(id) or public.is_platform_admin());
  create policy "owners can update organization" on public.organizations for update
    using (public.is_owner(id) or public.is_platform_admin())
    with check (public.is_owner(id) or public.is_platform_admin());
  grant all on public.organizations to anon, authenticated, service_role;
`;

async function asRole<T>(db: Db, role: "authenticated" | "service_role", uid: string | null, run: () => Promise<T>): Promise<T> {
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

describe.skipIf(!PGLITE_DIR)("0-E 마이그레이션 — PGlite", () => {
  let db: Db;

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(SQL);
    await db.exec(SQL); // 두 번 올려도 같은 결과
  });

  it("기존 두 회사가 도쿄 · JPY · JP · ko 로 채워진다", async () => {
    const { rows } = await db.query<{ timezone: string; currency_code: string; country_code: string; default_locale: string }>(
      "select timezone, currency_code, country_code, default_locale from public.organizations order by name",
    );
    expect(rows).toEqual([
      { timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" },
      { timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" },
    ]);
  });

  it("네 칸 모두 DB 기본값이 없다", async () => {
    const { rows } = await db.query<{ column_name: string; column_default: string | null; is_nullable: string }>(
      `select column_name, column_default, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'organizations'
          and column_name in ('timezone', 'currency_code', 'country_code', 'default_locale')`,
    );
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(r.column_default).toBeNull();
      expect(r.is_nullable).toBe("NO");
    }
  });

  it("네 칸 없이 insert → not null 위반", async () => {
    const err = await errorOf(() => db.exec("insert into public.organizations (name, slug) values ('New', 'new')"));
    expect(err?.code).toBe("23502");
  });

  it("네 칸을 넣으면 insert 된다", async () => {
    await db.exec(`insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
      values ('US Co', 'us-co', 'America/New_York', 'USD', 'US', 'en')`);
    await db.exec("delete from public.organizations where slug = 'us-co'");
  });

  it("없는 시간대(Mars/Base) → invalid_timezone", async () => {
    const err = await errorOf(() =>
      db.exec(`insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
        values ('Mars', 'mars', 'Mars/Base', 'JPY', 'JP', 'ja')`),
    );
    expect(err?.message).toContain("invalid_timezone");
  });

  it("통화 'yen' · 나라 'jpn' → check 위반", async () => {
    const yen = await errorOf(() => db.exec(`update public.organizations set currency_code = 'yen' where id = '${HARU}'`));
    expect(yen?.code).toBe("23514");
    const jpn = await errorOf(() => db.exec(`update public.organizations set country_code = 'jpn' where id = '${HARU}'`));
    expect(jpn?.code).toBe("23514");
  });

  it("대표(owner)가 시간대 · 통화 · 나라를 바꾸면 org_locale_locked", async () => {
    for (const set of ["timezone = 'Asia/Seoul'", "currency_code = 'KRW'", "country_code = 'KR'"]) {
      const err = await asRole(db, "authenticated", OWNER, () =>
        errorOf(() => db.exec(`update public.organizations set ${set} where id = '${HARU}'`)),
      );
      expect(err?.message, set).toContain("org_locale_locked");
    }
  });

  it("대표가 같은 값으로 update(바뀌지 않음) · name · default_locale 은 통과", async () => {
    await asRole(db, "authenticated", OWNER, async () => {
      await db.exec(`update public.organizations set timezone = 'Asia/Tokyo', name = 'Haru 2', default_locale = 'ja' where id = '${HARU}'`);
    });
    const { rows } = await db.query<{ name: string; default_locale: string; timezone: string }>(
      `select name, default_locale, timezone from public.organizations where id = '${HARU}'`,
    );
    expect(rows[0]).toEqual({ name: "Haru 2", default_locale: "ja", timezone: "Asia/Tokyo" });
  });

  it("플랫폼 운영자는 시간대를 바꾼다", async () => {
    await asRole(db, "authenticated", ADMIN, () => db.exec(`update public.organizations set timezone = 'Asia/Seoul' where id = '${HARU}'`));
    const { rows } = await db.query<{ timezone: string }>(`select timezone from public.organizations where id = '${HARU}'`);
    expect(rows[0].timezone).toBe("Asia/Seoul");
  });

  it("서비스 역할은 시간대 · 통화 · 나라를 바꾼다", async () => {
    await asRole(db, "service_role", null, () =>
      db.exec(`update public.organizations set timezone = 'Asia/Tokyo', currency_code = 'JPY', country_code = 'JP' where id = '${HARU}'`),
    );
    const { rows } = await db.query<{ timezone: string }>(`select timezone from public.organizations where id = '${HARU}'`);
    expect(rows[0].timezone).toBe("Asia/Tokyo");
  });

  it("서비스 역할이라도 없는 시간대는 막힌다", async () => {
    const err = await asRole(db, "service_role", null, () =>
      errorOf(() => db.exec(`update public.organizations set timezone = 'Mars/Base' where id = '${HARU}'`)),
    );
    expect(err?.message).toContain("invalid_timezone");
  });
});
