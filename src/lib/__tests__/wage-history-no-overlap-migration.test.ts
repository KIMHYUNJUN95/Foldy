import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 시급 바꾸기 한 거래(202702100101) + 시급 · 고용 형태 이력 겹침 금지(202702100102) — 파일 확인 + 실제로 돌려 보기.
 * 문서: docs/planning/01-decision-log.md 2026-12-24 「시급 바꾸기 한 거래 · 이력 겹침 금지」
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/wage-history-no-overlap-migration.test.ts
 * PGlite 는 연결이 하나라 잠금 경합 자체는 재현하지 못한다 — 순서 · 결과 코드 · 권한 · 제약만 본다.
 */

const MIGRATIONS = join(process.cwd(), "supabase/migrations");
const FN_FILE = "202702100101_apply_hourly_rate_change.sql";
const CONSTRAINT_FILE = "202702100102_wage_history_no_overlap.sql";
const FN_SQL = readFileSync(join(MIGRATIONS, FN_FILE), "utf8");
const CONSTRAINT_SQL = readFileSync(join(MIGRATIONS, CONSTRAINT_FILE), "utf8");
const FN_CODE = FN_SQL.replace(/--.*$/gm, "");
const CONSTRAINT_CODE = CONSTRAINT_SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const RATE_SIG = "public.apply_hourly_rate_change(uuid, uuid, uuid, numeric, date, boolean, date, boolean, uuid)";
const EMP_SIG = "public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date)";

/** 파일에서 함수 정의 하나(create or replace function public.<name> … $function$;)를 꺼낸다. */
function functionDefinition(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  if (start < 0) throw new Error(`function not found: ${name}`);
  const end = sql.indexOf("$function$;", start);
  return sql.slice(start, end + "$function$;".length);
}

