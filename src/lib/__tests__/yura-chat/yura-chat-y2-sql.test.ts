import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 「유라에게 묻기」 Y2 — 보호선 · 하루 한도 예약(yura_run_reserve)과 빠진 사람 30일 정리(yura_cleanup_orphans). 202701250201.
 * 문서: docs/product/51b-yura-chat-design.md §8
 *
 * PGlite 설치 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛰고 경고 줄을 남긴다) — Y1 검사와 같다.
 */

const Y1 = readFileSync(join(process.cwd(), "supabase/migrations", "202701250101_yura_chat_y1.sql"), "utf8");
const FILE = "202701250201_yura_chat_y2.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

describe("유라 Y2 — 파일", () => {
  it("회사 · 사람 데이터를 넣지 않는다(스키마만)", () => {
    expect(CODE).not.toMatch(/insert into public\.(organizations|yura_\w+|ai_org_settings|memberships)\b/i);
  });
  it("TRUNCATE · 전체 권한을 주지 않는다", () => {
    for (const grant of CODE.match(/\bgrant [^;]*;/gi) ?? []) expect(grant).not.toMatch(/truncate|\ball\b/i);
  });
  it("함수는 빈 search_path · 잠금을 오래 기다리지 않는다", () => {
    const functions = CODE.match(/create or replace function[\s\S]*?\$\$;?/g) ?? [];
    expect(functions.length).toBe(4);
    for (const fn of functions) expect(fn).toContain("set search_path = ''");
    expect(CODE).toContain("set local lock_timeout = '5s';");
  });
  it("유라 예약과 손님 답장 예약은 같은 잠금 키를 쓴다 — 합을 읽고 줄을 넣는 사이에 서로 끼어들지 못한다", () => {
    const body = (name: string) => CODE.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`))?.[0] ?? "";
    const LOCK = "perform pg_advisory_xact_lock(hashtext('guest_reply_assist_cap'));";
    for (const name of ["yura_run_reserve", "ai_run_reserve"]) {
      expect(body(name)).toContain(LOCK);
      expect(body(name).match(/pg_advisory_xact_lock/g)).toHaveLength(1);
    }
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
/** 설정 줄이 없는 회사 — 기본값(80% · 하루 50번)으로 읽어야 한다. */
const ORG_EMPTY = "00000000-0000-4000-8000-00000000000e";
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const CARL = "10000000-0000-4000-8000-000000000003";
/** A 회사에는 있고 B 회사에서는 빠진(removed) 사람. */
const DUAL = "10000000-0000-4000-8000-000000000004";
/** A 회사에서 빠진 사람. */
const GONE = "10000000-0000-4000-8000-000000000005";
const FRESH = "10000000-0000-4000-8000-000000000006";
/** A 회사에서 정지된 사람 · 초대 중인 사람 — 질문은 못 하지만 대화는 지우지 않는다. */
const SUSP = "10000000-0000-4000-8000-000000000007";
const INVITED = "10000000-0000-4000-8000-000000000008";
/** 계정을 지워 볼 사람. */
const LEAVER = "10000000-0000-4000-8000-000000000009";

const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema if not exists extensions;
  create schema auth;
  grant usage on schema public, extensions, auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;

  create table public.organizations (id uuid primary key);
  create function public.selected_organization_ids() returns uuid[] language sql stable security definer set search_path = '' as
    $f$ select '{}'::uuid[] $f$;
  create function public.set_updated_at() returns trigger language plpgsql as
    $f$ begin new.updated_at = now(); return new; end $f$;

  create type public.membership_status as enum ('invited', 'active', 'suspended', 'removed');
  create table public.memberships (
    organization_id uuid not null references public.organizations (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    status public.membership_status not null default 'active',
    unique (organization_id, user_id)
  );

  create table public.ai_org_settings (
    organization_id uuid primary key references public.organizations (id) on delete cascade,
    enabled boolean not null default false,
    paused_at timestamptz
  );
  create table public.ai_runs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations (id) on delete cascade,
    product text not null default 'guest_message' check (product in ('guest_message', 'pricing', 'checkin')),
    kind text not null,
    eval_set_id uuid,
    cost_micro_usd bigint not null default 0,
    decision_reasons text[] not null default '{}'::text[],
    created_at timestamptz not null default now(),
    constraint ai_runs_id_org_key unique (id, organization_id),
    constraint ai_runs_kind_check check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval', 'test_chat'))
  );
  create table public.guest_reply_assist_events (organization_id uuid not null, created_at timestamptz not null default now(), cost_micro_usd bigint not null default 0);
  create table public.guest_reply_candidate_runs (organization_id uuid not null, started_at timestamptz not null default now(), cost_micro_usd bigint not null default 0);
  grant select, insert, update, delete on public.ai_runs, public.ai_org_settings, public.guest_reply_assist_events, public.guest_reply_candidate_runs, public.memberships to service_role;

  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

  insert into public.organizations (id) values ('${ORG_A}'), ('${ORG_B}'), ('${ORG_EMPTY}');
  insert into auth.users (id) values ('${ANNA}'), ('${BEN}'), ('${CARL}'), ('${DUAL}'), ('${GONE}'), ('${FRESH}'), ('${SUSP}'), ('${INVITED}'), ('${LEAVER}');
  insert into public.memberships (organization_id, user_id, status) values
    ('${ORG_A}', '${ANNA}', 'active'), ('${ORG_A}', '${BEN}', 'active'), ('${ORG_A}', '${GONE}', 'removed'),
    ('${ORG_B}', '${CARL}', 'active'), ('${ORG_A}', '${DUAL}', 'active'), ('${ORG_B}', '${DUAL}', 'removed'),
    ('${ORG_EMPTY}', '${FRESH}', 'active'), ('${ORG_A}', '${SUSP}', 'suspended'), ('${ORG_A}', '${INVITED}', 'invited'),
    ('${ORG_A}', '${LEAVER}', 'active');
  insert into public.ai_org_settings (organization_id, enabled) values ('${ORG_A}', true), ('${ORG_B}', true);
`;

async function asRole<T>(db: Db, role: "service_role" | "authenticated" | "anon", run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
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

async function openDb(): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const { vector } = await import(pathToFileURL(join(base, "vector/index.js")).href);
  const { pg_trgm } = await import(pathToFileURL(join(base, "contrib/pg_trgm.js")).href);
  const db = new PGlite({ extensions: { pg_trgm, vector } }) as Db;
  await db.exec(SCHEMA);
  return db;
}

const MONTH = "2026-12-01T00:00:00Z";
const DAY = "2026-12-22T00:00:00Z";
const CAP = 1000;
type Reserve = { run_id?: string; reason?: string };

describe("유라 Y2 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[yura-chat-y2-sql] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다 — Y1 검사 파일 머리 주석의 설치 방법을 보세요.\n");
  });

  describe.runIf(Boolean(PGLITE_DIR))("적용 뒤", () => {
    let db: Db;

    const reserve = (org: string, user: string, over: { kind?: string; cap?: number | null; platform?: number; amount?: number; day?: string } = {}) =>
      asRole(db, "service_role", async () => {
        const result = await db.query<{ r: Reserve }>(
          `select public.yura_run_reserve($1, $2, $3, $4, $5, $6, $7, $8) as r`,
          [org, user, over.kind ?? "yura_chat", MONTH, over.day ?? DAY, "cap" in over ? over.cap : CAP, over.platform ?? 1_000_000, over.amount ?? 5],
        );
        return result.rows[0].r;
      });
    const spend = (org: string, cost: number) =>
      db.query(`insert into public.guest_reply_assist_events (organization_id, cost_micro_usd, created_at) values ($1, $2, '2026-12-10T00:00:00Z')`, [org, cost]);
    const guestReserve = (org: string, kind = "test_chat") =>
      asRole(db, "service_role", async () =>
        (await db.query<{ id: string | null }>(`select public.ai_run_reserve($1, $2, $3, $4, $5, $6) as id`, [org, kind, MONTH, CAP, 1_000_000, 5])).rows[0].id,
      );
    const reset = async () => {
      await db.exec(`delete from public.ai_runs; delete from public.guest_reply_assist_events;`);
      await db.exec(`update public.ai_org_settings set yura_guard_percent = 80, yura_daily_limit_per_user = 50`);
    };
    const cleanup = (now: string) =>
      asRole(db, "service_role", async () =>
        (await db.query<{ r: { marked: number; cleared: number; deleted: number } }>(`select public.yura_cleanup_orphans($1::timestamptz) as r`, [now])).rows[0].r,
      );
    const converse = async (org: string, user: string) => {
      const id = (
        await asRole(db, "service_role", () =>
          db.query<{ id: string }>(`insert into public.yura_conversations (organization_id, user_id) values ($1, $2) returning id`, [org, user]),
        )
      ).rows[0].id;
      await asRole(db, "service_role", async () => {
        await db.query(`insert into public.yura_messages (conversation_id, organization_id, user_id, role, content) values ($1, $2, $3, 'user', '질문')`, [id, org, user]);
        await db.query(`insert into public.yura_memories (conversation_id, organization_id, user_id, summary, covers_until) values ($1, $2, $3, '요약', now())`, [id, org, user]);
      });
      return id;
    };
    const orphanedAt = async (id: string) =>
      (await db.query<{ orphaned_at: string | null }>(`select orphaned_at from public.yura_conversations where id = $1`, [id])).rows[0]?.orphaned_at;
    const count = async (table: string, org: string, user: string) =>
      (await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where organization_id = $1 and user_id = $2`, [org, user])).rows[0].n;

    beforeAll(async () => {
      db = await openDb();
      await db.exec(Y1);
      await db.exec(SQL);
      // 다시 돌려도 같다(재실행 안전).
      await db.exec(SQL);
    });

    describe("보호선 · 하루 한도", () => {
      it("회사 설정 기본값 — 보호선 80% · 한 사람 하루 50번, 범위를 벗어난 값은 못 넣는다", async () => {
        const row = await db.query<{ g: number; d: number }>(`select yura_guard_percent as g, yura_daily_limit_per_user as d from public.ai_org_settings where organization_id = $1`, [ORG_A]);
        expect(row.rows[0]).toEqual({ g: 80, d: 50 });
        for (const bad of ["yura_guard_percent = 0", "yura_guard_percent = 101", "yura_daily_limit_per_user = 0", "yura_daily_limit_per_user = 1001"]) {
          expect(await errorCode(() => db.query(`update public.ai_org_settings set ${bad} where organization_id = $1`, [ORG_A]))).toBe("23514");
        }
      });

      it("보호선 아래면 예약한다 — product 'yura' · 물은 사람이 남는다", async () => {
        await reset();
        await spend(ORG_A, 790);
        const result = await reserve(ORG_A, ANNA);
        expect(result.run_id).toMatch(/^[0-9a-f-]{36}$/);
        const row = await db.query(`select organization_id, product, kind, user_id, cost_micro_usd::int as cost from public.ai_runs where id = $1`, [result.run_id]);
        expect(row.rows[0]).toEqual({ cost: 5, kind: "yura_chat", organization_id: ORG_A, product: "yura", user_id: ANNA });
      });

      it("회사 사용량이 보호선(80%)에 닿으면 유라만 멈춘다 — 손님 답장 쪽 예약은 그대로", async () => {
        await reset();
        await spend(ORG_A, 800);
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "yura_guard_reached" });
        expect(await reserve(ORG_A, ANNA, { kind: "yura_memory" })).toEqual({ reason: "yura_guard_reached" });
        expect(await guestReserve(ORG_A)).toMatch(/^[0-9a-f-]{36}$/);
        expect(await guestReserve(ORG_A, "kb_extract")).toMatch(/^[0-9a-f-]{36}$/);
        // 다른 회사는 자기 사용량으로만 본다.
        expect((await reserve(ORG_B, CARL)).run_id).toBeTruthy();
        expect((await db.query<{ n: number }>(`select count(*)::int as n from public.ai_runs where kind like 'yura%' and organization_id = $1`, [ORG_A])).rows[0].n).toBe(0);
      });

      it("보호선은 회사 설정을 따른다 — 설정 줄이 없는 회사는 80%", async () => {
        await reset();
        await db.query(`update public.ai_org_settings set yura_guard_percent = 50 where organization_id = $1`, [ORG_A]);
        await spend(ORG_A, 500);
        await spend(ORG_B, 500);
        await spend(ORG_EMPTY, 799);
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "yura_guard_reached" });
        expect((await reserve(ORG_B, CARL)).run_id).toBeTruthy();
        expect((await reserve(ORG_EMPTY, FRESH, { amount: 1 })).run_id).toBeTruthy();
        expect(await reserve(ORG_EMPTY, FRESH)).toEqual({ reason: "yura_guard_reached" });
      });

      it("한 사람 하루 한도 — 그 사람만 멈추고, 같은 회사의 다른 사람 · 다른 회사는 그대로", async () => {
        await reset();
        await db.query(`update public.ai_org_settings set yura_daily_limit_per_user = 2 where organization_id = $1`, [ORG_A]);
        expect((await reserve(ORG_A, ANNA)).run_id).toBeTruthy();
        expect((await reserve(ORG_A, ANNA)).run_id).toBeTruthy();
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "yura_daily_reached" });
        expect((await reserve(ORG_A, BEN)).run_id).toBeTruthy();
        expect((await reserve(ORG_B, CARL)).run_id).toBeTruthy();
        expect((await reserve(ORG_B, CARL)).run_id).toBeTruthy();
        expect((await reserve(ORG_B, CARL)).run_id).toBeTruthy();
        // 손님 답장 쪽은 사람 한도와 상관없다.
        expect(await guestReserve(ORG_A)).toBeTruthy();
      });

      it("하루의 시작 전에 쓴 것은 세지 않는다 · 기억 요약(yura_memory)은 질문 수로 세지 않는다", async () => {
        await reset();
        await db.query(`update public.ai_org_settings set yura_daily_limit_per_user = 1 where organization_id = $1`, [ORG_A]);
        await db.query(
          `insert into public.ai_runs (organization_id, product, kind, user_id, cost_micro_usd, created_at) values ($1, 'yura', 'yura_chat', $2, 5, '2026-12-21T23:59:59Z')`,
          [ORG_A, ANNA],
        );
        expect((await reserve(ORG_A, ANNA)).run_id).toBeTruthy();
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "yura_daily_reached" });
        expect((await reserve(ORG_A, ANNA, { kind: "yura_memory" })).run_id).toBeTruthy();
        // 하루의 시작을 뒤로 옮기면(다음 날) 다시 된다.
        expect((await reserve(ORG_A, ANNA, { day: "2030-01-01T00:00:00Z" })).run_id).toBeTruthy();
      });

      it("회사 한도 · 플랫폼 한도는 손님 답장과 같은 규칙으로 막는다", async () => {
        await reset();
        await db.query(`update public.ai_org_settings set yura_guard_percent = 100 where organization_id = $1`, [ORG_A]);
        await spend(ORG_A, 996);
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "cap_reached" });
        expect((await reserve(ORG_A, ANNA, { amount: 4 })).run_id).toBeTruthy();
        expect(await reserve(ORG_B, CARL, { platform: 1000 })).toEqual({ reason: "cap_reached" });
      });

      it("회사 한도가 없거나 0 이면 유라는 보호선에서 멈춘다(예약 줄 없음)", async () => {
        await reset();
        expect(await reserve(ORG_A, ANNA, { cap: 0 })).toEqual({ reason: "yura_guard_reached" });
        expect(await reserve(ORG_A, ANNA, { cap: null })).toEqual({ reason: "yura_guard_reached" });
        expect((await db.query<{ n: number }>(`select count(*)::int as n from public.ai_runs`)).rows[0].n).toBe(0);
      });

      it("모델을 부르기 전에 놓아 준 예약(yura_released)은 하루 한도에 세지 않는다", async () => {
        await reset();
        await db.query(`update public.ai_org_settings set yura_daily_limit_per_user = 1 where organization_id = $1`, [ORG_A]);
        const first = await reserve(ORG_A, ANNA);
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "yura_daily_reached" });
        await db.query(`update public.ai_runs set cost_micro_usd = 0, decision_reasons = array['yura_released'] where id = $1`, [first.run_id]);
        expect((await reserve(ORG_A, ANNA)).run_id).toBeTruthy();
        // 다른 사유로 끝난 질문은 그대로 센다.
        await db.query(`update public.ai_runs set decision_reasons = array['aborted'] where organization_id = $1`, [ORG_A]);
        expect(await reserve(ORG_A, ANNA)).toEqual({ reason: "yura_daily_reached" });
      });

      it("계정을 지우면 실행 줄은 남고 물은 사람만 비운다(비용 기록 유지)", async () => {
        await reset();
        const run = await reserve(ORG_A, LEAVER);
        expect(run.run_id).toBeTruthy();
        await db.query(`delete from auth.users where id = $1`, [LEAVER]);
        const row = await db.query(`select user_id, cost_micro_usd::int as cost, kind from public.ai_runs where id = $1`, [run.run_id]);
        expect(row.rows[0]).toEqual({ cost: 5, kind: "yura_chat", user_id: null });
      });

      it("지금 그 회사 사람이 아니면 예약하지 않는다(빠진 사람 · 멈춘 사람 · 초대 중 · 남의 회사)", async () => {
        await reset();
        expect(await reserve(ORG_A, GONE)).toEqual({ reason: "not_member" });
        expect(await reserve(ORG_A, SUSP)).toEqual({ reason: "not_member" });
        expect(await reserve(ORG_A, INVITED)).toEqual({ reason: "not_member" });
        expect(await reserve(ORG_B, DUAL)).toEqual({ reason: "not_member" });
        expect(await reserve(ORG_B, ANNA)).toEqual({ reason: "not_member" });
        expect((await db.query<{ n: number }>(`select count(*)::int as n from public.ai_runs`)).rows[0].n).toBe(0);
      });

      it("유라 kind 는 보호선 없는 옛 예약 함수로 못 들어간다 · 유라 예약은 유라 kind 만", async () => {
        expect(await errorCode(() => guestReserve(ORG_A, "yura_chat"))).toBe("22023");
        expect(await errorCode(() => guestReserve(ORG_A, "yura_memory"))).toBe("22023");
        expect(await errorCode(() => reserve(ORG_A, ANNA, { kind: "test_chat" }))).toBe("22023");
      });

      it("사람(authenticated · anon)은 예약 · 정리 함수를 부를 수 없다 — 다시 만든 ai_run_reserve 도", async () => {
        for (const role of ["authenticated", "anon"] as const) {
          expect(await errorCode(() => asRole(db, role, () => db.query(`select public.ai_run_reserve($1, 'test_chat', $2, 1000, 1000, 5)`, [ORG_A, MONTH])))).toBe("42501");
          expect(await errorCode(() => asRole(db, role, () => db.query(`select public.yura_clear_orphan_mark()`)))).toBe("42501");
          expect(await errorCode(() => asRole(db, role, () => db.query(`select public.yura_run_reserve($1, $2, 'yura_chat', $3, $4, 1000, 1000, 5)`, [ORG_A, ANNA, MONTH, DAY])))).toBe("42501");
          expect(await errorCode(() => asRole(db, role, () => db.query(`select public.yura_cleanup_orphans()`)))).toBe("42501");
        }
      });
    });

    describe("빠진 사람의 대화 — 30일 뒤 지우기", () => {
      const T0 = "2027-01-01T00:00:00Z";
      const ids: Record<string, string> = {};
      const setStatus = (org: string, user: string, status: string) =>
        db.query(`update public.memberships set status = $3::public.membership_status where organization_id = $1 and user_id = $2`, [org, user, status]);

      beforeAll(async () => {
        ids.anna = await converse(ORG_A, ANNA);
        ids.gone = await converse(ORG_A, GONE);
        ids.gone2 = await converse(ORG_A, GONE);
        ids.carl = await converse(ORG_B, CARL);
        ids.dualA = await converse(ORG_A, DUAL);
        ids.dualB = await converse(ORG_B, DUAL);
        ids.susp = await converse(ORG_A, SUSP);
        ids.invited = await converse(ORG_A, INVITED);
      });

      it("처음 본 날을 남긴다 — 정말 빠진 사람(removed)만. 정지 · 초대 중은 표시하지 않는다", async () => {
        expect(await cleanup(T0)).toEqual({ cleared: 0, deleted: 0, marked: 3 });
        expect(await orphanedAt(ids.gone)).toBeTruthy();
        expect(await orphanedAt(ids.gone2)).toBeTruthy();
        expect(await orphanedAt(ids.dualB)).toBeTruthy();
        expect(await orphanedAt(ids.anna)).toBeNull();
        expect(await orphanedAt(ids.carl)).toBeNull();
        expect(await orphanedAt(ids.dualA)).toBeNull();
        expect(await orphanedAt(ids.susp)).toBeNull();
        expect(await orphanedAt(ids.invited)).toBeNull();
      });

      it("30일이 안 됐으면 지우지 않고, 처음 본 날도 다시 쓰지 않는다", async () => {
        expect(await cleanup("2027-01-30T23:59:59Z")).toEqual({ cleared: 0, deleted: 0, marked: 0 });
        expect(new Date((await orphanedAt(ids.gone)) as string).toISOString()).toBe("2027-01-01T00:00:00.000Z");
        expect(await count("yura_messages", ORG_A, GONE)).toBe(2);
      });

      it("다시 들어오면 그 자리에서 표시가 지워진다(정리 작업을 기다리지 않는다) — 정지 · 초대 중으로 돌아와도", async () => {
        for (const status of ["active", "suspended", "invited"]) {
          await setStatus(ORG_A, GONE, "removed");
          await db.query(`update public.yura_conversations set orphaned_at = $3 where organization_id = $1 and user_id = $2`, [ORG_A, GONE, T0]);
          await setStatus(ORG_A, GONE, status);
          expect(await orphanedAt(ids.gone)).toBeNull();
          expect(await orphanedAt(ids.gone2)).toBeNull();
        }
        // 다른 회사 · 다른 사람의 표시는 건드리지 않는다.
        expect(await orphanedAt(ids.dualB)).toBeTruthy();
        // 30일이 한참 지난 날 정리해도 돌아온 사람의 대화는 남는다.
        expect(await cleanup("2027-06-01T00:00:00Z")).toEqual({ cleared: 0, deleted: 1, marked: 0 });
        expect(await count("yura_conversations", ORG_A, GONE)).toBe(2);
      });

      it("새로 들어온 멤버십 줄(insert)도 표시를 지운다 · 사람(authenticated)이 멤버십을 바꿔도 동작한다", async () => {
        await db.query(`delete from public.memberships where organization_id = $1 and user_id = $2`, [ORG_A, GONE]);
        await db.query(`update public.yura_conversations set orphaned_at = $3 where organization_id = $1 and user_id = $2`, [ORG_A, GONE, T0]);
        await db.exec(`grant insert on public.memberships to authenticated`);
        await asRole(db, "authenticated", () => db.query(`insert into public.memberships (organization_id, user_id, status) values ($1, $2, 'invited')`, [ORG_A, GONE]));
        expect(await orphanedAt(ids.gone)).toBeNull();
        await setStatus(ORG_A, GONE, "active");
      });

      it("트리거가 놓쳐도 정리 작업이 지우기 전에 한 번 더 본다", async () => {
        await db.exec(`alter table public.memberships disable trigger yura_memberships_clear_orphan_mark`);
        try {
          await db.query(`update public.yura_conversations set orphaned_at = $3 where organization_id = $1 and user_id = $2`, [ORG_A, GONE, T0]);
          expect(await cleanup("2027-06-02T00:00:00Z")).toEqual({ cleared: 2, deleted: 0, marked: 0 });
          expect(await count("yura_conversations", ORG_A, GONE)).toBe(2);
        } finally {
          await db.exec(`alter table public.memberships enable trigger yura_memberships_clear_orphan_mark`);
        }
      });

      it("30일이 지나면 그 회사의 대화 · 글 · 기억을 지운다 — 같은 사람의 다른 회사 · 다른 사람은 그대로", async () => {
        // 앞 검사의 2027-06-01 실행이 B 회사에서 빠진 DUAL 의 대화(1월 1일 표시)를 지웠다.
        expect(await count("yura_conversations", ORG_B, DUAL)).toBe(0);
        expect(await count("yura_messages", ORG_B, DUAL)).toBe(0);
        expect(await count("yura_memories", ORG_B, DUAL)).toBe(0);
        expect(await count("yura_conversations", ORG_A, DUAL)).toBe(1);
        expect(await count("yura_messages", ORG_A, DUAL)).toBe(1);
        expect(await count("yura_conversations", ORG_B, CARL)).toBe(1);
        expect(await count("yura_memories", ORG_A, ANNA)).toBe(1);
      });

      it("정지 · 초대 중인 사람의 대화는 아무리 지나도 지우지 않는다", async () => {
        expect(await count("yura_conversations", ORG_A, SUSP)).toBe(1);
        expect(await count("yura_conversations", ORG_A, INVITED)).toBe(1);
        expect(await orphanedAt(ids.susp)).toBeNull();
        expect(await orphanedAt(ids.invited)).toBeNull();
      });

      it("다시 빠지면 그날부터 새로 30일을 센다 · 멤버십 줄이 아예 없어도 같다", async () => {
        await db.query(`delete from public.memberships where organization_id = $1 and user_id = $2`, [ORG_A, GONE]);
        expect(await cleanup("2027-07-01T00:00:00Z")).toEqual({ cleared: 0, deleted: 0, marked: 2 });
        expect((await cleanup("2027-07-30T00:00:00Z")).deleted).toBe(0);
        expect(await cleanup("2027-07-31T00:00:00Z")).toEqual({ cleared: 0, deleted: 2, marked: 0 });
        expect(await count("yura_messages", ORG_A, GONE)).toBe(0);
        expect(await count("yura_memories", ORG_A, GONE)).toBe(0);
      });

      it("보관 기간은 하루보다 짧게 줄 수 없다", async () => {
        expect(await errorCode(() => asRole(db, "service_role", () => db.query(`select public.yura_cleanup_orphans(now(), 0)`)))).toBe("22023");
      });

      it("사람은 표시 칸을 고칠 수 없다 — 서버(service_role)만", async () => {
        expect(await errorCode(() => asRole(db, "authenticated", () => db.query(`update public.yura_conversations set orphaned_at = null`)))).toBe("42501");
        expect(await errorCode(() => asRole(db, "service_role", () => db.query(`update public.yura_conversations set orphaned_at = null where id = $1`, [ids.anna])))).toBeNull();
      });
    });
  });
});
