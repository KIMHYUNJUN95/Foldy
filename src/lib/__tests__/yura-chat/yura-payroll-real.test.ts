/**
 * 유라 급여 보기(Y5-8) — 화면 본체를 대역하지 않고 가짜 DB 위에서 도구를 돌려 화면 값과 비교한다. 문서 51c 「Y5-8 에서 정한 세부」.
 * 도구 쪽 규칙(입력 · 근거 · 묶음 고르기)은 `yura-payroll.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db, fakeClient, type FakeCall, resetDb } from "./yura-fake-db";

const now = vi.hoisted(() => ({ capabilityCalls: 0, dbLacks: [] as string[], losesAfter: Infinity, session: null as unknown, wrongFromYm: false }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient(false) }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => now.session, hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id.length > 0 }));
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/announcements/actions", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingNames: async () => new Map() }));
vi.mock("@/lib/capabilities-server", async (original) => {
  const real = await original<typeof import("@/lib/capabilities-server")>();
  return { ...real, memberCapabilities: async (...args: Parameters<typeof real.memberCapabilities>) => (now.capabilityCalls += 1) > now.losesAfter ? [] : (await real.memberCapabilities(...args)).filter((key) => !now.dbLacks.includes(key)) };
});
vi.mock("@/actions/payroll-carry-over", async (original) => {
  const real = await original<typeof import("@/actions/payroll-carry-over")>();
  return { ...real, previewPayrollCarryOver: async (...args: Parameters<typeof real.previewPayrollCarryOver>) => {
    const found = await real.previewPayrollCarryOver(...args);
    return now.wrongFromYm && found.ok ? { ...found, fromYm: "2026-09" } : found;
  } };
});
vi.mock("@/lib/activity-log", () => ({ logActivity: () => void db.writes.push("activity"), logActivityAfterResponse: () => void db.writes.push("activity") }));

import { previewPayrollCarryOver } from "@/actions/payroll-carry-over";
import { getAdminAttendancePayroll, listAttendanceAllowances } from "@/lib/admin-attendance";
import { payrollLoaders } from "@/lib/ai-yura/chat/payroll-loaders";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { getMonthlyPayView } from "@/lib/attendance-pay";
import { computeCapabilities } from "@/lib/capabilities-server";
import { getPayrollPrep } from "@/lib/payroll-prep-server";

const TOOLS = YURA_BUNDLES.filter((bundle) => ["my_pay", "payroll", "pay_allowances"].includes(bundle.key)).flatMap((bundle) => bundle.tools);
const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BOSS, MGR, STAFF, P1, P2, P3, P4, STRANGER] = [1, 2, 3, 4, 5, 6, 7, 8].map(ID) as [string, string, string, string, string, string, string, string];
const HOURLY = [P1, P2, P3, P4];
const NAME: Record<string, string> = { [BOSS]: "대표", [MGR]: "매니저", [STAFF]: "스태프", [P1]: "민수", [P2]: "안나", [P3]: "하나", [P4]: "두리", [STRANGER]: "남의직원" };
/** 눈에 띄는 표식 값 — 계좌 · 시급이 결과에 보이면 바로 드러난다. */
const RATE: Record<string, number> = { [P1]: 1231, [P2]: 1373, [P3]: 1499, [P4]: 1627, [BOSS]: 1741, [STRANGER]: 9973 };
const ACCOUNT = "7654321";
const YM = "2026-11";

type Tier = "admin" | "manager" | "staff";
const sessionOf = (tier: Tier = "admin", over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: { admin: BOSS, manager: MGR, staff: STAFF }[tier], preferredLanguage: "ko" }, ...over });
const as = (id: string, tier: Tier = "staff") => sessionOf(tier, { user: { id, preferredLanguage: "ko" } });
type Out = { ok: boolean; error?: string; data: Record<string, unknown>; evidence: unknown[] };
const run = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf(), surface = "admin") => {
  now.session = session;
  return (await runYuraTool(name, input, { context: null, session, surface, today: "2026-12-25" } as never, payrollLoaders as never, TOOLS)) as unknown as Out;
};
const ok = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf(), surface = "admin") => {
  const result = await run(name, input, session, surface);
  expect(result.ok, `${name} ${JSON.stringify(result)}`).toBe(true);
  return result.data;
};

const shift = (user_id: string, day: string, organization_id = ORG, over: Record<string, unknown> = {}) => ({ clock_in_at: `${day}T00:00:00Z`, clock_out_at: `${day}T08:00:00Z`, id: `s-${user_id}-${day}`, operating_date: day, organization_id, review_state: "normal", status: "completed", user_id, ...over });
const rate = (user_id: string, organization_id = ORG) => ({ effective_from: "2026-01-01", effective_to: null, hourly_rate: RATE[user_id], id: `r-${user_id}`, organization_id, user_id });
const employment = (user_id: string, employment_type: string, organization_id = ORG) => ({ effective_from: "2026-01-01", effective_to: null, employment_type, id: `e-${user_id}`, organization_id, user_id });
const setting = (user_id: string, over: Record<string, unknown> = {}) => ({ dependents: 0, employment_insurance: false, employment_insurance_since: null, id: `ps-${user_id}`, organization_id: ORG, payment_method: "cash", user_id, withholding_class: "kou", ...over });
const bank = (user_id: string) => ({ account_number: ACCOUNT, account_type: "ordinary", bank_name: "BANK-NAME", branch_name: "BRANCH-NAME", holder_kana: "HOLDER-KANA", id: `b-${user_id}`, organization_id: ORG, pending: false, updated_at: "2026-11-01T00:00:00Z", user_id });
const allowance = (n: number, over: Record<string, unknown> = {}) => ({ allowance_type: "daily_fixed", amount_yen: 3137, category: "regular", created_at: "2026-11-01T00:00:00Z", id: `a-${n}`, memo: "ALLOWANCE-MEMO", organization_id: ORG, status: "active", target_date: `${YM}-05`, target_user_id: null, ...over });
const input = (user_id: string, ym: string, over: Record<string, unknown> = {}) => ({ employment_insurance_override: null, id: `i-${user_id}-${ym}`, memo: null, organization_id: ORG, overtime: 0, payment_method_override: null, prev_adjustment: 0, prev_adjustment_kind: "taxable", prev_adjustment_month: null, special: 0, target_month: `${ym}-01`, user_id, weekend: 0, withholding_override: null, withholding_override_reason: null, year_end_adjustment: 0, ...over });
const event = (action: string, at: string, over: Record<string, unknown> = {}) => ({ action, actor_user_id: BOSS, created_at: at, id: `ev-${at}`, organization_id: ORG, reason: null, slot: null, target_month: `${YM}-01`, ...over });
const snapshotRow = (user_id: string, ym = YM) => ({ finalized_at: "2026-12-01T00:00:00Z", gross_amount: 9000, id: `fs-${user_id}-${ym}`, organization_id: ORG, status: "finalized", target_month: `${ym}-01`, total_paid_minutes: 477, user_id });

