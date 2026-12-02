import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 로그인 계정 잠금 · 보안 문자 · 시도 제한 마이그레이션(202612020005)을 202611260005 위에 **실제 Postgres(PGlite)** 로 두 번
 * 올려 돌린다. 앱 규칙(src/lib/auth-attempt-limit.ts LOGIN_RULES · RATE_LIMITS)과 같은 숫자로 판정을 확인한다.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/auth-attempt-limit-pglite.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const BASE = "202611260005_auth_attempt_limits.sql";
const FILE = "202612020005_auth_attempts_lockout.sql";
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");

const EMAIL = "e".repeat(64);
const EMAIL2 = "f".repeat(64);
const IP = "1".repeat(64);
const IP2 = "2".repeat(64);

describe("잠금 마이그레이션 파일 — PGlite 없이", () => {
  it("함수 5개 SECURITY DEFINER · search_path='' · anon/authenticated 회수 · service_role 만", () => {
    const sql = read(FILE).replace(/--.*$/gm, "");
    for (const fn of ["auth_login_failure_count", "auth_lock_user_id", "take_rate_limit", "auth_login_begin", "auth_login_finish"]) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to service_role;`));
    }
    expect(sql.match(/security definer\s+set search_path = ''/g)).toHaveLength(5);
    expect(sql).not.toMatch(/to (anon|authenticated)/);
    expect(sql).not.toMatch(/drop function/i);
  });

  it("Access Token 훅 — SECURITY DEFINER 없이 supabase_auth_admin 만 실행 · 두 칸만 읽기 · fail open", () => {
    const sql = read(FILE).replace(/--.*$/gm, "");
    const body = sql.slice(sql.indexOf("create or replace function public.auth_lock_access_token_hook"));
    const fn = body.slice(0, body.indexOf("$$;") + 3);
    expect(fn).not.toMatch(/security definer/i);
    expect(fn).toMatch(/set search_path = ''/);
    expect(fn).toMatch(/exception when others then\s+return event;/);
    expect(sql).toContain("revoke all on function public.auth_lock_access_token_hook(jsonb) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.auth_lock_access_token_hook(jsonb) to supabase_auth_admin;");
    expect(sql).toContain("grant select (user_id, unlocked_at) on table public.auth_account_locks to supabase_auth_admin;");
    expect(sql).toMatch(/create policy auth_account_locks_auth_admin_read on public\.auth_account_locks\s+for select to supabase_auth_admin using \(true\);/);
  });

  it("풀린 지 이틀 지난 잠금을 지우는 크론(202611260005 와 같은 모양) — 풀리지 않은 잠금은 건드리지 않는다", () => {
    const sql = read(FILE).replace(/--.*$/gm, "");
    expect(sql).toMatch(/cron\.unschedule\('auth-account-locks-cleanup'\)/);
    expect(sql).toMatch(/cron\.schedule\(\s*'auth-account-locks-cleanup'/);
    expect(sql).toContain("delete from public.auth_account_locks where unlocked_at < now() - interval '2 days'");
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

// Supabase 에 원래 있는 것(역할 · auth.users · pg_cron)만 흉내.
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
    if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin; end if;
  end $$;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create schema cron;
  create table cron.job (jobname text);
  create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
`;

// 앱 LOGIN_RULES 와 같은 숫자.
const RULES = [3, 3600, 10, 86400, 30, 600] as const;

describe.skipIf(!PGLITE_DIR)("로그인 잠금 · 시도 제한 DB 함수 — PGlite", () => {
  let db: Db;

  type Begin = { status: string; retry_after_seconds: number; attempt_id: number | null; locked_now: boolean };
  const begin = async (email = EMAIL, ip: string | null = IP, captcha = false, plain: string | null = null) =>
    (
      await db.query<Begin>(`select * from public.auth_login_begin($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [
        email,
        ip,
        captcha,
        ...RULES,
        plain,
      ])
    ).rows[0];
  const finish = async (id: number | null, outcome: string, plain: string | null = null) =>
    (
      await db.query<{ locked_now: boolean; failures: number; locked: boolean }>(
        `select * from public.auth_login_finish($1, $2, $3, $4, $5, $6)`,
        [id, outcome, 3600, 10, 86400, plain],
      )
    ).rows[0];
  const fail = async (email = EMAIL, ip: string | null = IP, captcha = true, plain: string | null = null) => {
    const b = await begin(email, ip, captcha, plain);
    expect(b.status).toBe("allowed");
    return finish(b.attempt_id, "failure", plain);
  };
  const take = async (keyHash: string | null, ipHash: string | null, record = true, keyLimit = 3, ipLimit = 10) =>
    (
      await db.query<{ r: number }>(`select public.take_rate_limit('password_reset', 'email', $1, $2, 3600, $3, $4, $5) as r`, [
        keyHash,
        ipHash,
        keyLimit,
        ipLimit,
        record,
      ])
    ).rows[0].r;

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read(BASE));
    await db.exec(read(FILE));
    await db.exec(read(FILE)); // 다시 돌려도 안전한가.
  });

  beforeEach(async () => {
    await db.exec(`truncate public.auth_attempts, public.auth_account_locks; delete from auth.users;`);
  });

  it("표 · 함수 권한: anon/authenticated 는 아무것도 못 한다", async () => {
    const t = await db.query<{ anon: boolean; authed: boolean; service: boolean }>(
      `select has_table_privilege('anon', 'public.auth_account_locks', 'select') as anon,
              has_table_privilege('authenticated', 'public.auth_account_locks', 'select') as authed,
              has_table_privilege('service_role', 'public.auth_account_locks', 'update') as service`,
    );
    expect(t.rows[0]).toEqual({ anon: false, authed: false, service: true });
    const f = await db.query<{ proname: string; anon: boolean; authed: boolean; service: boolean }>(
      `select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed,
              has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('auth_login_failure_count', 'take_rate_limit', 'auth_login_begin', 'auth_login_finish')
        order by p.proname`,
    );
    expect(f.rows).toHaveLength(4);
    for (const row of f.rows) expect([row.anon, row.authed, row.service]).toEqual([false, false, true]);
    const rls = await db.query<{ relrowsecurity: boolean }>(
      `select relrowsecurity from pg_class where oid = 'public.auth_account_locks'::regclass`,
    );
    expect(rls.rows[0].relrowsecurity).toBe(true);
  });

  it("새 동작 · 키 종류를 받는다(제약을 다시 만들었다)", async () => {
    await db.query(
      `insert into public.auth_attempts (action, key_kind, key_hash) values ('invite', 'user', $1), ('client_error', 'ip', $1), ('recruit', 'ip', $1), ('lock_notice', 'email', $1)`,
      [IP],
    );
    await expect(db.query(`insert into public.auth_attempts (action, key_kind, key_hash) values ('nope', 'ip', $1)`, [IP])).rejects.toThrow();
  });

  it("3번 틀리면 보안 문자 — 통과 토큰이 있으면 계속 시도할 수 있다", async () => {
    for (let i = 1; i <= 3; i += 1) {
      const b = await begin(EMAIL, IP, false);
      expect(b.status).toBe("allowed");
      expect((await finish(b.attempt_id, "failure")).failures).toBe(i);
    }
    expect((await begin(EMAIL, IP, false)).status).toBe("needs_captcha");
    expect((await begin(EMAIL, IP, true)).status).toBe("allowed");
  });

  it("1시간 지난 실패는 보안 문자 수에서 빠진다(잠금 수에는 남는다)", async () => {
    for (let i = 0; i < 3; i += 1) await fail();
    await db.exec(`update public.auth_attempts set attempted_at = now() - interval '2 hours'`);
    expect((await begin(EMAIL, IP, false)).status).toBe("allowed");
    const count = await db.query<{ n: number }>(`select public.auth_login_failure_count($1, 86400) as n`, [EMAIL]);
    expect(count.rows[0].n).toBe(4); // 방금 begin 이 실패로 먼저 적은 줄 포함
  });

  it("10번째 실패에서 잠근다 — 그 뒤엔 맞는 비밀번호라도 locked, 저절로 안 풀림", async () => {
    for (let i = 1; i <= 9; i += 1) expect((await fail()).locked_now).toBe(false);
    expect((await fail()).locked_now).toBe(true);
    expect(await begin(EMAIL, IP, true)).toMatchObject({ status: "locked", attempt_id: null, locked_now: false });
    await db.exec(`update public.auth_attempts set attempted_at = now() - interval '3 days'`);
    expect((await begin(EMAIL, IP, true)).status).toBe("locked");
    const locks = await db.query(`select * from public.auth_account_locks where unlocked_at is null`);
    expect(locks.rows).toHaveLength(1);
    expect((await begin(EMAIL2, IP2, false)).status).toBe("allowed"); // 다른 계정은 그대로
  });

  // PGlite(WASM) 시계는 1ms 단위라 이어진 줄의 시각이 겹친다(운영 Postgres 는 1µs) — 단계 사이에 지난 기록을 1초 앞으로 민다.
  const age = () =>
    db.exec(
      `update public.auth_attempts set attempted_at = attempted_at - interval '1 second';
       update public.auth_account_locks set locked_at = locked_at - interval '1 second',
         unlocked_at = unlocked_at - interval '1 second';`,
    );

  it("성공하면 실패 세기를 처음부터", async () => {
    for (let i = 0; i < 5; i += 1) await fail();
    await age();
    const b = await begin(EMAIL, IP, true);
    await finish(b.attempt_id, "success");
    await age();
    const c = await begin(EMAIL, IP, false);
    expect(c.status).toBe("allowed");
    expect((await finish(c.attempt_id, "failure")).failures).toBe(1);
  });

  it("풀기(unlocked_at) 뒤에는 다시 0부터 — 다시 10번 틀려야 잠긴다", async () => {
    for (let i = 0; i < 10; i += 1) await fail();
    await age();
    await db.exec(`update public.auth_account_locks set unlocked_at = now(), unlock_method = 'admin' where unlocked_at is null`);
    await age();
    for (let i = 0; i < 9; i += 1) expect((await fail()).locked_now).toBe(false);
    expect((await fail()).locked_now).toBe(true);
    const locks = await db.query(`select * from public.auth_account_locks`);
    expect(locks.rows).toHaveLength(2);
  });

  it("void 는 세지 않는다(줄을 지움)", async () => {
    const b = await begin();
    expect(await finish(b.attempt_id, "void")).toEqual({ locked_now: false, failures: 0, locked: false });
  });

  it("begin 뒤 다른 요청이 잠갔으면 성공도 locked — 줄을 지우고 실패 세기를 처음으로 돌리지 않는다", async () => {
    for (let i = 0; i < 4; i += 1) await fail();
    await age();
    const b = await begin(EMAIL, IP, true);
    expect(b.status).toBe("allowed");
    await db.query(`insert into public.auth_account_locks (email_hash) values ($1)`, [EMAIL]);
    expect(await finish(b.attempt_id, "success")).toMatchObject({ locked_now: false, locked: true, failures: 4 });
    const row = await db.query(`select * from public.auth_attempts where id = $1`, [b.attempt_id]);
    expect(row.rows).toHaveLength(0);
    const ok = await db.query<{ n: number }>(`select count(*)::int as n from public.auth_attempts where succeeded = true`);
    expect(ok.rows[0].n).toBe(0);
    expect((await begin(EMAIL, IP, true)).status).toBe("locked");
  });

  it("잠금이 없으면 성공은 locked=false", async () => {
    const b = await begin();
    expect(await finish(b.attempt_id, "success")).toEqual({ locked_now: false, failures: 0, locked: false });
  });

  it("IP 10분 30번이면 ip_limited + 남은 초, 다른 IP 는 그대로", async () => {
    for (let i = 0; i < 30; i += 1) {
      const email = i.toString(16).padStart(2, "0").repeat(32);
      expect((await begin(email, IP, true)).status).toBe("allowed");
    }
    const limited = await begin(EMAIL2, IP, true);
    expect(limited.status).toBe("ip_limited");
    expect(limited.retry_after_seconds).toBeGreaterThan(500);
    expect(limited.retry_after_seconds).toBeLessThanOrEqual(600);
    expect((await begin(EMAIL2, IP2, true)).status).toBe("allowed");
  });

  it("finish 에 없는 id 를 주면 아무것도 안 한다 · 잘못된 결과는 거절", async () => {
    expect(await finish(999999, "failure")).toEqual({ locked_now: false, failures: 0, locked: false });
    await expect(finish(1, "maybe")).rejects.toThrow(/invalid outcome/);
  });

  it("take_rate_limit: 키 3번, 막힌 시도는 남기지 않음, record=false 는 보기만", async () => {
    for (let i = 0; i < 3; i += 1) expect(await take(EMAIL, IP)).toBe(0);
    expect(await take(EMAIL, IP)).toBeGreaterThan(3500);
    const rows = await db.query<{ n: number }>(`select count(*)::int as n from public.auth_attempts where key_kind = 'email'`);
    expect(rows.rows[0].n).toBe(3);

    expect(await take(null, IP2, false, 3, 1)).toBe(0);
    expect(await take(null, IP2, false, 3, 1)).toBe(0); // 보기만 — 안 쌓임
    expect(await take(null, IP2, true, 3, 1)).toBe(0);
    expect(await take(null, IP2, false, 3, 1)).toBeGreaterThan(0);
  });

  it("잠금 안내 메일(lock_notice)은 같은 이메일 하루 한 번", async () => {
    const notice = async () =>
      (await db.query<{ r: number }>(`select public.take_rate_limit('lock_notice', 'email', $1, null, 86400, 1, 1) as r`, [EMAIL])).rows[0].r;
    expect(await notice()).toBe(0);
    expect(await notice()).toBeGreaterThan(86000);
  });

  it("잘못된 입력은 거절", async () => {
    await expect(db.query(`select public.take_rate_limit('invite', 'ip', null, null, 600, 1, 1)`)).rejects.toThrow(/invalid key kind/);
    await expect(
      db.query(`select * from public.auth_login_begin('short', null, false, 3, 3600, 10, 86400, 30, 600)`),
    ).rejects.toThrow(/invalid email hash/);
    await expect(
      db.query(`select * from public.auth_login_begin($1, null, false, 10, 3600, 3, 86400, 30, 600)`, [EMAIL]),
    ).rejects.toThrow(/invalid limit/);
  });
  // ── ⑥ Access Token 훅 ─────────────────────────────────────────────────────────
  const USER = "6f1c2b9e-1d4a-4c3e-9b7a-0a1b2c3d4e5f";
  const nowSec = () => Math.floor(Date.now() / 1000);
  const event = (method: string, amr: unknown = [{ method, timestamp: nowSec() }], userId: string = USER) => ({
    user_id: userId,
    claims: { sub: userId, aud: "authenticated", role: "authenticated", amr },
    authentication_method: method,
  });
  // Supabase Auth 처럼 supabase_auth_admin 으로 부른다(RLS · 칸 권한까지 실제로 탄다).
  const hook = async (e: unknown) => {
    await db.exec(`set role supabase_auth_admin`);
    try {
      return (await db.query<{ r: unknown }>(`select public.auth_lock_access_token_hook($1::jsonb) as r`, [JSON.stringify(e)])).rows[0].r;
    } finally {
      await db.exec(`reset role`);
    }
  };
  const OTHER = "0b7d9c1a-2e3f-4a5b-8c6d-7e8f9a0b1c2d";
  const lockUser = async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'staff@example.com')`, [USER]);
    await db.query(`insert into public.auth_account_locks (email_hash, user_id) values ($1, $2)`, [EMAIL, USER]);
  };
  const LOCKED = { error: { http_code: 403, message: "account_locked" } };

  it("잠글 때 이메일로 auth.users 를 찾아 user_id 를 채운다 — 이메일 원문은 남기지 않음, 없는 주소는 비움", async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'staff@example.com')`, [USER]);
    for (let i = 0; i < 10; i += 1) await fail(EMAIL, IP, true, "Staff@Example.com");
    for (let i = 0; i < 10; i += 1) await fail(EMAIL2, IP2, true, "nobody@example.com");
    const rows = await db.query<{ email_hash: string; user_id: string | null }>(
      `select email_hash, user_id from public.auth_account_locks order by email_hash`,
    );
    expect(rows.rows).toEqual([
      { email_hash: EMAIL, user_id: USER },
      { email_hash: EMAIL2, user_id: null },
    ]);
    const dump = JSON.stringify((await db.query(`select * from public.auth_account_locks`)).rows);
    expect(dump).not.toContain("example.com");
  });

  it("begin 이 잠금 한도에서 잠글 때도 user_id 를 채운다", async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'staff@example.com')`, [USER]);
    for (let i = 0; i < 10; i += 1) {
      await db.query(`insert into public.auth_attempts (action, key_kind, key_hash, succeeded) values ('sign_in', 'email', $1, false)`, [EMAIL]);
    }
    expect(await begin(EMAIL, IP, true, "staff@example.com")).toMatchObject({ status: "locked", locked_now: true });
    const rows = await db.query<{ user_id: string }>(`select user_id from public.auth_account_locks`);
    expect(rows.rows[0].user_id).toBe(USER);
  });

  it("훅: 잠금이 없으면 event 그대로", async () => {
    const e = event("password");
    expect(await hook(e)).toEqual(e);
  });

  it("훅: 잠겨 있으면 비밀번호 로그인 · OAuth · 오래된 갱신은 403 account_locked", async () => {
    await lockUser();
    expect(await hook(event("password"))).toEqual(LOCKED);
    expect(await hook(event("oauth"))).toEqual(LOCKED);
    expect(await hook(event("token_refresh", [{ method: "password", timestamp: nowSec() - 60 }]))).toEqual(LOCKED);
  });

  it("훅: 잠겨 있어도 메일 링크 로그인(recovery · otp · magiclink · email/signup · invite)은 통과", async () => {
    await lockUser();
    for (const m of ["recovery", "otp", "magiclink", "email/signup", "invite"]) {
      const e = event(m);
      expect(await hook(e)).toEqual(e);
    }
  });

  it("훅: 1시간 안의 recovery · otp 세션 갱신은 통과, 1시간 지났거나 시각이 없으면 거절", async () => {
    await lockUser();
    const fresh = event("token_refresh", [{ method: "recovery", timestamp: nowSec() - 300 }]);
    expect(await hook(fresh)).toEqual(fresh);
    const otp = event("token_refresh", [{ method: "password", timestamp: nowSec() - 10 }, { method: "otp", timestamp: nowSec() - 60 }]);
    expect(await hook(otp)).toEqual(otp);
    expect(await hook(event("token_refresh", [{ method: "recovery", timestamp: nowSec() - 3700 }]))).toEqual(LOCKED);
    expect(await hook(event("token_refresh", [{ method: "recovery" }]))).toEqual(LOCKED);
    expect(await hook(event("token_refresh", ["recovery"]))).toEqual(LOCKED);
  });

  it("훅: 풀린 잠금 · 다른 사람 잠금은 막지 않는다", async () => {
    await db.query(`insert into auth.users (id, email) values ($1, 'staff@example.com'), ($2, 'other@example.com')`, [USER, OTHER]);
    await db.query(
      `insert into public.auth_account_locks (email_hash, user_id, unlocked_at, unlock_method) values ($1, $2, now(), 'admin')`,
      [EMAIL, USER],
    );
    await db.query(`insert into public.auth_account_locks (email_hash, user_id) values ($1, $2)`, [EMAIL2, OTHER]);
    const e = event("password");
    expect(await hook(e)).toEqual(e);
  });

  it("훅: 안에서 오류가 나면 event 그대로(fail open) — 잘못된 user_id · 읽기 권한 없음", async () => {
    const bad = event("password", [], "not-a-uuid");
    expect(await hook(bad)).toEqual(bad);
    await lockUser();
    expect(await hook(event("password"))).toEqual(LOCKED);
    await db.exec(`revoke select on public.auth_account_locks from supabase_auth_admin`);
    try {
      const e = event("password");
      expect(await hook(e)).toEqual(e);
    } finally {
      await db.exec(`grant select (user_id, unlocked_at) on public.auth_account_locks to supabase_auth_admin`);
    }
  });

  it("훅 권한: supabase_auth_admin 만 실행 · 잠금 표는 두 칸만 읽기", async () => {
    const r = await db.query<{ auth_admin: boolean; anon: boolean; authed: boolean; email_col: boolean; uid_col: boolean }>(
      `select has_function_privilege('supabase_auth_admin', 'public.auth_lock_access_token_hook(jsonb)', 'execute') as auth_admin,
              has_function_privilege('anon', 'public.auth_lock_access_token_hook(jsonb)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.auth_lock_access_token_hook(jsonb)', 'execute') as authed,
              has_column_privilege('supabase_auth_admin', 'public.auth_account_locks', 'email_hash', 'select') as email_col,
              has_column_privilege('supabase_auth_admin', 'public.auth_account_locks', 'user_id', 'select') as uid_col`,
    );
    expect(r.rows[0]).toEqual({ auth_admin: true, anon: false, authed: false, email_col: false, uid_col: true });
  });
});
