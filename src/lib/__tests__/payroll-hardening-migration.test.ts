import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 알바 급여 점검 수정(2026-12-02, 202612020101) — 마이그레이션 정적 확인 + 실제 역할로 함수 · 권한.
 * 문서: docs/engineering/05-rls-permissions.md 「알바 급여 점검 수정(2026-12-02)」 · docs/product/40 §4-3 · §4-4
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/payroll-hardening-migration.test.ts
 * PGlite 는 연결이 하나라 잠금 경합 자체는 재현하지 못한다 — 상태 조건 · 결과 코드 · 권한만 본다.
 */

const FILE = "202612020101_payroll_hardening.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const PAYROLL_TABLES = [
  "payroll_month_approvals",
  "payroll_month_approval_events",
  "payroll_payment_checks",
  "payroll_month_inputs",
  "payroll_member_settings",
  "org_payroll_settings",
  "member_bank_accounts",
  "member_bank_account_changes",
] as const;

const LEGACY_TABLES = [
  "attendance_sites",
  "attendance_qr_tokens",
  "attendance_sessions",
  "attendance_breaks",
  "attendance_attempt_logs",
  "attendance_correction_requests",
  "attendance_session_audits",
  "employment_type_history",
  "hourly_rate_history",
  "attendance_month_snapshots",
  "attendance_export_logs",
] as const;

const FUNCS = [
  "payroll_write_month_inputs(uuid, date, uuid, jsonb)",
  "payroll_set_payment_check(uuid, date, uuid, text, boolean, uuid)",
  "payroll_round_rollback(uuid, date, text, text, uuid)",
  "payroll_month_inputs_version(uuid, date)",
  "payroll_request_approval(uuid, date, uuid, text, text, jsonb, timestamptz, uuid, uuid)",
  "payroll_bank_save(uuid, uuid, uuid, jsonb, boolean, jsonb)",
  "payroll_bank_confirm(uuid, uuid, uuid, jsonb)",
] as const;