describe("시급 바꾸기 한 거래 · 이력 겹침 금지 — 파일", () => {
  it("두 파일 모두 한 거래(begin; … commit;) + lock_timeout 5초", () => {
    for (const code of [FN_CODE, CONSTRAINT_CODE]) {
      const body = code.trim();
      expect(body.startsWith("begin;")).toBe(true);
      expect(body.endsWith("commit;")).toBe(true);
      expect(body).toContain("set local lock_timeout = '5s';");
    }
  });

  it("0101 은 함수 하나를 더하기만 한다 — 표 · 제약 · 정책 · 다른 함수는 건드리지 않는다", () => {
    expect(FN_CODE.match(/create or replace function/g)?.length).toBe(1);
    expect(FN_CODE).not.toMatch(/alter table|create table|drop |create policy|create index|create extension/i);
  });

  it("시급 함수: security definer · search_path '' · 사람별 잠금 · 실행은 service_role 만", () => {
    const def = functionDefinition(FN_SQL, "apply_hourly_rate_change");
    expect(def).toMatch(/security definer\s+set search_path = ''/);
    expect(def).toContain("pg_advisory_xact_lock(");
    expect(def).toContain("'foldy.hourly_rate_change:' || p_organization_id::text || ':' || p_user_id::text");
    expect(FN_CODE).toContain(`revoke all on function ${RATE_SIG}\n  from public, anon, authenticated;`);
    expect(FN_CODE).toContain(`grant execute on function ${RATE_SIG}\n  to service_role;`);
  });

  it("시급 함수: 지우기 → 닫기 → 넣기 순서(겹침 제약을 통과하는 순서)", () => {
    const def = functionDefinition(FN_SQL, "apply_hourly_rate_change");
    const del = def.indexOf("delete from public.hourly_rate_history");
    const close = def.indexOf("update public.hourly_rate_history");
    const ins = def.indexOf("insert into public.hourly_rate_history");
    expect(del).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(del);
    expect(ins).toBeGreaterThan(close);
  });

  it("머리 주석: 운영 순서(0101 → 앱 → 0102) · 되돌리는 방법 · 새 앱이 먼저 나가면 실패", () => {
    for (const sql of [FN_SQL, CONSTRAINT_SQL]) {
      expect(sql).toContain("운영 순서");
      expect(sql).toContain("되돌리기");
      expect(sql).toContain("202702100101");
      expect(sql).toContain("202702100102");
    }
    expect(FN_SQL).toContain("전에 새 앱이 배포되면 시급 바꾸기가 실패한다");
    expect(FN_SQL).toContain("drop function if exists public.apply_hourly_rate_change(");
    expect(CONSTRAINT_SQL).toContain("drop constraint if exists hourly_rate_history_no_overlap");
    expect(CONSTRAINT_SQL).toContain("drop constraint if exists employment_type_history_no_overlap");
  });

  it("0102: 확인(멈춤) → 확장 → 제약 순서, 데이터는 고치지 않는다", () => {
    const precheck = CONSTRAINT_CODE.indexOf("wage_history_overlap");
    const ext = CONSTRAINT_CODE.indexOf("create extension if not exists btree_gist with schema extensions;");
    const add = CONSTRAINT_CODE.indexOf("add constraint hourly_rate_history_no_overlap");
    expect(precheck).toBeGreaterThan(0);
    expect(ext).toBeGreaterThan(precheck);
    expect(add).toBeGreaterThan(ext);
    expect(CONSTRAINT_CODE.match(/daterange\(effective_from, effective_to, '\[\]'\) with &&/g)?.length).toBe(2);
    // 표 데이터를 고치는 문장은 함수 본문 밖에 없다.
    const outside = CONSTRAINT_CODE.replace(functionDefinition(CONSTRAINT_CODE, "apply_employment_type_change"), "");
    expect(outside).not.toMatch(/\b(update|delete from|insert into)\b/i);
  });

  it("0102: 고용 형태 함수는 서명 · 권한 그대로 다시 정의(search_path '' · 합류와 같은 잠금 열쇠)", () => {
    const def = functionDefinition(CONSTRAINT_SQL, "apply_employment_type_change");
    expect(def).toMatch(/security definer\s+set search_path = ''/);
    expect(def).toContain("'foldy.invite_join:' || p_organization_id::text || ':' || p_user_id::text");
    expect(def).toContain("public.can_change_employment_type(p_organization_id, p_actor_user_id)");
    expect(CONSTRAINT_CODE).toContain(`revoke all on function ${EMP_SIG}\n  from public, anon, authenticated;`);
    expect(CONSTRAINT_CODE).toContain(`grant execute on function ${EMP_SIG}\n  to service_role;`);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 실제로 돌려 보기 — PGlite
// ─────────────────────────────────────────────────────────────────────────────

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";
const ORG2 = "00000000-0000-4000-8000-00000000000b";
const ADMIN = "00000000-0000-4000-8000-000000000001";
const WORKER = "00000000-0000-4000-8000-000000000002";
const WORKER2 = "00000000-0000-4000-8000-000000000003";
const OUTSIDER = "00000000-0000-4000-8000-000000000004"; // ORG2 의 활성 멤버 — ORG 에는 줄이 없다
const LEFT = "00000000-0000-4000-8000-000000000005"; // ORG 를 그만둔 사람(removed)
const JOINER = "00000000-0000-4000-8000-000000000006"; // 초대 코드로 들어올 사람
const INVITE = "00000000-0000-4000-8000-0000000000c1";

/** 오늘(UTC)에서 n일 뒤 · 앞 날짜 키. 함수의 「지난 날짜 막기」가 실제 오늘을 보므로 고정 날짜를 쓰지 않는다. */
function day(n: number): string {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(base + n * 86400000).toISOString().slice(0, 10);
}

/** 운영과 같은 모양(칸은 줄였다) — 이력 표 둘의 칸 · check 는 202606170001 그대로. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create schema if not exists extensions;
  create or replace function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;

  create type public.organization_role as enum ('owner', 'office_staff', 'field_staff', 'part_time_staff');
  create type public.org_tier as enum ('admin', 'manager', 'staff');
  create type public.organization_status as enum ('active', 'suspended');
  create type public.membership_status as enum ('invited', 'active', 'suspended', 'removed');

  create table public.organizations (
    id uuid primary key,
    status public.organization_status not null default 'active',
    timezone text
  );
  create table public.memberships (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id),
    user_id uuid not null,
    role public.organization_role,
    tier public.org_tier,
    status public.membership_status not null default 'active',
    joined_at timestamptz,
    unique (organization_id, user_id)
  );
  create table public.invite_codes (
    id uuid primary key,
    organization_id uuid not null references public.organizations(id),
    code text not null unique,
    default_role public.organization_role,
    tier public.org_tier,
    employment_type text,
    issued_by_user_id uuid,
    is_active boolean not null default true,
    expires_at timestamptz,
    used_count integer not null default 0,
    max_uses integer not null default 1
  );

  create table public.employment_type_history (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    user_id uuid not null,
    employment_type text not null check (employment_type in ('hourly', 'salaried')),
    effective_from date not null,
    effective_to date,
    created_by_user_id uuid not null,
    created_at timestamptz not null default now(),
    check (effective_to is null or effective_to >= effective_from)
  );
  create table public.hourly_rate_history (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    user_id uuid not null,
    hourly_rate numeric(12, 2) not null check (hourly_rate >= 0),
    effective_from date not null,
    effective_to date,
    created_by_user_id uuid not null,
    created_at timestamptz not null default now(),
    check (effective_to is null or effective_to >= effective_from)
  );
  grant all on all tables in schema public to service_role;

  -- 단계 판정(줄인 판): 어드민 = 활성 멤버 + tier 'admin'.
  create function public.member_management_rank(p_org uuid, p_user uuid) returns public.org_tier
    language sql stable as $f$
      select m.tier from public.memberships m
       where m.organization_id = p_org and m.user_id = p_user and m.status = 'active' $f$;
  create function public.can_change_employment_type(p_org uuid, p_user uuid) returns boolean
    language sql stable as $f$ select coalesce(public.member_management_rank(p_org, p_user) = 'admin', false) $f$;
  create function public.tier_change_allowed(p_rank public.org_tier, p_from public.org_tier, p_to public.org_tier)
    returns boolean language sql immutable as $f$ select p_rank = 'admin' $f$;
  create function public.default_tier_for_role(p_role public.organization_role) returns public.org_tier
    language sql immutable as $f$ select case when p_role is null then null else 'staff'::public.org_tier end $f$;
  create function public.default_role_for_tier(p_tier public.org_tier, p_employment_type text)
    returns public.organization_role language sql immutable as
    $f$ select case when p_employment_type = 'hourly' then 'part_time_staff' else 'field_staff' end::public.organization_role $f$;

  insert into public.organizations (id, timezone) values ('${ORG}', 'Asia/Tokyo'), ('${ORG2}', 'Asia/Tokyo');
  insert into public.memberships (organization_id, user_id, role, tier, status) values
    ('${ORG}', '${ADMIN}', 'owner', 'admin', 'active'),
    ('${ORG}', '${WORKER}', 'part_time_staff', 'staff', 'active'),
    ('${ORG}', '${WORKER2}', 'part_time_staff', 'staff', 'active'),
    ('${ORG}', '${LEFT}', 'part_time_staff', 'staff', 'removed'),
    ('${ORG2}', '${OUTSIDER}', 'owner', 'admin', 'active'),
    ('${ORG2}', '${WORKER}', 'part_time_staff', 'staff', 'active');
`;

type Stage = "fn-only" | "with-constraint";

async function makeDb(stage: Stage, before0102 = ""): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const { btree_gist } = await import(pathToFileURL(join(base, "contrib/btree_gist.js")).href);
  const db = (await PGlite.create({ extensions: { btree_gist } })) as Db;
  await db.exec(SCHEMA);
  // 0102 전 운영 상태: 고용 형태 함수는 202612220104 정의, 합류 함수는 202701180201 정의.
  await db.exec(functionDefinition(readFileSync(join(MIGRATIONS, "202612220104_j6b_cleanup.sql"), "utf8"), "apply_employment_type_change"));
  await db.exec(
    functionDefinition(readFileSync(join(MIGRATIONS, "202701180201_j6c_role_free_functions.sql"), "utf8"), "join_organization_with_invite_code"),
  );
  await db.exec(`grant execute on function ${EMP_SIG} to service_role;`);
  await db.exec(FN_SQL);
  if (before0102) await db.exec(before0102);
  if (stage === "with-constraint") await db.exec(CONSTRAINT_SQL);
  return db;
}

async function errorOf(run: () => Promise<unknown>): Promise<{ code?: string; message: string } | null> {
  try {
    await run();
    return null;
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { code: e.code, message: String(e.message ?? error) };
  }
}

async function asRole<T>(db: Db, role: string, run: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role};`);
  try {
    return await run();
  } finally {
    await db.exec("reset role;");
  }
}

type RateArgs = {
  actor?: string;
  org?: string;
  user?: string;
  rate?: number | null;
  from: string;
  gapFill?: boolean;
  to?: string | null;
  checkOpen?: boolean;
  expectedOpenId?: string | null;
};
type FnResult = { result: string; id?: string; deleted?: number; closed?: number };

/** 앱 서버처럼 service_role 로 부른다. */
async function changeRate(db: Db, a: RateArgs): Promise<FnResult> {
  return asRole(db, "service_role", async () => {
    const res = await db.query<{ r: FnResult }>(
      "select public.apply_hourly_rate_change($1, $2, $3, $4, $5, $6, $7, $8, $9) as r",
      [
        a.actor ?? ADMIN,
        a.org ?? ORG,
        a.user ?? WORKER,
        a.rate === undefined ? 1200 : a.rate,
        a.from,
        a.gapFill ?? false,
        a.to ?? null,
        a.checkOpen ?? false,
        a.expectedOpenId ?? null,
      ],
    );
    return res.rows[0].r;
  });
}

type EmpArgs = {
  actor?: string;
  user?: string;
  type: "hourly" | "salaried";
  from: string;
  to?: string | null;
  deleteIds?: string[];
  closeIds?: string[];
  closeTo?: string | null;
};

async function changeEmp(db: Db, a: EmpArgs): Promise<FnResult> {
  return asRole(db, "service_role", async () => {
    const res = await db.query<{ r: FnResult }>(
      "select public.apply_employment_type_change($1, $2, $3, $4, $5, $6, $7::uuid[], $8::uuid[], $9) as r",
      [a.actor ?? ADMIN, ORG, a.user ?? WORKER, a.type, a.from, a.to ?? null, a.deleteIds ?? [], a.closeIds ?? [], a.closeTo ?? null],
    );
    return res.rows[0].r;
  });
}

type RateRow = { id: string; rate: number; from: string; to: string | null };
async function rateRows(db: Db, user = WORKER, org = ORG): Promise<RateRow[]> {
  const res = await db.query<RateRow>(
    `select id, hourly_rate::float8 as rate, effective_from::text as "from", effective_to::text as "to"
       from public.hourly_rate_history where organization_id = $1 and user_id = $2 order by effective_from`,
    [org, user],
  );
  return res.rows;
}
type EmpRow = { id: string; type: string; from: string; to: string | null };
async function empRows(db: Db, user = WORKER): Promise<EmpRow[]> {
  const res = await db.query<EmpRow>(
    `select id, employment_type as type, effective_from::text as "from", effective_to::text as "to"
       from public.employment_type_history where organization_id = $1 and user_id = $2 order by effective_from`,
    [ORG, user],
  );
  return res.rows;
}
const spans = (rows: { from: string; to: string | null }[]) => rows.map((r) => `${r.from}~${r.to ?? ""}`);

async function seedRate(db: Db, from: string, to: string | null, rate = 1000, user = WORKER, org = ORG): Promise<string> {
  const res = await db.query<{ id: string }>(
    `insert into public.hourly_rate_history (organization_id, user_id, hourly_rate, effective_from, effective_to, created_by_user_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [org, user, rate, from, to, ADMIN],
  );
  return res.rows[0].id;
}
async function seedEmp(db: Db, from: string, to: string | null, type = "hourly", user = WORKER): Promise<string> {
  const res = await db.query<{ id: string }>(
    `insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [ORG, user, type, from, to, ADMIN],
  );
  return res.rows[0].id;
}
/** DB 의 now()(UTC) 기준 n일 뒤 · 앞 — 함수의 날짜 벽과 같은 시계라 자정에 걸려도 흔들리지 않는다. */
async function dbDay(db: Db, n: number): Promise<string> {
  const res = await db.query<{ d: string }>("select ((now() at time zone 'UTC')::date + $1::int)::text as d", [n]);
  return res.rows[0].d;
}

/** 예정을 두 번 쌓은 상태: 지금 값(열림이었다가 닫힘) → T+10 예정(닫힘) → T+20 예정(열림). 열린 줄 id 를 돌려준다. */
async function seedStackedPending(db: Db): Promise<string> {
  await seedRate(db, day(-30), day(9), 1000);
  await seedRate(db, day(10), day(19), 1200);
  return seedRate(db, day(20), null, 1300);
}

async function clear(db: Db) {
  await db.exec("delete from public.hourly_rate_history; delete from public.employment_type_history;");
}

describe("시급 바꾸기 한 거래 · 이력 겹침 금지 — 실제로 돌려 보기", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 이 없어 DB 검사를 건너뛴다", () => {
    console.info("[wage-history-no-overlap] skipped: set FOLDY_PGLITE_DIR to a folder with @electric-sql/pglite installed");
    expect(PGLITE_DIR).toBeFalsy();
  });

  // 두 단계 모두에서 같은 결과여야 한다: 0101 만 넣은 상태(앱 배포 직후) · 0102 까지 넣은 상태.
  describe.skipIf(!PGLITE_DIR).each<Stage>(["fn-only", "with-constraint"])("apply_hourly_rate_change — %s", (stage) => {
    let db: Db;
    beforeAll(async () => {
      db = await makeDb(stage);
    }, 60_000);

    it("첫 시급 — 열린 줄 하나", async () => {
      await clear(db);
      const r = await changeRate(db, { from: day(0), rate: 1100, checkOpen: true, expectedOpenId: null });
      expect(r).toMatchObject({ result: "ok", deleted: 0, closed: 0 });
      const rows = await rateRows(db);
      expect(rows).toEqual([{ id: r.id, rate: 1100, from: day(0), to: null }]);
    });

    it("보통 바꾸기 — 열린 줄을 전날로 닫고 새 열린 줄", async () => {
      await clear(db);
      const open = await seedRate(db, day(-30), null, 1000);
      const r = await changeRate(db, { from: day(10), rate: 1200, checkOpen: true, expectedOpenId: open });
      expect(r).toMatchObject({ result: "ok", deleted: 0, closed: 1 });
      expect(spans(await rateRows(db))).toEqual([`${day(-30)}~${day(9)}`, `${day(10)}~`]);
    });

    it("예정된 값 바꾸기(같은 날 · 더 이른 날) — 예정 줄은 지우고, 앞 줄은 새 시작일 전날까지로", async () => {
      await clear(db);
      await seedRate(db, day(-30), day(9), 1000);
      const pending = await seedRate(db, day(10), null, 1200);
      // 같은 날로 금액만 바꾸기
      const same = await changeRate(db, { from: day(10), rate: 1300, checkOpen: true, expectedOpenId: pending });
      expect(same).toMatchObject({ result: "ok", deleted: 1, closed: 0 });
      expect(spans(await rateRows(db))).toEqual([`${day(-30)}~${day(9)}`, `${day(10)}~`]);
      // 더 이른 날로 당기기 — 전에는 앞 줄 [.., day 9] 와 새 줄 [day 5, ..) 가 겹쳐 남았다
      const earlier = await changeRate(db, { from: day(5), rate: 1400, checkOpen: true, expectedOpenId: same.id });
      expect(earlier).toMatchObject({ result: "ok", deleted: 1, closed: 1 });
      const rows = await rateRows(db);
      expect(spans(rows)).toEqual([`${day(-30)}~${day(4)}`, `${day(5)}~`]);
      expect(rows.map((r) => r.rate)).toEqual([1000, 1400]);
    });

    it("예정된 값을 더 늦은 날로 — 예정 줄은 새 시작일 전날로 닫힌다(지금 앱과 같은 결과)", async () => {
      await clear(db);
      await seedRate(db, day(-30), day(9), 1000);
      const pending = await seedRate(db, day(10), null, 1200);
      const r = await changeRate(db, { from: day(20), rate: 1300, checkOpen: true, expectedOpenId: pending });
      expect(r).toMatchObject({ result: "ok", deleted: 0, closed: 1 });
      expect(spans(await rateRows(db))).toEqual([`${day(-30)}~${day(9)}`, `${day(10)}~${day(19)}`, `${day(20)}~`]);
    });

    it("예정을 두 번 쌓은 뒤 더 이른 날로 — 그 뒤 예정 줄은 닫힌 줄까지 모두 지우고 새 값 하나만 남는다", async () => {
      await clear(db);
      const open = await seedStackedPending(db);
      const r = await changeRate(db, { from: day(5), rate: 1500, checkOpen: true, expectedOpenId: open });
      expect(r).toMatchObject({ result: "ok", deleted: 2, closed: 1 });
      const rows = await rateRows(db);
      expect(spans(rows)).toEqual([`${day(-30)}~${day(4)}`, `${day(5)}~`]);
      expect(rows.map((x) => x.rate)).toEqual([1000, 1500]);
      expect(rows[1].id).toBe(r.id);
    });

    it("날짜 벽 경계(DB 시계 기준) — UTC 어제는 통과, 그저께는 invalid 이고 아무 줄도 안 바뀐다", async () => {
      await clear(db);
      const [yesterday, twoAgo, start] = [await dbDay(db, -1), await dbDay(db, -2), await dbDay(db, -30)];
      const open = await seedRate(db, start, null, 1000);
      const before = await rateRows(db);
      expect(await changeRate(db, { from: twoAgo, rate: 1200, checkOpen: true, expectedOpenId: open })).toEqual({ result: "invalid" });
      expect(await rateRows(db)).toEqual(before);
      const ok = await changeRate(db, { from: yesterday, rate: 1200, checkOpen: true, expectedOpenId: open });
      expect(ok).toMatchObject({ result: "ok", deleted: 0, closed: 1 });
      const rows = await rateRows(db);
      expect(spans(rows)).toEqual([`${start}~${twoAgo}`, `${yesterday}~`]);
      expect(rows.map((x) => x.rate)).toEqual([1000, 1200]);
    });

    it("오늘 값 바꾸기 — 오늘 시작한 줄은 대신하고, 그 전 줄은 어제로 닫는다", async () => {
      await clear(db);
      const open = await seedRate(db, day(-30), null, 1000);
      const first = await changeRate(db, { from: day(0), rate: 1200, checkOpen: true, expectedOpenId: open });
      expect(first).toMatchObject({ result: "ok", deleted: 0, closed: 1 });
      const again = await changeRate(db, { from: day(0), rate: 1250, checkOpen: true, expectedOpenId: first.id });
      expect(again).toMatchObject({ result: "ok", deleted: 1, closed: 0 });
      const rows = await rateRows(db);
      expect(spans(rows)).toEqual([`${day(-30)}~${day(-1)}`, `${day(0)}~`]);
      expect(rows[1].rate).toBe(1250);
    });

    it("빈 날 채우기 — 기존 줄은 그대로, 앞쪽에 닫힌 줄 하나", async () => {
      await clear(db);
      const open = await seedRate(db, day(-10), null, 1000);
      const r = await changeRate(db, { from: day(-40), to: day(-11), gapFill: true, rate: 900, checkOpen: true, expectedOpenId: open });
      expect(r).toMatchObject({ result: "ok", deleted: 0, closed: 0 });
      const rows = await rateRows(db);
      expect(spans(rows)).toEqual([`${day(-40)}~${day(-11)}`, `${day(-10)}~`]);
      expect(rows[1].id).toBe(open);
    });

    it("빈 날 채우기 — 이력이 없으면 지난 날짜부터 열린 줄, 그만둔 사람도 채울 수 있다", async () => {
      await clear(db);
      const r = await changeRate(db, { user: LEFT, from: day(-20), gapFill: true, rate: 950 });
      expect(r.result).toBe("ok");
      expect(spans(await rateRows(db, LEFT))).toEqual([`${day(-20)}~`]);
    });

    it("빈 날 채우기가 기존 줄과 겹치면(그 사이 더 이른 줄이 생김) 쓰지 않고 stale", async () => {
      await clear(db);
      await seedRate(db, day(-10), null, 1000);
      await seedRate(db, day(-25), day(-11), 980); // 화면이 본 뒤 다른 사람이 먼저 채움
      const r = await changeRate(db, { from: day(-40), to: day(-11), gapFill: true, rate: 900 });
      expect(r).toEqual({ result: "stale" });
      expect(spans(await rateRows(db))).toEqual([`${day(-25)}~${day(-11)}`, `${day(-10)}~`]);
    });

    it("화면이 본 열린 줄이 낡았으면(남이 먼저 바꿈) 아무것도 쓰지 않고 stale", async () => {
      await clear(db);
      const seen = await seedRate(db, day(-30), null, 1000);
      // 다른 사람이 먼저 바꿨다 — 열린 줄이 새 줄로 바뀜
      const other = await changeRate(db, { from: day(3), rate: 1500, checkOpen: true, expectedOpenId: seen });
      expect(other.result).toBe("ok");
      const before = await rateRows(db);
      const r = await changeRate(db, { from: day(7), rate: 1300, checkOpen: true, expectedOpenId: seen });
      expect(r).toEqual({ result: "stale" });
      expect(await rateRows(db)).toEqual(before);
      // 화면이 「열린 줄 없음」을 봤는데 그 사이 생긴 경우도 같다
      await clear(db);
      await seedRate(db, day(0), null, 1000);
      expect(await changeRate(db, { from: day(5), checkOpen: true, expectedOpenId: null })).toEqual({ result: "stale" });
      expect(spans(await rateRows(db))).toEqual([`${day(0)}~`]);
    });

    it("다른 회사 · 다른 사람 줄의 id 를 넘기면 stale — 그 줄도, 대상 줄도 그대로", async () => {
      await clear(db);
      const mine = await seedRate(db, day(-30), null, 1000);
      const otherPerson = await seedRate(db, day(-30), null, 2000, WORKER2);
      const otherOrg = await seedRate(db, day(-30), null, 3000, WORKER, ORG2);
      for (const foreign of [otherPerson, otherOrg]) {
        expect(await changeRate(db, { from: day(5), checkOpen: true, expectedOpenId: foreign })).toEqual({ result: "stale" });
      }
      expect((await rateRows(db)).map((r) => r.id)).toEqual([mine]);
      expect(spans(await rateRows(db, WORKER2))).toEqual([`${day(-30)}~`]);
      expect(spans(await rateRows(db, WORKER, ORG2))).toEqual([`${day(-30)}~`]);
      // 정상 바꾸기도 다른 회사 · 다른 사람 줄은 건드리지 않는다
      expect((await changeRate(db, { from: day(5), checkOpen: true, expectedOpenId: mine })).result).toBe("ok");
      expect(spans(await rateRows(db, WORKER2))).toEqual([`${day(-30)}~`]);
      expect(spans(await rateRows(db, WORKER, ORG2))).toEqual([`${day(-30)}~`]);
    });

    it("행위자가 그 회사 활성 멤버가 아니면 forbidden, 대상이 그 회사 사람이 아니면 invalid — 쓰지 않는다", async () => {
      await clear(db);
      expect(await changeRate(db, { actor: OUTSIDER, from: day(1) })).toEqual({ result: "forbidden" });
      expect(await changeRate(db, { actor: LEFT, from: day(1) })).toEqual({ result: "forbidden" });
      expect(await changeRate(db, { user: OUTSIDER, from: day(1) })).toEqual({ result: "invalid" });
      expect(await rateRows(db)).toEqual([]);
      expect(await rateRows(db, OUTSIDER)).toEqual([]);
    });

    it("잘못된 값은 invalid — 시급 0 · 없음, 지난 날짜로 보통 바꾸기, 끝 날짜가 앞섬, 보통 바꾸기에 끝 날짜", async () => {
      await clear(db);
      const open = await seedRate(db, day(-30), null, 1000);
      expect(await changeRate(db, { from: day(1), rate: 0 })).toEqual({ result: "invalid" });
      expect(await changeRate(db, { from: day(1), rate: null })).toEqual({ result: "invalid" });
      expect(await changeRate(db, { from: day(-5) })).toEqual({ result: "invalid" }); // 지난 이력을 지우지 않는다
      expect(await changeRate(db, { from: day(-40), to: day(-41), gapFill: true })).toEqual({ result: "invalid" });
      expect(await changeRate(db, { from: day(1), to: day(9) })).toEqual({ result: "invalid" });
      expect(await rateRows(db)).toEqual([{ id: open, rate: 1000, from: day(-30), to: null }]);
    });

    it("일반 역할(anon · authenticated)은 실행할 수 없다", async () => {
      for (const role of ["anon", "authenticated"]) {
        const err = await asRole(db, role, () =>
          errorOf(() =>
            db.query("select public.apply_hourly_rate_change($1, $2, $3, 1200, $4)", [ADMIN, ORG, WORKER, day(1)]),
          ),
        );
        expect(err?.code, role).toBe("42501");
      }
    });
  });

  // 되돌리기 확인: 0101 의 지우기를 「열린 줄만」으로 바꾼 변형(시험 안에서만 — 저장소 파일은 그대로)에서는
  // 위 「예정을 두 번 쌓은 뒤 더 이른 날로」의 기대가 깨진다. 즉 그 시험이 이 지우기 범위를 실제로 지킨다.
  describe.skipIf(!PGLITE_DIR)("변형 확인 — 지우기를 열린 줄만으로 되돌리면 쌓인 예정 시험이 잡는다", () => {
    const ORIGINAL = "and h.effective_from >= p_effective_from;\n    get diagnostics v_deleted = row_count;";
    const MUTATED = "and h.effective_from >= p_effective_from\n       and h.effective_to is null;\n    get diagnostics v_deleted = row_count;";

    it("변형이 함수의 지우기 한 곳에만 걸린다", () => {
      const def = functionDefinition(FN_SQL, "apply_hourly_rate_change");
      expect(def.split(ORIGINAL).length - 1).toBe(1);
    });

    it.each<Stage>(["fn-only", "with-constraint"])("%s — 닫힌 예정 줄이 남아 기대와 달라진다(제약이 있으면 23P01)", async (stage) => {
      const db = await makeDb(stage);
      await db.exec(functionDefinition(FN_SQL, "apply_hourly_rate_change").replace(ORIGINAL, MUTATED));
      const open = await seedStackedPending(db);
      let result: FnResult | null = null;
      const err = await errorOf(async () => {
        result = await changeRate(db, { from: day(5), rate: 1500, checkOpen: true, expectedOpenId: open });
      });
      const rows = await rateRows(db);
      const expected = [`${day(-30)}~${day(4)}`, `${day(5)}~`];
      expect(spans(rows)).not.toEqual(expected);
      expect(rows.some((x) => x.from === day(10) && x.to === day(19) && x.rate === 1200)).toBe(true);
      if (stage === "with-constraint") {
        expect(err?.code).toBe("23P01"); // 남은 닫힌 줄과 새 열린 줄이 겹친다 — 아무것도 쓰이지 않는다
      } else {
        expect(err).toBeNull();
        expect(result).toMatchObject({ result: "ok", deleted: 1 });
        expect(spans(rows)).toEqual([`${day(-30)}~${day(4)}`, `${day(5)}~`, `${day(10)}~${day(19)}`]);
      }
    }, 60_000);
  });

  describe.skipIf(!PGLITE_DIR)("0101 만 넣은 상태 — 지금 배포된 앱(먼저 넣기)이 그대로 돈다", () => {
    let db: Db;
    beforeAll(async () => {
      db = await makeDb("fn-only");
    }, 60_000);

    it("새 줄을 먼저 넣고 → 열린 줄을 닫는 옛 순서가 막히지 않는다", async () => {
      const open = await seedRate(db, day(-30), null, 1000);
      const err = await asRole(db, "service_role", () =>
        errorOf(async () => {
          await seedRate(db, day(5), null, 1200); // 먼저 넣기(잠깐 겹침)
          await db.query("update public.hourly_rate_history set effective_to = $2 where id = $1", [open, day(4)]);
        }),
      );
      expect(err).toBeNull();
      expect(spans(await rateRows(db))).toEqual([`${day(-30)}~${day(4)}`, `${day(5)}~`]);
    });
  });

  describe.skipIf(!PGLITE_DIR)("겹침 금지 제약(0102)", () => {
    let db: Db;
    beforeAll(async () => {
      db = await makeDb("with-constraint");
    }, 60_000);

    it("제약 두 개가 걸려 있다", async () => {
      const res = await db.query<{ conname: string; contype: string }>(
        "select conname, contype from pg_constraint where conname like '%_no_overlap' order by conname",
      );
      expect(res.rows).toEqual([
        { conname: "employment_type_history_no_overlap", contype: "x" },
        { conname: "hourly_rate_history_no_overlap", contype: "x" },
      ]);
    });

    it("같은 회사 · 같은 사람의 겹치는 기간은 막힌다(23P01) — 두 표 모두, 서비스 키로 직접 써도", async () => {
      await clear(db);
      await seedRate(db, day(-30), day(9));
      await seedEmp(db, day(-30), day(9));
      const cases: Array<[string, string | null]> = [
        [day(9), null], // 마지막 날 하루 겹침
        [day(-40), day(-30)], // 첫날 하루 겹침
        [day(-5), day(-1)], // 안에 들어감
        [day(-60), null], // 열린 줄이 통째로 덮음
      ];
      for (const [from, to] of cases) {
        const rate = await asRole(db, "service_role", () => errorOf(() => seedRate(db, from, to)));
        expect(rate?.code, `rate ${from}~${to}`).toBe("23P01");
        const emp = await asRole(db, "service_role", () => errorOf(() => seedEmp(db, from, to)));
        expect(emp?.code, `emp ${from}~${to}`).toBe("23P01");
      }
      // 먼저 넣기(옛 앱 순서)도 여기서 막힌다 — 그래서 0102 는 앱 배포 뒤에 넣는다
      await clear(db);
      await seedRate(db, day(-30), null);
      expect((await errorOf(() => seedRate(db, day(5), null)))?.code).toBe("23P01");
      // 닫힌 줄을 늘려 겹치게 하는 수정도 막힌다
      await clear(db);
      const first = await seedRate(db, day(-30), day(-1));
      await seedRate(db, day(0), null);
      const err = await errorOf(() => db.query("update public.hourly_rate_history set effective_to = null where id = $1", [first]));
      expect(err?.code).toBe("23P01");
    });

    it("하루 차이로 맞닿은 기간 · 다른 회사 · 다른 사람은 통과한다", async () => {
      await clear(db);
      await seedRate(db, day(-30), day(-1));
      await seedRate(db, day(0), day(9)); // 맞닿음
      await seedRate(db, day(10), null); // 맞닿음
      await seedRate(db, day(-30), null, 1000, WORKER2); // 같은 회사 · 다른 사람
      await seedRate(db, day(-30), null, 1000, WORKER, ORG2); // 다른 회사 · 같은 사람
      await seedEmp(db, day(-30), day(-1));
      await seedEmp(db, day(0), null, "salaried");
      await seedEmp(db, day(-30), null, "hourly", WORKER2);
      expect(spans(await rateRows(db))).toEqual([`${day(-30)}~${day(-1)}`, `${day(0)}~${day(9)}`, `${day(10)}~`]);
      expect(spans(await empRows(db))).toEqual([`${day(-30)}~${day(-1)}`, `${day(0)}~`]);
    });

    it("제약 위반은 search_path '' 함수 밖 · 안 어디서도 같은 코드 — 함수 안의 넣기도 제약을 본다", async () => {
      // 함수 안에서 제약 연산자(extensions 스키마의 uuid = · daterange &&)가 search_path '' 로도 돈다는 확인:
      // 정상 호출이 성공하고(위 each 묶음), 함수가 미리 못 거르는 겹침을 만들면 23P01 이 그대로 올라온다.
      await clear(db);
      await seedRate(db, day(-30), null, 1000);
      await db.exec(`
        create or replace function public.test_insert_rate(p_from date) returns void
          language plpgsql security definer set search_path = '' as $f$
        begin
          insert into public.hourly_rate_history (organization_id, user_id, hourly_rate, effective_from, created_by_user_id)
          values ('${ORG}', '${WORKER}', 1, p_from, '${ADMIN}');
        end $f$;
      `);
      const err = await errorOf(() => db.query("select public.test_insert_rate($1)", [day(3)]));
      expect(err?.code).toBe("23P01");
      await db.exec("drop function public.test_insert_rate(date);");
    });
  });

  describe.skipIf(!PGLITE_DIR)("0102 와 고용 형태 함수 · 초대 합류", () => {
    let db: Db;
    beforeAll(async () => {
      db = await makeDb("with-constraint");
    }, 60_000);

    it("고용 형태 바꾸기 — 닫기 → 넣기", async () => {
      await clear(db);
      const open = await seedEmp(db, day(-30), null, "hourly");
      const r = await changeEmp(db, { type: "salaried", from: day(10), closeIds: [open], closeTo: day(9) });
      expect(r).toMatchObject({ result: "ok", deleted: 0, closed: 1 });
      const rows = await empRows(db);
      expect(spans(rows)).toEqual([`${day(-30)}~${day(9)}`, `${day(10)}~`]);
      expect(rows.map((x) => x.type)).toEqual(["hourly", "salaried"]);
    });

    it("예정된 고용 형태를 더 이른 날로 — 앞 줄을 전날로 줄여 겹치지 않는다(전에는 겹친 줄이 남았다)", async () => {
      await clear(db);
      await seedEmp(db, day(-30), day(9), "hourly");
      const pending = await seedEmp(db, day(10), null, "salaried");
      const r = await changeEmp(db, { type: "salaried", from: day(5), deleteIds: [pending] });
      expect(r).toMatchObject({ result: "ok", deleted: 1, closed: 1 });
      expect(spans(await empRows(db))).toEqual([`${day(-30)}~${day(4)}`, `${day(5)}~`]);
    });

    it("예정 취소(지우기만 · 넣지 않음) · 낡은 열린 줄 stale 은 그대로", async () => {
      await clear(db);
      const active = await seedEmp(db, day(-30), day(9), "hourly");
      const pending = await seedEmp(db, day(10), null, "salaried");
      // 열린 줄을 빼먹고 열린 새 줄을 넣으려 하면 stale
      expect(await changeEmp(db, { type: "hourly", from: day(20) })).toEqual({ result: "stale" });
      expect((await empRows(db)).map((x) => x.id)).toEqual([active, pending]);
    });

    it("빈 날 채우기 — 맞닿으면 통과, 겹치면 쓰지 않고 stale", async () => {
      await clear(db);
      const open = await seedEmp(db, day(-10), null, "hourly");
      expect(await changeEmp(db, { type: "hourly", from: day(-40), to: day(-10) })).toEqual({ result: "stale" });
      expect((await empRows(db)).map((x) => x.id)).toEqual([open]);
      const ok = await changeEmp(db, { type: "hourly", from: day(-40), to: day(-11) });
      expect(ok.result).toBe("ok");
      expect(spans(await empRows(db))).toEqual([`${day(-40)}~${day(-11)}`, `${day(-10)}~`]);
    });

    it("어드민이 아니면 forbidden, 일반 역할은 실행 불가(권한 그대로)", async () => {
      await clear(db);
      expect(await changeEmp(db, { actor: WORKER2, type: "hourly", from: day(1) })).toEqual({ result: "forbidden" });
      const err = await asRole(db, "authenticated", () =>
        errorOf(() => db.query("select public.apply_employment_type_change($1, $2, $3, 'hourly', $4)", [ADMIN, ORG, WORKER, day(1)])),
      );
      expect(err?.code).toBe("42501");
      expect(await empRows(db)).toEqual([]);
    });

    it("초대 코드 합류 — 이력이 없을 때 한 줄 넣고, 다시 불러도 겹치지 않는다", async () => {
      await clear(db);
      await db.query(
        `insert into public.invite_codes (id, organization_id, code, tier, employment_type, issued_by_user_id, max_uses)
         values ($1, $2, 'JOIN01', 'staff', 'hourly', $3, 5)`,
        [INVITE, ORG, ADMIN],
      );
      const join = () =>
        asRole(db, "service_role", () =>
          db.query<{ status: string }>("select status from public.join_organization_with_invite_code($1, 'join01')", [JOINER]),
        );
      expect((await join()).rows[0].status).toBe("active");
      expect((await empRows(db, JOINER)).map((x) => `${x.type}:${x.to}`)).toEqual(["hourly:null"]);
      expect((await join()).rows[0].status).toBe("active"); // 이미 멤버 — 줄을 더 넣지 않는다
      expect(await empRows(db, JOINER)).toHaveLength(1);
      // 합류 뒤 바꾸기도 제약과 함께 돈다
      const [row] = await empRows(db, JOINER);
      const r = await changeEmp(db, { user: JOINER, type: "salaried", from: day(30), closeIds: [row.id], closeTo: day(29) });
      expect(r.result).toBe("ok");
    });
  });

  describe.skipIf(!PGLITE_DIR)("0102 — 겹친 데이터가 있으면 멈춘다", () => {
    const overlapRate = `
      insert into public.hourly_rate_history (organization_id, user_id, hourly_rate, effective_from, effective_to, created_by_user_id) values
        ('${ORG}', '${WORKER}', 1000, '2026-01-01', '2026-02-28', '${ADMIN}'),
        ('${ORG}', '${WORKER}', 1200, '2026-02-10', null, '${ADMIN}');`;
    const overlapEmp = `
      insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id) values
        ('${ORG}', '${WORKER}', 'hourly', '2026-01-01', null, '${ADMIN}'),
        ('${ORG}', '${WORKER}', 'salaried', '2026-03-01', null, '${ADMIN}');`;

    it.each([
      ["시급", overlapRate],
      ["고용 형태", overlapEmp],
    ])("%s 이력이 겹치면 분명한 메시지로 멈추고 아무것도 바꾸지 않는다", async (_label, seed) => {
      const db = await makeDb("fn-only", seed);
      const err = await errorOf(() => db.exec(CONSTRAINT_SQL));
      expect(err?.code).toBe("P0001");
      expect(err?.message).toContain("wage_history_overlap");
      expect(err?.message).toContain("nothing was changed");
      await db.exec("rollback;").catch(() => undefined);
      const cons = await db.query("select 1 from pg_constraint where conname like '%_no_overlap'");
      expect(cons.rows).toHaveLength(0);
      // 데이터는 그대로(고치지 않는다)
      const counts = await db.query<{ n: number }>(
        "select (select count(*) from public.hourly_rate_history)::int + (select count(*) from public.employment_type_history)::int as n",
      );
      expect(counts.rows[0].n).toBe(2);
    }, 60_000);

    it("겹치지 않는 데이터(맞닿은 기간 · 다른 사람)는 그대로 통과한다", async () => {
      const db = await makeDb(
        "with-constraint",
        `insert into public.hourly_rate_history (organization_id, user_id, hourly_rate, effective_from, effective_to, created_by_user_id) values
           ('${ORG}', '${WORKER}', 1000, '2026-01-01', '2026-02-28', '${ADMIN}'),
           ('${ORG}', '${WORKER}', 1200, '2026-03-01', null, '${ADMIN}'),
           ('${ORG}', '${WORKER2}', 1200, '2026-01-15', null, '${ADMIN}');`,
      );
      const cons = await db.query("select 1 from pg_constraint where conname like '%_no_overlap'");
      expect(cons.rows).toHaveLength(2);
    }, 60_000);
  });
});