// 이 파일의 자료 번호는 짧은 글자다.
db.strictUuids = false;
function seed() {
  resetDb();
  const days = ["2026-08-05", "2026-10-05", `${YM}-05`];
  db.tables = {
    attendance_breaks: [], attendance_correction_requests: [], attendance_month_snapshots: [], attendance_session_audits: [], audit_logs: [], cleaning_assignments: [],
    attendance_pay_allowances: [],
    attendance_sessions: [...HOURLY.flatMap((id) => days.map((day) => shift(id, day))), shift(BOSS, `${YM}-05`), shift(STRANGER, `${YM}-05`, OTHER)],
    employment_type_history: [...HOURLY.map((id) => employment(id, "hourly")), ...[BOSS, MGR, STAFF].map((id) => employment(id, "salaried")), employment(STRANGER, "hourly", OTHER)],
    hourly_rate_history: [...HOURLY.map((id) => rate(id)), rate(STRANGER, OTHER)],
    invite_codes: [{ code: "SUMMER-2026-TEAM", id: "inv-1", organization_id: ORG }],
    member_bank_accounts: [bank(P2)],
    memberships: Object.keys(NAME).map((user_id) => ({ id: `m-${user_id}`, organization_id: user_id === STRANGER ? OTHER : ORG, status: "active", team_id: null, tier: user_id === BOSS ? "admin" : user_id === MGR ? "manager" : "staff", user_id })),
    org_payroll_settings: [{ company_name: "COMPANY-NAME", employment_insurance_rates: { 2026: 5 }, organization_id: ORG, pay_day: 15, president_approver_id: BOSS, senmu_approver_id: MGR }],
    organizations: [ORG, OTHER].map((id) => ({ country_code: "US", currency_code: "USD", default_locale: "ko", id, timezone: "America/Los_Angeles" })),
    payroll_member_settings: [setting(P1), setting(P2, { payment_method: "transfer" }), setting(P3, { withholding_class: "otsu" }), setting(P4)],
    payroll_month_approval_events: [], payroll_month_approvals: [], payroll_payment_checks: [],
    payroll_month_inputs: [input(P1, "2026-10", { memo: "INPUT-MEMO", special: 4321 }), input(P2, "2026-10", { special: 100 })],
    platform_admins: [],
    profiles: Object.entries(NAME).map(([id, name]) => ({ hire_date: "2025-01-01", id, name, name_katakana: "カタカナ" })),
    teams: [],
    transport_reimbursement_reports: [],
  };
}
const table = (name: string) => db.tables[name] as Record<string, unknown>[];
/** 이 사람들만 시급제로 남긴다. */
const onlyHourly = (ids: readonly string[]) => {
  for (const name of ["attendance_sessions", "hourly_rate_history", "employment_type_history"]) db.tables[name] = table(name).filter((row) => !HOURLY.includes(row.user_id as string) || ids.includes(row.user_id as string));
  db.tables.payroll_month_inputs = [];
};
/** 묻는 사람(대표)도 시급제로. */
const bossHourly = () => {
  db.tables.employment_type_history = [...table("employment_type_history").filter((row) => row.user_id !== BOSS), employment(BOSS, "hourly")];
  table("hourly_rate_history").push(rate(BOSS));
  table("payroll_member_settings").push(setting(BOSS));
};
/** 지금 계산한 값을 굳혀 결재 요청 이후로 만든다. */
const lock = async (status = "paying", over: Record<string, unknown> = {}) => {
  const prep = await getPayrollPrep(sessionOf() as never, YM);
  db.tables.payroll_month_approvals = [{ id: "ap-1", organization_id: ORG, paid_at: null, president_approved_at: null, president_approved_by: null, president_approver_id: BOSS, requested_at: "2026-12-02T01:00:00Z", requested_by: MGR, senmu_approved_at: null, senmu_approved_by: null, senmu_approver_id: MGR, sent_at: null, sent_by: null, snapshot: { companyName: prep.companyName, payday: prep.payday, rows: prep.rows, takenAt: "2026-12-02T01:00:00Z", totals: prep.totals, v: 1 }, status, target_month: `${YM}-01`, ...over }];
  return prep;
};

beforeEach(() => {
  Object.assign(now, { capabilityCalls: 0, dbLacks: [], losesAfter: Infinity, wrongFromYm: false });
  seed();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T05:00:00Z"));
});
afterEach(() => {
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  expect(db.writes).toEqual([]);
  vi.useRealTimers();
});