describe("급여 점검 수정 — 파일", () => {
  it("파일 전체가 한 거래(begin; … commit;)", () => {
    const body = CODE.trim();
    expect(body.startsWith("begin;")).toBe(true);
    expect(body.endsWith("commit;")).toBe(true);
  });

  it("함수 모두 security definer · search_path = public · 실행은 service_role 만", () => {
    for (const f of FUNCS) {
      expect(CODE).toContain(`revoke all on function public.${f} from public, anon, authenticated;`);
      expect(CODE).toContain(`grant execute on function public.${f} to service_role;`);
    }
    expect(CODE.match(/security definer\s+set search_path = public/g)?.length).toBe(FUNCS.length);
  });

  it("쓰기 함수는 회차 줄을 잠그고 상태를 본다", () => {
    expect(CODE).toMatch(/for share;\s+if v_status is distinct from 'preparing' then\s+raise exception 'payroll_locked'/);
    expect(CODE).toMatch(/for share;\s+if v_status is null or v_status not in \('paying', 'paid'\) then\s+return 'not_paying'/);
    expect(CODE).toMatch(/for update;\s+if v_status is null or v_status is distinct from p_from then\s+return 'conflict'/);
  });

  it("급여 표 8개는 anon · authenticated 모두 회수, 예전 근태 표 11개는 authenticated 읽기만 남김", () => {
    const payroll = CODE.match(/revoke all on table([^;]*)from anon, authenticated;/)?.[1] ?? "";
    for (const t of PAYROLL_TABLES) expect(payroll, t).toContain(`public.${t}`);
    const legacyAnon = CODE.match(/revoke all on table([^;]*)from anon;/)?.[1] ?? "";
    const legacyAuth = CODE.match(/revoke insert, update, delete, truncate, references, trigger on table([^;]*)from authenticated;/)?.[1] ?? "";
    for (const t of LEGACY_TABLES) {
      expect(legacyAnon, t).toContain(`public.${t}`);
      expect(legacyAuth, t).toContain(`public.${t}`);
    }
    expect(CODE).not.toMatch(/grant (select|insert|update|delete|all) on/i);
    expect(CODE).not.toMatch(/create policy|drop policy|alter policy/);
  });

  it("계좌 확인 대기를 만든 사람 칸 + 예전 확인 대기 줄은 본인으로 채움", () => {
    expect(CODE).toContain("add column if not exists pending_changed_by uuid references public.profiles(id) on delete set null");
    expect(CODE).toMatch(/update public\.member_bank_accounts set pending_changed_by = user_id\s+where pending and pending_changed_by is null;/);
  });

  it("결재 요청은 회차 줄을 FOR UPDATE 로 잠근 뒤 상태 · 손 입력 판을 본다", () => {
    expect(CODE).toMatch(/for update;\s+if v_status is distinct from 'preparing' then\s+return 'conflict';\s+end if;\s+if public\.payroll_month_inputs_version\(p_org, p_month\) is distinct from p_inputs_version then\s+return 'stale';/);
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
const ACTOR = "00000000-0000-4000-8000-000000000001";
const PRESIDENT = "00000000-0000-4000-8000-000000000002";
const WORKER = "00000000-0000-4000-8000-000000000003";
const WORKER2 = "00000000-0000-4000-8000-000000000004";
const MONTH = "2026-11-01";

/** 적용 전 운영과 같은 모양 — 급여 표(정책 없음) + 예전 근태 표(읽기 정책 + 표 단위 쓰기 grant). 칸은 줄였다. */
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

  create table public.organizations (id uuid primary key);
  create table public.profiles (id uuid primary key);
  insert into public.organizations values ('${ORG}');
  insert into public.profiles values ('${ACTOR}'), ('${PRESIDENT}'), ('${WORKER}'), ('${WORKER2}');

  create table public.payroll_month_approvals (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    target_month date not null check (extract(day from target_month) = 1),
    status text not null default 'preparing'
      check (status in ('preparing', 'approval_senmu', 'approval_president', 'paying', 'paid', 'sent_to_accountant')),
    snapshot jsonb,
    requested_by uuid, requested_at timestamptz,
    senmu_approver_id uuid, president_approver_id uuid,
    senmu_approved_by uuid, senmu_approved_at timestamptz,
    president_approved_by uuid, president_approved_at timestamptz,
    paid_at timestamptz, sent_by uuid, sent_at timestamptz,
    updated_at timestamptz not null default now(),
    primary key (organization_id, target_month),
    check (status = 'preparing' or snapshot is not null)
  );
  create table public.payroll_month_approval_events (id uuid primary key default gen_random_uuid(), organization_id uuid not null);
  create table public.payroll_payment_checks (
    organization_id uuid not null, user_id uuid not null, target_month date not null,
    envelope_by uuid, envelope_at timestamptz, received_by uuid, received_at timestamptz,
    transferred_by uuid, transferred_at timestamptz,
    updated_at timestamptz not null default now(),
    primary key (organization_id, user_id, target_month),
    check (received_at is null or envelope_at is not null)
  );
  create table public.payroll_month_inputs (
    organization_id uuid not null, user_id uuid not null, target_month date not null,
    overtime integer not null default 0, weekend integer not null default 0, special integer not null default 0,
    prev_adjustment integer not null default 0,
    prev_adjustment_kind text not null default 'taxable' check (prev_adjustment_kind in ('taxable', 'commute')),
    prev_adjustment_month date,
    year_end_adjustment integer not null default 0,
    withholding_override integer check (withholding_override is null or withholding_override >= 0),
    withholding_override_reason text,
    employment_insurance_override integer check (employment_insurance_override is null or employment_insurance_override >= 0),
    memo text,
    payment_method_override text check (payment_method_override is null or payment_method_override in ('cash', 'transfer')),
    updated_by uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (organization_id, user_id, target_month)
  );
  create table public.payroll_member_settings (organization_id uuid not null, user_id uuid not null, updated_at timestamptz not null default now(),
    primary key (organization_id, user_id));
  create table public.org_payroll_settings (organization_id uuid primary key);
  create table public.member_bank_accounts (
    organization_id uuid not null, user_id uuid not null,
    bank_name text not null default '', branch_name text not null default '',
    account_type text not null default 'ordinary' check (account_type in ('ordinary', 'current')),
    account_number text not null default '0000000', holder_kana text not null default '',
    pending boolean not null default false,
    confirmed_bank_name text, confirmed_branch_name text, confirmed_account_type text,
    confirmed_account_number text, confirmed_holder_kana text,
    confirmed_by uuid, confirmed_at timestamptz,
    updated_by uuid, updated_at timestamptz not null default now(), created_at timestamptz not null default now(),
    primary key (organization_id, user_id));
  create table public.member_bank_account_changes (
    id bigint generated always as identity primary key, organization_id uuid not null, user_id uuid,
    kind text check (kind in ('created', 'updated', 'confirmed')), by_self boolean not null default false,
    changed_by uuid, prev_bank_name text, prev_last4 text, new_bank_name text,
    new_last4 text check (new_last4 is null or new_last4 ~ '^[0-9]{4}$'),
    created_at timestamptz not null default now());
  -- 적용 전 확인 대기 줄(본인 변경, 바꾼 사람 칸 없음) — 백필 대상. WORKER2 는 확인된 줄(대상 아님).
  insert into public.member_bank_accounts (organization_id, user_id, pending) values ('${ORG}', '${WORKER}', true), ('${ORG}', '${WORKER2}', false);

  ${PAYROLL_TABLES.map((t) => `alter table public.${t} enable row level security;`).join("\n  ")}

  ${LEGACY_TABLES.map(
    (t) => `create table public.${t} (id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid);
  alter table public.${t} enable row level security;
  create policy "${t} own read" on public.${t} for select using (user_id = auth.uid());
  insert into public.${t} (organization_id, user_id) values ('${ORG}', '${WORKER}');`,
  ).join("\n  ")}

  alter table public.hourly_rate_history add column hourly_rate numeric not null default 1100,
    add column effective_from date not null default '2026-01-01', add column effective_to date;

  grant all on all tables in schema public to anon, authenticated, service_role;
  grant all on all sequences in schema public to anon, authenticated, service_role;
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

function writeInputs(db: Db, rows: unknown[]) {
  return db.query<Record<string, unknown>>("select * from public.payroll_write_month_inputs($1, $2, $3, $4::jsonb)", [
    ORG,
    MONTH,
    ACTOR,
    JSON.stringify(rows),
  ]);
}

async function setCheck(db: Db, user: string, kind: string, on: boolean): Promise<string> {
  const { rows } = await db.query<{ r: string }>("select public.payroll_set_payment_check($1, $2, $3, $4, $5, $6) as r", [
    ORG,
    MONTH,
    user,
    kind,
    on,
    ACTOR,
  ]);
  return rows[0].r;
}

async function rollback(db: Db, from: string, to: string, actor: string | null): Promise<string> {
  const { rows } = await db.query<{ r: string }>("select public.payroll_round_rollback($1, $2, $3, $4, $5) as r", [ORG, MONTH, from, to, actor]);
  return rows[0].r;
}

async function setStatus(db: Db, status: string, presidentBy: string | null = null) {
  await db.query(
    `update public.payroll_month_approvals set status = $1, snapshot = case when $1 = 'preparing' then null else '{"v":1}'::jsonb end,
       president_approved_by = $2::uuid, president_approved_at = case when $2::uuid is null then null else now() end
     where organization_id = $3 and target_month = $4`,
    [status, presidentBy, ORG, MONTH],
  );
}

async function inputsVersion(db: Db): Promise<string> {
  const { rows } = await db.query<{ v: string }>("select public.payroll_month_inputs_version($1, $2) as v", [ORG, MONTH]);
  return rows[0].v;
}

async function requestApproval(db: Db, version: string, status = "approval_president", senmu: string | null = null): Promise<string> {
  const { rows } = await db.query<{ r: string }>(
    "select public.payroll_request_approval($1, $2, $3, $4, $5, $6::jsonb, now(), $7, $8) as r",
    [ORG, MONTH, ACTOR, version, status, JSON.stringify({ v: 1, rows: [] }), senmu, PRESIDENT],
  );
  return rows[0].r;
}

const ACCOUNT = { bank_name: "みずほ", branch_name: "新宿", account_type: "ordinary", account_number: "1234567", holder_kana: "ヤマダ" };

function bankSave(db: Db, user: string, actor: string, account: Record<string, string>, pending: boolean, history: Record<string, unknown>) {
  return db.query<Record<string, unknown>>("select * from public.payroll_bank_save($1, $2, $3, $4::jsonb, $5, $6::jsonb)", [
    ORG,
    user,
    actor,
    JSON.stringify(account),
    pending,
    JSON.stringify(history),
  ]);
}

function bankConfirm(db: Db, user: string, actor: string, expect: Record<string, unknown>) {
  return db.query<Record<string, unknown>>("select * from public.payroll_bank_confirm($1, $2, $3, $4::jsonb)", [
    ORG,
    user,
    actor,
    JSON.stringify(expect),
  ]);
}

async function bankHistory(db: Db, user: string): Promise<{ kind: string; changed_by: string; new_last4: string }[]> {
  const { rows } = await db.query<{ kind: string; changed_by: string; new_last4: string }>(
    "select kind, changed_by, new_last4 from public.member_bank_account_changes where user_id = $1 order by id",
    [user],
  );
  return rows;
}

async function statusNow(db: Db): Promise<string | undefined> {
  const { rows } = await db.query<{ status: string }>(
    "select status from public.payroll_month_approvals where organization_id = $1 and target_month = $2",
    [ORG, MONTH],
  );
  return rows[0]?.status;
}

describe("급여 점검 수정 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[payroll-hardening-migration] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("급여 점검 수정 — PGlite(실제 역할)", () => {
  let db: Db;
  let truncateBefore: { code: string; message: string } | null = { code: "unset", message: "" };

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    // 적용 전 빈틈 재현 — authenticated 가 급여 표를 TRUNCATE 할 수 있었다(거래 안에서 되돌림).
    truncateBefore = await asRole(db, "authenticated", WORKER, async () => {
      await db.exec("begin");
      try {
        return await errorOf(() => db.query("truncate public.payroll_payment_checks"));
      } finally {
        await db.exec("rollback");
      }
    });
    await db.exec(SQL);
    await db.exec(SQL); // 두 번 돌려도 같은 결과(멱등).
  }, 60_000);

  it("적용 전 — authenticated TRUNCATE 가 통과했다", () => {
    expect(truncateBefore).toBeNull();
  });

  it("백필 — 예전 확인 대기 줄은 바꾼 사람 = 본인, 확인된 줄은 그대로", async () => {
    const { rows } = await db.query<{ user_id: string; pending_changed_by: string | null }>(
      "select user_id, pending_changed_by from public.member_bank_accounts order by user_id",
    );
    expect(rows).toEqual([
      { user_id: WORKER, pending_changed_by: WORKER },
      { user_id: WORKER2, pending_changed_by: null },
    ]);
  });

  it("손 입력 — 회차 줄이 없으면 준비 중으로 만들고, 패치에 있는 칸만 쓴다", async () => {
    const first = await asRole(db, "service_role", null, () =>
      writeInputs(db, [{ user_id: WORKER, patch: { overtime: 1200, memo: "a" } }]),
    );
    expect(first.rows[0]).toMatchObject({ overtime: 1200, memo: "a", weekend: 0, prev_adjustment_kind: "taxable", updated_by: ACTOR });
    expect(await statusNow(db)).toBe("preparing");

    const second = await asRole(db, "service_role", null, () =>
      writeInputs(db, [
        { user_id: WORKER, patch: { weekend: 500, memo: null } },
        { user_id: WORKER2, patch: { special: 300 } },
      ]),
    );
    expect(second.rows).toHaveLength(2);
    expect(second.rows[0]).toMatchObject({ overtime: 1200, weekend: 500, memo: null });
    expect(second.rows[1]).toMatchObject({ special: 300, overtime: 0 });
  });

  it("손 입력 — 결재 요청 뒤(준비 중이 아님)는 payroll_locked, 아무 줄도 바뀌지 않는다", async () => {
    await setStatus(db, "approval_president");
    const err = await asRole(db, "service_role", null, () =>
      errorOf(() => writeInputs(db, [{ user_id: WORKER, patch: { overtime: 9999 } }])),
    );
    expect(err?.message).toContain("payroll_locked");
    const { rows } = await db.query<{ overtime: number }>(
      `select overtime from public.payroll_month_inputs where user_id = '${WORKER}'`,
    );
    expect(rows[0].overtime).toBe(1200);
  });

  it("지급 체크 — 지급 중이 아니면 not_paying", async () => {
    expect(await asRole(db, "service_role", null, () => setCheck(db, WORKER, "envelope", true))).toBe("not_paying");
    const { rows } = await db.query("select 1 from public.payroll_payment_checks");
    expect(rows).toHaveLength(0);
  });

  it("지급 체크 — 지급 중엔 켜고 끄고, 봉투 없이 본인 확인은 order", async () => {
    await setStatus(db, "paying", PRESIDENT);
    expect(await asRole(db, "service_role", null, () => setCheck(db, WORKER, "received", true))).toBe("order");
    expect(await asRole(db, "service_role", null, () => setCheck(db, WORKER, "envelope", true))).toBe("ok");
    expect(await asRole(db, "service_role", null, () => setCheck(db, WORKER, "received", true))).toBe("ok");
    expect(await asRole(db, "service_role", null, () => setCheck(db, WORKER, "envelope", false))).toBe("order");
    const { rows } = await db.query<{ envelope_by: string; received_by: string }>(
      `select envelope_by, received_by from public.payroll_payment_checks where user_id = '${WORKER}'`,
    );
    expect(rows[0]).toEqual({ envelope_by: ACTOR, received_by: ACTOR });
  });

  it("되돌리기 — 지급 체크가 있으면 has_checks, 상태 그대로", async () => {
    expect(await asRole(db, "service_role", null, () => rollback(db, "paying", "approval_president", PRESIDENT))).toBe("has_checks");
    expect(await asRole(db, "service_role", null, () => rollback(db, "paying", "preparing", null))).toBe("has_checks");
    expect(await statusNow(db)).toBe("paying");
  });

  it("되돌리기 — 체크를 모두 풀면 사장 결재자 본인만 사장 결재를 되돌린다", async () => {
    await asRole(db, "service_role", null, async () => {
      await setCheck(db, WORKER, "received", false);
      await setCheck(db, WORKER, "envelope", false);
    });
    expect(await asRole(db, "service_role", null, () => rollback(db, "paying", "approval_president", ACTOR))).toBe("conflict");
    expect(await asRole(db, "service_role", null, () => rollback(db, "approval_president", "approval_president", PRESIDENT))).toBe("conflict");
    expect(await asRole(db, "service_role", null, () => rollback(db, "paying", "approval_president", PRESIDENT))).toBe("ok");
    expect(await statusNow(db)).toBe("approval_president");
    const { rows } = await db.query<{ president_approved_by: string | null }>(
      "select president_approved_by from public.payroll_month_approvals",
    );
    expect(rows[0].president_approved_by).toBeNull();
  });

  it("되돌리기 — 준비 중으로는 스냅샷 · 결재를 모두 비운다, 상태가 다르면 conflict", async () => {
    expect(await asRole(db, "service_role", null, () => rollback(db, "paying", "preparing", null))).toBe("conflict");
    await setStatus(db, "paying", PRESIDENT);
    expect(await asRole(db, "service_role", null, () => rollback(db, "paying", "preparing", null))).toBe("ok");
    const { rows } = await db.query<{ status: string; snapshot: unknown; president_approved_by: string | null }>(
      "select status, snapshot, president_approved_by from public.payroll_month_approvals",
    );
    expect(rows[0]).toEqual({ status: "preparing", snapshot: null, president_approved_by: null });
  });

  it("결재 요청 — 판이 같으면 ok(스냅샷 · 요청자 · 지난 지급 체크 지움), 다시 부르면 conflict", async () => {
    expect(await statusNow(db)).toBe("preparing");
    await db.query(
      `insert into public.payroll_payment_checks (organization_id, user_id, target_month, envelope_at) values ($1, $2, $3, now())
       on conflict (organization_id, user_id, target_month) do update set envelope_at = now()`,
      [ORG, WORKER, MONTH],
    );
    const v = await asRole(db, "service_role", null, () => inputsVersion(db));
    expect(await asRole(db, "service_role", null, () => requestApproval(db, v))).toBe("ok");
    const { rows } = await db.query<{ status: string; requested_by: string; president_approver_id: string; snapshot: unknown }>(
      "select status, requested_by, president_approver_id, snapshot from public.payroll_month_approvals",
    );
    expect(rows[0]).toMatchObject({ status: "approval_president", requested_by: ACTOR, president_approver_id: PRESIDENT });
    expect(rows[0].snapshot).toEqual({ v: 1, rows: [] });
    expect((await db.query("select 1 from public.payroll_payment_checks")).rows).toHaveLength(0);
    expect(await asRole(db, "service_role", null, () => requestApproval(db, v))).toBe("conflict");
  });

  it("트리거 — 옛 앱이 확인 대기로 써도 바꾼 사람 칸이 채워진다(updated_by, 없으면 본인)", async () => {
    await db.query("update public.member_bank_accounts set pending = false, pending_changed_by = null where user_id = $1", [WORKER]);
    await db.query("update public.member_bank_accounts set pending = true, updated_by = $2 where user_id = $1", [WORKER, ACTOR]);
    const a = await db.query<{ p: string | null }>("select pending_changed_by as p from public.member_bank_accounts where user_id = $1", [WORKER]);
    expect(a.rows[0].p).toBe(ACTOR);
    await db.query("update public.member_bank_accounts set pending = false, pending_changed_by = null, updated_by = null where user_id = $1", [WORKER]);
    await db.query("update public.member_bank_accounts set pending = true where user_id = $1", [WORKER]);
    const b = await db.query<{ p: string | null }>("select pending_changed_by as p from public.member_bank_accounts where user_id = $1", [WORKER]);
    expect(b.rows[0].p).toBe(WORKER);
    // 확인된 줄은 비운 채 그대로.
    await db.query("update public.member_bank_accounts set pending = false, pending_changed_by = null where user_id = $1", [WORKER]);
    const c = await db.query<{ p: string | null }>("select pending_changed_by as p from public.member_bank_accounts where user_id = $1", [WORKER]);
    expect(c.rows[0].p).toBeNull();
    const { rows } = await db.query<{ ok: boolean }>(
      "select has_function_privilege('authenticated', 'public.member_bank_accounts_fill_pending_changed_by()', 'execute') or has_function_privilege('anon', 'public.member_bank_accounts_fill_pending_changed_by()', 'execute') as ok",
    );
    expect(rows[0].ok).toBe(false);
  });

  it("판 — 손 입력 줄을 지우거나 사람별 설정 · 시급 이력이 바뀌어도 달라진다", async () => {
    const v = () => asRole(db, "service_role", null, () => inputsVersion(db));
    const v0 = await v();
    await db.query("delete from public.payroll_month_inputs where user_id = $1", [WORKER2]);
    const v1 = await v();
    expect(v1).not.toBe(v0);
    await db.query("insert into public.payroll_member_settings (organization_id, user_id) values ($1, $2)", [ORG, WORKER]);
    const v2 = await v();
    expect(v2).not.toBe(v1);
    await db.query("delete from public.payroll_member_settings where user_id = $1", [WORKER]);
    expect(await v()).toBe(v1);
    await db.query("update public.hourly_rate_history set hourly_rate = 1200 where user_id = $1", [WORKER]);
    const v3 = await v();
    expect(v3).not.toBe(v1);
    await db.query("insert into public.hourly_rate_history (organization_id, user_id, effective_from) values ($1, $2, '2026-10-01')", [ORG, WORKER2]);
    const v3b = await v();
    expect(v3b).not.toBe(v3);
    await db.query("delete from public.hourly_rate_history where user_id = $1", [WORKER2]);
    expect(await v()).toBe(v3);
    // 다른 회사의 설정은 지문에 안 들어간다.
    const v4 = await v();
    await db.query("insert into public.organizations values ('00000000-0000-4000-8000-0000000000aa') on conflict do nothing");
    await db.query("insert into public.payroll_member_settings (organization_id, user_id) values ('00000000-0000-4000-8000-0000000000aa', $1)", [WORKER]);
    expect(await v()).toBe(v4);
  });

  it("결재 요청 — 판을 읽은 뒤 손 입력(지난달 값 가져오기 포함)이 바뀌면 stale, 상태 · 스냅샷 그대로", async () => {
    await setStatus(db, "preparing");
    const before = await asRole(db, "service_role", null, () => inputsVersion(db));
    // 계산하는 사이 다른 담당자가 손 입력을 고침 — 같은 쓰기 함수(가져오기 · 되돌리기도 이 함수).
    await asRole(db, "service_role", null, () => writeInputs(db, [{ user_id: WORKER2, patch: { special: 301 } }]));
    expect(await asRole(db, "service_role", null, () => requestApproval(db, before))).toBe("stale");
    const { rows } = await db.query<{ status: string; snapshot: unknown }>("select status, snapshot from public.payroll_month_approvals");
    expect(rows[0]).toEqual({ status: "preparing", snapshot: null });
    // 새 줄이 생겨도 판이 바뀐다.
    const mid = await asRole(db, "service_role", null, () => inputsVersion(db));
    await db.query("insert into public.profiles values ('00000000-0000-4000-8000-000000000005')");
    await asRole(db, "service_role", null, () => writeInputs(db, [{ user_id: "00000000-0000-4000-8000-000000000005", patch: { overtime: 1 } }]));
    expect(await asRole(db, "service_role", null, () => requestApproval(db, mid))).toBe("stale");
    // 다시 읽고 요청하면 통과.
    const after = await asRole(db, "service_role", null, () => inputsVersion(db));
    expect(await asRole(db, "service_role", null, () => requestApproval(db, after, "approval_senmu", PRESIDENT))).toBe("ok");
    expect(await statusNow(db)).toBe("approval_senmu");
  });

  it("결재 요청 — 단계 · 전무 결재자가 안 맞으면 invalid(22023)", async () => {
    await setStatus(db, "preparing");
    const v = await asRole(db, "service_role", null, () => inputsVersion(db));
    const err = await asRole(db, "service_role", null, () => errorOf(() => requestApproval(db, v, "approval_senmu", null)));
    expect(err?.code).toBe("22023");
    const err2 = await asRole(db, "service_role", null, () => errorOf(() => requestApproval(db, v, "paying", null)));
    expect(err2?.code).toBe("22023");
    expect(await statusNow(db)).toBe("preparing");
  });

  it("계좌 저장 — 계좌 · 기록 한 줄을 함께 쓴다, 기록이 실패하면 계좌도 안 바뀐다", async () => {
    const saved = await asRole(db, "service_role", null, () =>
      bankSave(db, WORKER2, ACTOR, ACCOUNT, true, { kind: "updated", by_self: false, prev_bank_name: "", prev_last4: "0000", new_bank_name: "みずほ", new_last4: "4567" }),
    );
    expect(saved.rows[0]).toMatchObject({ bank_name: "みずほ", account_number: "1234567", pending: true, pending_changed_by: ACTOR, updated_by: ACTOR });
    expect(await bankHistory(db, WORKER2)).toEqual([{ kind: "updated", changed_by: ACTOR, new_last4: "4567" }]);

    // 기록 칸이 표 조건에 걸리면(new_last4) 거래 전체가 되돌려진다.
    const err = await asRole(db, "service_role", null, () =>
      errorOf(() => bankSave(db, WORKER2, ACTOR, { ...ACCOUNT, account_number: "7654321" }, true, { kind: "updated", new_last4: "bad" })),
    );
    expect(err).not.toBeNull();
    const { rows } = await db.query<{ account_number: string }>(`select account_number from public.member_bank_accounts where user_id = '${WORKER2}'`);
    expect(rows[0].account_number).toBe("1234567");
    expect(await bankHistory(db, WORKER2)).toHaveLength(1);

    // 확인 대기가 아니면 바꾼 사람 칸은 비운다.
    const plain = await asRole(db, "service_role", null, () =>
      bankSave(db, WORKER, WORKER, ACCOUNT, false, { kind: "updated", by_self: true, new_bank_name: "みずほ", new_last4: "4567" }),
    );
    expect(plain.rows[0]).toMatchObject({ pending: false, pending_changed_by: null });
  });

  it("계좌 확인 — 연 화면의 값 · 바꾼 사람이 다르면 빈 결과(아무것도 안 바뀜), 같으면 확인 + 기록", async () => {
    const expectRow = { ...ACCOUNT, pending_changed_by: ACTOR };
    const stale = await asRole(db, "service_role", null, () => bankConfirm(db, WORKER2, PRESIDENT, { ...expectRow, account_number: "7654321" }));
    expect(stale.rows).toHaveLength(0);
    const otherChanger = await asRole(db, "service_role", null, () => bankConfirm(db, WORKER2, PRESIDENT, { ...expectRow, pending_changed_by: WORKER2 }));
    expect(otherChanger.rows).toHaveLength(0);
    expect(await bankHistory(db, WORKER2)).toHaveLength(1);

    const ok = await asRole(db, "service_role", null, () => bankConfirm(db, WORKER2, PRESIDENT, expectRow));
    expect(ok.rows[0]).toMatchObject({ pending: false, pending_changed_by: null, confirmed_account_number: "1234567", confirmed_by: PRESIDENT });
    expect((await bankHistory(db, WORKER2)).at(-1)).toEqual({ kind: "confirmed", changed_by: PRESIDENT, new_last4: "4567" });
    // 이미 확인됨 — 다시 불러도 빈 결과.
    const again = await asRole(db, "service_role", null, () => bankConfirm(db, WORKER2, PRESIDENT, expectRow));
    expect(again.rows).toHaveLength(0);
  });

  it("authenticated · anon 은 급여 함수를 부를 수 없다(42501)", async () => {
    for (const role of ["authenticated", "anon"] as const) {
      const uid = role === "anon" ? null : ACTOR;
      expect((await asRole(db, role, uid, () => errorOf(() => writeInputs(db, []))))?.code).toBe("42501");
      expect((await asRole(db, role, uid, () => errorOf(() => setCheck(db, WORKER, "envelope", true))))?.code).toBe("42501");
      expect((await asRole(db, role, uid, () => errorOf(() => rollback(db, "paying", "preparing", null))))?.code).toBe("42501");
      expect((await asRole(db, role, uid, () => errorOf(() => inputsVersion(db))))?.code).toBe("42501");
      expect((await asRole(db, role, uid, () => errorOf(() => requestApproval(db, "x"))))?.code).toBe("42501");
      expect((await asRole(db, role, uid, () => errorOf(() => bankSave(db, WORKER, ACTOR, ACCOUNT, true, { kind: "updated" }))))?.code).toBe("42501");
      expect((await asRole(db, role, uid, () => errorOf(() => bankConfirm(db, WORKER, ACTOR, ACCOUNT))))?.code).toBe("42501");
    }
  });

  it("급여 표 8개 — anon · authenticated 는 읽기 · 쓰기 · truncate 모두 권한 없음(42501)", async () => {
    for (const t of PAYROLL_TABLES) {
      for (const role of ["authenticated", "anon"] as const) {
        const uid = role === "anon" ? null : WORKER;
        const sel = await asRole(db, role, uid, () => errorOf(() => db.query(`select 1 from public.${t}`)));
        expect({ t, role, code: sel?.code }).toEqual({ t, role, code: "42501" });
        const tr = await asRole(db, role, uid, () => errorOf(() => db.query(`truncate public.${t} cascade`)));
        expect({ t, role, code: tr?.code }).toEqual({ t, role, code: "42501" });
      }
    }
  });

  it("예전 근태 표 11개 — authenticated 는 읽기만(RLS 통과분), 쓰기 · truncate 는 42501 · anon 은 모두 42501", async () => {
    for (const t of LEGACY_TABLES) {
      const rows = await asRole(db, "authenticated", WORKER, async () => (await db.query(`select 1 from public.${t}`)).rows.length);
      expect({ t, rows }).toEqual({ t, rows: 1 });
      for (const sql of [
        `insert into public.${t} (organization_id) values ('${ORG}')`,
        `update public.${t} set user_id = null`,
        `delete from public.${t}`,
        `truncate public.${t}`,
      ]) {
        const err = await asRole(db, "authenticated", WORKER, () => errorOf(() => db.query(sql)));
        expect({ sql, code: err?.code }).toEqual({ sql, code: "42501" });
      }
      const anon = await asRole(db, "anon", null, () => errorOf(() => db.query(`select 1 from public.${t}`)));
      expect({ t, code: anon?.code }).toEqual({ t, code: "42501" });
    }
  });

  it("service_role — 표를 그대로 읽고 쓴다(서버 액션 경로)", async () => {
    const err = await asRole(db, "service_role", null, () =>
      errorOf(async () => {
        await db.query(`update public.member_bank_accounts set pending_changed_by = '${ACTOR}'`);
        await db.query(`insert into public.attendance_sessions (organization_id, user_id) values ('${ORG}', '${WORKER2}')`);
        await db.query("select 1 from public.payroll_month_inputs");
      }),
    );
    expect(err).toBeNull();
  });
});