describe("본인 급여", () => {
  it("화면 본체와 같은 값 — 예상, 세전, 회사 통화", async () => {
    table("attendance_pay_allowances").push(allowance(1), allowance(2, { target_user_id: P1 }));
    const data = await ok("my_pay", { month: YM }, as(P1), "mobile");
    const view = await getMonthlyPayView(ORG, P1, YM, "ko");
    expect(data).toMatchObject({ allowanceTotal: view.allowanceTotal, currencyCode: "USD", grossTotal: view.expectedGross, paidMinutes: view.totalPaidMinutes, rates: [{ hourlyRate: RATE[P1], paidMinutes: 480 }], state: "expected" });
    expect(view.expectedGross).toBeGreaterThan(6000);
    expect(JSON.stringify(data)).not.toMatch(/ALLOWANCE-MEMO|1373|1499/);
  });
  it("마감된 달은 굳힌 금액", async () => {
    db.tables.attendance_month_snapshots = [snapshotRow(P1)];
    expect(await ok("my_pay", { month: YM }, as(P1), "mobile")).toMatchObject({ grossTotal: 9000, paidMinutes: 477, state: "finalized" });
  });
  it("월급제 · 기록 없음", async () => {
    expect((await ok("my_pay", { month: YM }, sessionOf())).state).toBe("salaried");
    expect((await ok("my_pay", { month: "2026-12" }, as(P1))).state).toBe("no_records");
  });
  it("빠진 기록 · 시급 없는 근무 · 월급제와 섞인 달", async () => {
    table("attendance_sessions").push(shift(P1, `${YM}-10`, ORG, { review_state: "review_required" }), shift(P1, `${YM}-20`));
    db.tables.employment_type_history = [...table("employment_type_history").filter((row) => row.user_id !== P1), { ...employment(P1, "hourly"), effective_to: `${YM}-15` }, { ...employment(P1, "salaried"), effective_from: `${YM}-16`, id: "e-later" }];
    expect(await ok("my_pay", { month: YM }, as(P1))).toMatchObject({ excludedRecords: 1, hasSalariedDays: true });
    db.tables.hourly_rate_history = [];
    expect(await ok("my_pay", { month: YM }, as(P1))).toMatchObject({ grossTotal: 0, recordsWithoutRate: 1 });
  });
  it("월급제로 바뀐 달 — 출근 기록이 없어도 본인 고용 형태 이력으로 안다", async () => {
    const change = (user_id: string, organization_id = ORG) => ({ ...employment(user_id, "salaried", organization_id), effective_from: `${YM}-16`, id: `later-${user_id}-${organization_id}` });
    // 남의 이력 · 다른 회사의 내 이력은 보지 않는다.
    table("employment_type_history").push(change(P2), change(P1, OTHER));
    expect(await ok("my_pay", { month: YM }, as(P1))).not.toHaveProperty("hasSalariedDays");
    table("employment_type_history").find((row) => row.user_id === P1 && row.organization_id === ORG)!.effective_to = `${YM}-15`;
    table("employment_type_history").push(change(P1));
    expect(await ok("my_pay", { month: YM }, as(P1))).toMatchObject({ hasSalariedDays: true });
    expect(await ok("my_pay", { month: "2026-10" }, as(P1))).not.toHaveProperty("hasSalariedDays");
  });
  it("아직 오지 않은 날에 월급제로 바뀌는 것은 말하지 않는다", async () => {
    table("employment_type_history").find((row) => row.user_id === P1)!.effective_to = "2026-12-27";
    table("employment_type_history").push({ ...employment(P1, "salaried"), effective_from: "2026-12-28", id: "later" });
    table("attendance_sessions").push(shift(P1, "2026-12-03"));
    expect(await ok("my_pay", { month: "2026-12" }, as(P1))).not.toHaveProperty("hasSalariedDays");
  });
  it("다른 회사의 수당이 많아도 내 급여는 답한다", async () => {
    db.maxRows = 3;
    db.tables.attendance_pay_allowances = [1, 2, 3, 4].map((n) => allowance(n, { organization_id: OTHER }));
    expect(await ok("my_pay", { month: YM }, as(P1))).toHaveProperty("grossTotal");
  });
  it("읽기 하나라도 실패하면 숫자 없이 실패", async () => {
    for (const name of ["attendance_sessions", "hourly_rate_history", "employment_type_history", "attendance_pay_allowances", "attendance_month_snapshots", "attendance_breaks", "attendance_correction_requests", "organizations"]) {
      db.fail = (call) => call.table === name;
      expect((await run("my_pay", { month: YM }, as(P1))).error, name).toBe("failed");
    }
  });
  it("그달 수당이 한 번에 읽는 줄 수를 넘으면 실패 — 틀린 금액을 말하지 않는다", async () => {
    db.maxRows = 3;
    db.tables.attendance_pay_allowances = [1, 2, 3, 4].map((n) => allowance(n));
    expect((await run("my_pay", { month: YM }, as(P1))).error).toBe("failed");
  });
});

describe("급여 준비 · 결재", () => {
  it("화면 본체와 같은 값 — 사람 수 · 지급일 · 실수령 합계", async () => {
    const screen = await getPayrollPrep(sessionOf() as never, YM);
    const data = await ok("payroll_status");
    expect(screen.totals.uncalculated).toBe(0);
    expect(data).toMatchObject({ attendanceClosed: 0, month: YM, needsCheck: screen.totals.needsCheck, payday: { date: screen.payday.date }, people: 4, status: "preparing", totalsWithheld: "not_locked_yet", uncalculated: 0 });
    expect(data).not.toHaveProperty("total");
    await lock();
    expect((await ok("payroll_status")).total).toEqual({ amount: screen.totals.net, currencyCode: "USD", kind: "take_home" });
    expect((data.toCheck as { name: string }[]).map((item) => item.name)).toEqual(screen.rows.map((row) => row.name));
  });
  it("모바일도 같은 값, 관리자 웹 접근은 보지 않는다", async () => {
    now.dbLacks = ["admin_web.access"];
    expect((await ok("payroll_status", {}, sessionOf("admin", { capabilities: ["payroll.approve"] }), "mobile")).people).toBe(4);
    expect((await run("payroll_status")).error).toBe("no_permission");
  });
  it("DB 에 권한이 없으면 막힌다 — 결재만 있으면 준비 상태만", async () => {
    now.dbLacks = ["payroll.view", "payroll.manage"];
    expect((await ok("payroll_status")).people).toBe(4);
    expect((await run("payroll_status", { month: "2026-08" })).error).toBe("no_permission");
    expect((await run("payroll_carry_over_preview")).error).toBe("no_permission");
    expect((await run("pay_allowance_summary", { month: YM })).error).toBe("no_permission");
    now.dbLacks = ["payroll.view", "payroll.approve"];
    expect((await run("payroll_status")).error).toBe("no_permission");
    now.dbLacks = ["payroll.manage"];
    expect((await run("payroll_carry_over_preview")).error).toBe("no_permission");
  });
  it("세션에 없는 권한은 DB 에 있어도 쓰지 않는다", async () => {
    const bare = sessionOf("admin", { capabilities: ["admin_web.access"] }) as never;
    now.session = bare;
    for (const loaded of [payrollLoaders.payrollStatus(bare, YM, "admin"), payrollLoaders.payrollCarryOver(bare, YM, "admin"), payrollLoaders.payAllowances(bare, YM)]) expect(await loaded).toEqual({ error: "no_permission", ok: false });
  });
  it("읽는 사이에 권한을 잃으면 실패 — 본체의 빈 결과를 0명이라고 하지 않는다", async () => {
    for (const month of [YM, "2026-08"]) {
      Object.assign(now, { capabilityCalls: 0, losesAfter: 1 });
      expect((await run("payroll_status", { month })).error, month).toBe("failed");
    }
  });
  it.each([[0, undefined], [1, "too_few_people"], [2, "too_few_people"], [3, null], [4, null]])("굳힌 달의 대상 %i명 — 묻는 사람이 대상이 아닐 때", async (count, withheld) => {
    onlyHourly(HOURLY.slice(0, count));
    const before = await ok("payroll_status");
    expect([before.people, before.total, before.totalsWithheld]).toEqual([count, undefined, count === 0 ? undefined : "not_locked_yet"]);
    await lock();
    const data = await ok("payroll_status");
    expect([Boolean(data.total), data.totalsWithheld]).toEqual([withheld === null, withheld ?? undefined]);
  });
  it.each([[2, false], [3, true]])("묻는 사람도 대상이면 다른 사람 %i명으로 센다", async (others, shown) => {
    onlyHourly(HOURLY.slice(0, others));
    bossHourly();
    await lock();
    const data = await ok("payroll_status");
    expect([data.people, Boolean(data.total), data.totalsWithheld]).toEqual([others + 1, shown, shown ? undefined : "too_few_people"]);
  });
  it("계산 못 한 사람이 있으면 굳힌 달도 합계가 없다", async () => {
    table("payroll_member_settings").find((row) => row.user_id === P1)!.withholding_class = null;
    await lock();
    expect(await ok("payroll_status")).toMatchObject({ people: 4, totalsWithheld: "uncalculated_people", uncalculated: 1 });
  });
  it("금액이 0 인 사람은 세지 않고, 누가 0 인지 드러나지 않는 까닭을 준다", async () => {
    db.tables.attendance_sessions = table("attendance_sessions").filter((row) => ![P1, P2].includes(row.user_id as string));
    table("payroll_month_inputs").push(input(P1, YM), input(P2, YM));
    await lock();
    const data = await ok("payroll_status");
    expect([data.people, data.total, data.totalsWithheld]).toEqual([4, undefined, "no_or_few_amounts"]);
  });
  it("묻는 사람의 금액은 「금액이 있는 다른 사람」에 넣지 않는다", async () => {
    onlyHourly(HOURLY.slice(0, 3));
    bossHourly();
    db.tables.attendance_sessions = table("attendance_sessions").filter((row) => row.user_id !== P1);
    table("payroll_month_inputs").push(input(P1, YM));
    await lock();
    const data = await ok("payroll_status");
    expect([data.people, data.total, data.totalsWithheld]).toEqual([4, undefined, "no_or_few_amounts"]);
  });
  it("승인자가 없는 회사에서 읽는 사이에 권한을 잃어도 0명이라고 하지 않는다", async () => {
    table("org_payroll_settings")[0]!.president_approver_id = null;
    table("org_payroll_settings")[0]!.senmu_approver_id = null;
    Object.assign(now, { capabilityCalls: 0, losesAfter: 1 });
    expect((await run("payroll_status")).error).toBe("failed");
  });
  it("최종 승인자가 없는 회사 — 결재를 요청할 수 없다", async () => {
    table("org_payroll_settings")[0]!.president_approver_id = null;
    const approval = (await ok("payroll_status")).approval as Record<string, unknown>;
    expect(approval.finalApproverNotSet).toBe(true);
    expect(approval).not.toHaveProperty("finalApproval");
  });
  it("결재 중에 최종 승인자 칸이 비었다 — 끝낼 수 없다고 알린다", async () => {
    for (const status of ["approval_senmu", "approval_president"]) {
      await lock(status, { president_approver_id: null });
      expect((await ok("payroll_status")).approval, status).toMatchObject({ finalApproverNotSet: true });
      db.tables.payroll_month_approvals = [];
    }
    for (const [status, over] of [["approval_president", {}], ["paying", { president_approver_id: null }]] as const) {
      await lock(status, over);
      expect((await ok("payroll_status")).approval, status).not.toHaveProperty("finalApproverNotSet");
      db.tables.payroll_month_approvals = [];
    }
  });
  it("회사 급여 설정을 본체가 못 읽어 기본 지급일로 답하면 실패 — 승인자가 없는 회사", async () => {
    Object.assign(table("org_payroll_settings")[0]!, { pay_day: 20, president_approver_id: null, senmu_approver_id: null });
    expect((await ok("payroll_status")).payday).toMatchObject({ date: "2026-12-18" });
    db.fail = (call) => call.table === "org_payroll_settings" && !String(call.ops[0]![1]).startsWith("pay_day, president_approver_id");
    expect((await run("payroll_status")).error).toBe("failed");
  });
  it("바뀐 계좌의 확인 대기 수 — 결재만 가진 사람에게는 없다", async () => {
    table("member_bank_accounts")[0]!.pending = true;
    for (const locked of [false, true]) {
      if (locked) await lock();
      now.dbLacks = [];
      expect((await ok("payroll_status")).bankChangesToConfirm).toBe(1);
      now.dbLacks = ["payroll.view"];
      expect(await ok("payroll_status")).not.toHaveProperty("bankChangesToConfirm");
    }
  });
  it("요청한 사람이 최종 승인자면 막혔다고 알린다 · 앞당긴 지급일 · 결재한 사람", async () => {
    table("org_payroll_settings")[0]!.pay_day = 13;
    Object.assign(table("memberships").find((row) => row.user_id === STAFF)!, { tier: "manager" });
    expect((await ok("payroll_status")).payday).toEqual({ date: "2026-12-11", movedFrom: "2026-12-13" });
    await lock("approval_president", { president_approver_id: BOSS, requested_by: BOSS, senmu_approved_at: "2026-12-03T01:00:00Z", senmu_approved_by: STAFF });
    expect((await ok("payroll_status")).approval).toMatchObject({ firstApproval: { approvedBy: "스태프", approver: "매니저" }, waitingFor: "대표" });
    // 어드민 단계 예외가 없는 세션 — 본인이 요청한 것은 찍지 못한다.
    expect((await ok("payroll_status", {}, as(BOSS, "admin"))).approval).toMatchObject({ askerBlockedAsRequester: true });
    await lock("paying", { president_approved_at: "2026-12-04T01:00:00Z", president_approved_by: STAFF });
    expect((await ok("payroll_status")).approval).toMatchObject({ finalApproval: { approvedAt: "2026-12-04T10:00+09:00", approvedBy: "스태프", approver: "대표" } });
  });
  it("확인할 까닭은 묶음 이름으로 — 지급 방법 · 원천세 구분을 드러내지 않는다", async () => {
    db.tables.attendance_month_snapshots = HOURLY.map((id) => snapshotRow(id));
    db.tables.member_bank_accounts = [];
    Object.assign(table("payroll_member_settings").find((row) => row.user_id === P1)!, { withholding_class: "hei" });
    table("profiles").find((row) => row.id === P3)!.name_katakana = null;
    const data = await ok("payroll_status");
    const reasons = Object.fromEntries((data.toCheck as { name: string; reasons: string[] }[]).map((item) => [item.name, item.reasons]));
    expect(reasons).toEqual({ 민수: ["tax_or_insurance_setting"], 안나: ["payment_info"], 하나: ["name_in_katakana"] });
    expect(data.reasonCounts).toEqual({ name_in_katakana: 1, payment_info: 1, tax_or_insurance_setting: 1 });
    expect(JSON.stringify([data.toCheck, data.reasonCounts])).not.toMatch(/hei|kou|otsu|bank|transfer|cash/);
  });
  it("결재 중 — 요청한 사람 · 차례 · 굳힌 숫자", async () => {
    const prep = await lock("approval_president", { senmu_approved_at: "2026-12-03T01:00:00Z", senmu_approved_by: MGR });
    table("hourly_rate_history").forEach((row) => (row.hourly_rate = 5555));
    const data = await ok("payroll_status");
    expect(data).toMatchObject({ approval: { askersTurn: true, finalApproval: { approver: "대표" }, firstApproval: { approvedAt: "2026-12-03T10:00+09:00", approvedBy: "매니저" }, requestedAt: "2026-12-02T10:00+09:00", requestedBy: "매니저", waitingFor: "대표" }, status: "approval_president", total: { amount: prep.totals.net } });
  });
  it("결재 중인데 굳힌 값이 없으면 실패 — 다시 셈한 숫자를 결재한 숫자라고 하지 않는다", async () => {
    await lock("approval_senmu", { snapshot: null });
    expect((await run("payroll_status")).error).toBe("failed");
  });
  it("지급 확인 · 세무사에게 보냄", async () => {
    await lock("sent_to_accountant", { paid_at: "2026-12-15T01:00:00Z", sent_at: "2026-12-16T01:00:00Z", sent_by: BOSS });
    db.tables.payroll_payment_checks = [{ envelope_at: null, envelope_by: null, id: "c-1", organization_id: ORG, received_at: "2026-12-15T01:00:00Z", received_by: BOSS, target_month: `${YM}-01`, transferred_at: null, transferred_by: null, user_id: P1 }];
    expect(await ok("payroll_status")).toMatchObject({ approval: { accountantSentAt: "2026-12-16T10:00+09:00", accountantSentBy: "대표", paidAt: "2026-12-15T10:00+09:00" }, confirmedPaid: 1, status: "sent_to_accountant" });
  });
  it("돌려보낸 까닭 — 비밀값 · 초대 코드 · 금액을 가리고 날짜는 남긴다", async () => {
    db.tables.payroll_month_approval_events = [event("return", "2026-12-04T01:00:00Z", { reason: "민수 11월 5일 잔업 12,345 → 6789, ３만 아님. 4471# SUMMER-2026-TEAM", slot: "president" }), event("request", "2026-12-02T01:00:00Z")];
    const { approval } = (await ok("payroll_status")) as { approval: { returned: { by: string; material: { reason: string } } } };
    expect(approval.returned.by).toBe("대표");
    expect(approval.returned.material.reason).toContain("11월 5일");
    expect(approval.returned.material.reason).not.toMatch(/12,?345|6789|3|만 아님|4471|SUMMER/);
    table("payroll_month_approval_events").push(event("request", "2026-12-05T01:00:00Z"));
    expect(((await ok("payroll_status")).approval as object)).not.toHaveProperty("returned");
  });
  it.each([
    ["1234-56-78 확인", /[0-9]/], ["98/76 확인", /[0-9]/], ["3만 5천원 더", /[0-9만천]/], ["２億 · 3千 · 4 万", /[0-9億千万]/], ["1/12345", /[0-9]/], ["13월 40일", /[0-9]/], ["12.5일치", /[0-9]/], ["98-5일", /[0-9]/], ["12/5만", /[0-9만]/], ["12/5k", /[0-9k]/],
    ["9848년 1월", /[0-9]/], ["9848/1/2", /[0-9]/], ["3십 · 3十 · 3拾 · 3萬 · 3仟", /[0-9십十拾萬仟]/], ["35k · 35 K", /[0-9kK]/], ["٣٤٥ · ३४५", /\p{Nd}/u], ["2026-11-05-3300", /[0-9]/],
  ])("돌려보낸 까닭의 숫자 — 날짜가 아니면 가린다: %s", async (reason, banned) => {
    db.tables.payroll_month_approval_events = [event("return", "2026-12-04T01:00:00Z", { reason })];
    const { approval } = (await ok("payroll_status")) as { approval: { returned: { material: { reason: string } } } };
    expect(approval.returned.material.reason).not.toMatch(banned);
  });
  it.each(["2026-11-05", "2026年11月5日", "11/5", "12월 31일", "11月分", "5일"])("돌려보낸 까닭의 날짜는 남긴다: %s", async (date) => {
    db.tables.payroll_month_approval_events = [event("return", "2026-12-04T01:00:00Z", { reason: `확인(${date}).` })];
    const { approval } = (await ok("payroll_status")) as { approval: { returned: { material: { reason: string } } } };
    expect(approval.returned.material.reason).toContain(date);
  });
  it("시작 전 달 — 대시보드는 옛 표의 수, 모바일은 시작 달만", async () => {
    // 월급제(대표)의 마감은 세지 않는다 — 화면의 수에는 들어 있다.
    db.tables.attendance_month_snapshots = [snapshotRow(P1, "2026-08"), snapshotRow(BOSS, "2026-08")];
    expect(await ok("payroll_status", { month: "2026-08" })).toMatchObject({ attendanceClosed: 1, hourlyPeople: 4, newPayrollStartsFrom: "2026-10", totalsWithheld: "not_locked_yet" });
    db.tables.attendance_month_snapshots = HOURLY.map((id) => snapshotRow(id, "2026-08"));
    const screen = await getAdminAttendancePayroll(sessionOf() as never, "2026-08", "ko-KR");
    expect(await ok("payroll_status", { month: "2026-08" })).toMatchObject({ attendanceClosed: 4, excludedRecords: 0, total: { amount: screen.kpi.expectedTotal, kind: "before_tax" } });
    const mobile = await ok("payroll_status", { month: "2026-08" }, sessionOf(), "mobile");
    expect(mobile).not.toHaveProperty("total");
    db.tables.hourly_rate_history = table("hourly_rate_history").filter((row) => row.user_id !== P1);
    expect((await ok("payroll_status", { month: "2026-08" })).totalsWithheld).toBe("uncalculated_people");
    onlyHourly([P2, P3]);
    db.tables.attendance_month_snapshots = [P2, P3].map((id) => snapshotRow(id, "2026-08"));
    expect((await ok("payroll_status", { month: "2026-08" })).totalsWithheld).toBe("too_few_people");
    table("attendance_sessions").push(shift(P2, "2026-08-06", ORG, { review_state: "review_required" }));
    expect((await ok("payroll_status", { month: "2026-08" })).excludedRecords).toBe(1);
  });
  /** 표 하나만 한 번에 읽는 줄 수(12)를 넘긴다. */
  const FILL: Record<string, (n: number, ym: string) => Record<string, unknown>> = {
    attendance_correction_requests: (n, ym) => ({ created_at: "2026-11-01T00:00:00Z", id: `cr-${n}`, organization_id: ORG, requested_by_user_id: MGR, session_id: null, status: "requested", target_month: `${ym}-01` }),
    attendance_month_snapshots: (n, ym) => ({ ...snapshotRow(MGR, ym), id: `x-${n}`, status: "reopened" }),
    attendance_pay_allowances: (n, ym) => allowance(100 + n, { amount_yen: 0, target_date: `${ym}-05` }),
    employment_type_history: (n) => ({ ...employment(MGR, "salaried"), effective_from: "2020-01-01", effective_to: "2020-01-02", id: `ex-${n}` }),
    hourly_rate_history: (n) => ({ ...rate(P1), effective_from: "2020-01-01", effective_to: "2020-01-02", id: `rx-${n}` }),
    memberships: (n) => ({ id: `mx-${n}`, organization_id: ORG, status: "inactive", team_id: null, tier: "staff", user_id: ID(900 + n) }),
    payroll_month_inputs: (n, ym) => input(ID(900 + n), ym),
    transport_reimbursement_reports: (n, ym) => ({ id: `t-${n}`, organization_id: ORG, status: "approved", target_month: `${ym}-01`, total_amount_cached: 0, user_id: MGR }),
  };
  it.each(Object.keys(FILL))("한 번에 읽는 줄 수를 넘으면 사람 수 · 합계를 말하지 않는다 — %s", async (name) => {
    db.maxRows = 12;
    for (const month of [YM, "2026-08"]) {
      seed();
      db.maxRows = 12;
      expect(await ok("payroll_status", { month }), month).not.toHaveProperty("readCapped");
      table(name).push(...Array.from({ length: 13 }, (_, n) => FILL[name]!(n, month)));
      const data = await ok("payroll_status", { month });
      expect(data.readCapped, month).toBe(true);
      expect(JSON.stringify(data)).not.toMatch(/"total|"people"|toCheck|hourlyPeople/);
    }
  });
  it("이어받기 — 본체가 다른 달을 읽었으면 실패", async () => {
    now.wrongFromYm = true;
    expect((await run("payroll_carry_over_preview")).error).toBe("failed");
  });
  it("이어받기 — 이번 달이나 지난달 입력이 잘리면 수를 말하지 않는다", async () => {
    for (const month of [YM, "2026-10"]) {
      seed();
      db.maxRows = 12;
      expect(await ok("payroll_carry_over_preview")).toHaveProperty("peopleToFill");
      table("payroll_month_inputs").push(...Array.from({ length: 13 }, (_, n) => FILL.payroll_month_inputs!(n, month)));
      const data = await ok("payroll_carry_over_preview");
      expect([data.readCapped, data.peopleToFill], month).toEqual([true, undefined]);
    }
  });
});

describe("이어받기 미리 보기", () => {
  it("액션과 같은 수 — 값은 없다", async () => {
    const data = await ok("payroll_carry_over_preview");
    const screen = await previewPayrollCarryOver({ ym: YM });
    expect(data).toMatchObject({ fromMonth: "2026-10", peopleToFill: screen.ok ? screen.counts : null, state: "ready" });
    expect(data.peopleToFill).toMatchObject({ memo: 1, special: 2 });
    expect(JSON.stringify(data)).not.toMatch(/4321|INPUT-MEMO/);
  });
  it("결재 중인 달은 잠김, 읽기 실패는 실패", async () => {
    await lock("approval_senmu");
    expect((await ok("payroll_carry_over_preview")).state).toBe("locked");
    db.fail = (call) => call.table === "payroll_month_inputs";
    db.tables.payroll_month_approvals = [];
    expect((await run("payroll_carry_over_preview")).error).toBe("failed");
  });
  it("액션이 보는 회사가 다르면(다른 탭에서 바꿈) 실패", async () => {
    const session = sessionOf();
    now.session = null;
    const result = await payrollLoaders.payrollCarryOver(session as never, YM, "admin").catch(() => "failed");
    expect(result).toBe("failed");
  });
});

describe("추가 수당", () => {
  it("건수 · 종류 · 상태는 화면 목록과 같다", async () => {
    await lock();
    db.tables.attendance_pay_allowances = [allowance(1), allowance(2, { allowance_type: "hourly_extra", category: "special" }), allowance(3, { status: "cancelled" }), allowance(4, { target_date: "2026-10-05" }), allowance(5, { organization_id: OTHER })];
    const data = await ok("pay_allowance_summary", { month: YM });
    const screen = (await listAttendanceAllowances(sessionOf() as never, "ko-KR")).rows.filter((row) => row.targetDate.startsWith(YM));
    expect(data).toMatchObject({ active: screen.filter((row) => row.status === "active").length, byCategory: { regular: 1, special: 1 }, byType: { dailyFixed: 1, hourlyExtra: 1 }, cancelled: 1, forEveryone: 2, forOnePerson: 0 });
    const applied = (await getAdminAttendancePayroll(sessionOf() as never, YM, "ko-KR")).rows.reduce((sum, row) => sum + row.allowanceTotal, 0);
    expect(data.total).toMatchObject({ amount: applied, currencyCode: "USD" });
  });
  it("한 사람에게 준 수당이 한 건이라도 있으면 합계가 없다 — 몇 명이든", async () => {
    await lock();
    for (const count of [1, 4]) {
      db.tables.attendance_pay_allowances = [allowance(1), ...HOURLY.slice(0, count).map((id, n) => allowance(10 + n, { target_user_id: id }))];
      const data = await ok("pay_allowance_summary", { month: YM });
      expect([data.forOnePerson, data.total, data.totalsWithheld]).toEqual([count, undefined, "given_to_one_person"]);
      expect(JSON.stringify(data)).not.toMatch(/ALLOWANCE-MEMO|민수/);
    }
    // 취소한 것은 급여에 없다.
    db.tables.attendance_pay_allowances = [allowance(1), allowance(2, { status: "cancelled", target_user_id: P1 })];
    expect(await ok("pay_allowance_summary", { month: YM })).toHaveProperty("total");
  });
  it("급여가 굳은 달에만 합계 — 옛 달은 모두 마감돼야 한다", async () => {
    db.tables.attendance_pay_allowances = [allowance(1), allowance(2, { target_date: "2026-08-05" })];
    expect((await ok("pay_allowance_summary", { month: YM })).totalsWithheld).toBe("not_locked_yet");
    expect((await ok("pay_allowance_summary", { month: "2026-08" })).totalsWithheld).toBe("not_locked_yet");
    db.tables.attendance_month_snapshots = [snapshotRow(P1, "2026-08")];
    expect((await ok("pay_allowance_summary", { month: "2026-08" })).totalsWithheld).toBe("not_locked_yet");
    db.tables.attendance_month_snapshots = HOURLY.map((id) => snapshotRow(id, "2026-08"));
    expect(await ok("pay_allowance_summary", { month: "2026-08" })).toHaveProperty("total");
  });
  it("다른 회사의 결재 상태로는 합계가 열리지 않는다", async () => {
    await lock();
    db.tables.attendance_pay_allowances = [allowance(1)];
    expect(await ok("pay_allowance_summary", { month: YM })).toHaveProperty("total");
    table("payroll_month_approvals")[0]!.organization_id = OTHER;
    expect((await ok("pay_allowance_summary", { month: YM })).totalsWithheld).toBe("not_locked_yet");
  });
  it("수당은 있는데 시급제가 한 명도 없는 달 — 합계가 없는 까닭이 보인다", async () => {
    onlyHourly([]);
    db.tables.attendance_pay_allowances = [allowance(1)];
    const data = await ok("pay_allowance_summary", { month: YM });
    expect([data.active, data.total, data.totalsWithheld]).toEqual([1, undefined, "no_or_few_amounts"]);
  });
  it("받은 다른 사람이 적으면 중립적인 까닭, 다 읽지 못하면 readCapped", async () => {
    await lock();
    db.tables.attendance_pay_allowances = [allowance(1, { target_date: `${YM}-06` })];
    table("attendance_sessions").push(shift(P1, `${YM}-06`), shift(P2, `${YM}-06`));
    for (const id of [P3, P4]) Object.assign(table("employment_type_history").find((row) => row.user_id === id)!, { effective_to: `${YM}-05` });
    expect((await ok("pay_allowance_summary", { month: YM })).totalsWithheld).toBe("no_or_few_amounts");
    db.maxRows = 12;
    table("memberships").push(...Array.from({ length: 13 }, (_, n) => ({ id: `mx-${n}`, organization_id: ORG, status: "inactive", team_id: null, tier: "staff", user_id: ID(900 + n) })));
    const data = await ok("pay_allowance_summary", { month: YM });
    expect([data.active, data.readCapped, data.totalsWithheld]).toEqual([1, true, undefined]);
  });
  it("수당이 없는 달은 0건 — 숨김 표시가 아니다", async () => {
    const data = await ok("pay_allowance_summary", { month: YM });
    expect([data.active, data.total, data.totalsWithheld]).toEqual([0, undefined, undefined]);
  });
});

describe("모든 도구", () => {
  const ALL: [string, Record<string, unknown>][] = [["payroll_status", {}], ["payroll_status", { month: "2026-08" }], ["payroll_carry_over_preview", {}], ["pay_allowance_summary", { month: YM }]];
  it("계좌 · 시급 · 사람별 금액이 결과 · 근거 · 오류에 없다", async () => {
    db.tables.attendance_pay_allowances = [allowance(1)];
    const screen = await getPayrollPrep(sessionOf() as never, YM);
    const amounts = screen.rows.flatMap((row) => [row.net, row.gross, row.basePay, row.withholding]).filter((value): value is number => typeof value === "number" && value > 100);
    expect(screen.totals.withholding).toBeGreaterThan(0);
    const banned = [ACCOUNT, "BANK-NAME", "HOLDER-KANA", "COMPANY-NAME", "3137", ...HOURLY.map((id) => RATE[id]), ...amounts, ...HOURLY, screen.totals.gross, screen.totals.withholding].filter(Boolean).map(String);
    for (const status of ["preparing", "paying"]) {
      now.capabilityCalls = 0;
      if (status !== "preparing") await lock(status);
      for (const [name, args] of ALL) {
        const text = JSON.stringify(await run(name, args));
        for (const value of banned) expect(text.includes(value), `${name} ${value}`).toBe(false);
      }
    }
    db.fail = (call) => call.table === "payroll_payment_checks";
    await run("payroll_status");
    const logged = JSON.stringify([vi.mocked(console.error).mock.calls, vi.mocked(console.warn).mock.calls]);
    for (const value of banned) expect(logged.includes(value)).toBe(false);
  });
  it("다른 회사의 것이 섞이지 않는다", async () => {
    for (const [name, args] of ALL) {
      const text = JSON.stringify(await run(name, args));
      expect(text).not.toMatch(/남의직원|9973/);
    }
    const leaky = db.calls.filter((call) => !["profiles", "platform_admins", "organizations"].includes(call.table) && !call.ops.some(([op, col, value]) => op === "eq" && col === "organization_id" && value === ORG));
    expect(leaky.map((call) => call.table)).toEqual([]);
  });
  it("빈 회사(첫날)", async () => {
    const keep = ["memberships", "organizations", "profiles"];
    for (const name of Object.keys(db.tables)) if (!keep.includes(name)) db.tables[name] = [];
    db.tables.memberships = table("memberships").filter((row) => row.user_id === BOSS);
    expect(await ok("payroll_status")).toMatchObject({ people: 0, status: "preparing", toCheck: [] });
    expect(await ok("payroll_status")).not.toHaveProperty("total");
    expect((await ok("payroll_carry_over_preview")).state).toBe("ready");
    expect((await ok("pay_allowance_summary")).active).toBe(0);
    expect((await ok("my_pay")).state).toBe("no_records");
  });
  it("지원 보기는 로더에서도 막힌다", async () => {
    const support = sessionOf("admin", { supportMode: { organizationId: ORG } }) as never;
    now.session = support;
    for (const loaded of [payrollLoaders.payrollStatus(support, YM, "admin"), payrollLoaders.payrollCarryOver(support, YM, "admin"), payrollLoaders.payAllowances(support, YM)]) expect(await loaded).toEqual({ error: "no_permission", ok: false });
    await expect(payrollLoaders.myPay(support, YM)).rejects.toThrow();
  });
  /** 표마다 읽기를 하나씩만 실패시킨다 — 본체가 삼켜도 숫자를 말하지 않아야 한다. */
  it("읽기 하나씩 실패 — 실패라고 하거나, 답이 그대로거나", async () => {
    // 급여 숫자에 쓰이지 않는 읽기(출력 엑셀의 근태 칸 · 바꾼 횟수 · 계좌 화면용) 는 답이 같으면 된다.
    const cases: [string, Record<string, unknown>, string][] = ["preparing", "paying"].flatMap((status) => ALL.filter(([name]) => status === "preparing" || name !== "payroll_carry_over_preview").map(([name, args]) => [name, args, status] as [string, Record<string, unknown>, string]));
    for (const [name, args, status] of cases) {
      seed();
      table("payroll_member_settings").find((row) => row.user_id === P1)!.employment_insurance = true;
      table("member_bank_accounts")[0]!.pending = true;
      // 이번 달 근무가 없는 시급제 — 구성원 읽기로만 나온다.
      db.tables.employment_type_history = [...table("employment_type_history").filter((row) => row.user_id !== STAFF), employment(STAFF, "hourly")];
      db.tables.attendance_pay_allowances = [allowance(1)];
      db.tables.payroll_month_approval_events = [event("return", "2026-12-04T01:00:00Z", { reason: "다시" })];
      if (status !== "preparing") {
        await lock(status);
        db.tables.payroll_payment_checks = [{ envelope_at: null, envelope_by: null, id: "c-1", organization_id: ORG, received_at: "2026-12-15T01:00:00Z", received_by: BOSS, target_month: `${YM}-01`, transferred_at: null, transferred_by: null, user_id: P1 }];
      }
      db.calls.length = 0;
      const good = JSON.stringify(await run(name, args));
      expect(JSON.parse(good).ok).toBe(true);
      const total = db.calls.length;
      for (let n = 0; n < total; n += 1) {
        db.calls.length = 0;
        let failedTable = "";
        db.fail = (call: FakeCall) => db.calls.indexOf(call) === n && Boolean((failedTable = call.table));
        const result = await run(name, args);
        // 실패로 끝난 뒤에도 남아 도는 읽기가 다음 차례의 번호를 밀지 않게 기다린다.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (result.ok) expect(JSON.stringify(result), `${name} ${status} #${n} ${failedTable}`).toBe(good);
        db.fail = null;
      }
    }
  });
});
