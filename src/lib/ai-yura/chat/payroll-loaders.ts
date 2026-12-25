/**
 * 유라 급여 보기(Y5-8) — 문서 51c 「Y5-8 에서 정한 세부」.
 *
 * 1. **읽기만 한다.** 급여 계산 · 결재 상태는 화면 본체의 값이고 여기서 다시 셈하지 않는다.
 * 2. **남의 사람별 금액은 이 파일을 벗어나지 않는다.** 본체는 계좌 · 줄마다의 금액을 함께 준다 — 필요한 칸만 새 객체로 고르고, 합계는
 *    **금액이 굳은 달**에, 금액이 있는 **다른 사람**이 `PAY_TOTAL_OTHERS_MIN` 명 이상일 때만 준다. 나눈 합계(현금 · 이체 · 원천세 …)는 아예 주지 않는다(빼서 숨긴 칸이 나온다).
 * 3. **자료를 읽기 전에 권한을 DB 에서 다시 본다** — 화면과 같은 문(대시보드는 관리자 웹 접근도, 모바일 급여 화면은 급여 키만).
 * 4. **본체가 삼키는 읽기 실패는 확인 읽기로 드러내 던진다.** 회사 전체를 한 번에 읽는 표가 잘렸으면 수도 합계도 말하지 않는다(계산까지 틀릴 수 있다).
 */
import "server-only";

import { previewPayrollCarryOver } from "@/actions/payroll-carry-over";
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { getAdminAttendancePayroll } from "@/lib/admin-attendance";
import { getMonthlyPayView } from "@/lib/attendance-pay";
import { resolveEffective } from "@/lib/attendance-pay-calculation";
import { memberCapabilities } from "@/lib/capabilities-server";
import { readOrgLocale } from "@/lib/org-locale";
import { parseRoundStatus, parseSnapshot, type ApprovalSlotView, type PayrollRound } from "@/lib/payroll-approval";
import { PAYROLL_APPROVAL_SELECT, type ApprovalRow } from "@/lib/payroll-approval-server";
import { insuranceFiscalYear } from "@/lib/payroll-month-calc";
import { payrollPrepAvailable, payrollPrepStartYm, type PrepIssue, type PrepRow } from "@/lib/payroll-prep";
import { getPayrollPrep, type PayrollPrepData } from "@/lib/payroll-prep-server";
import { parseInsuranceRates, paydayFor, shiftYm } from "@/lib/payroll-settings-rules";
import { rowToMemberSetting } from "@/lib/payroll-settings-server";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { tokyoToday } from "@/lib/tokyo-date";
import { PAY_CHECK_REASONS, PAY_TOTAL_OTHERS_MIN, type YuraPayCheckReason, type YuraPayRound, type YuraPayrollLoaders, type YuraPaySlot, type YuraPayTotal } from "../tools/payroll-types";
import type { YuraSurface } from "../tools/types";
import { assertNameless, everyRow, labels } from "./people-admin-loaders";
import { screenLocalTime } from "./screen-time";
import { HIDDEN_LABEL } from "./text-mask";

const NO_PERMISSION = { error: "no_permission", ok: false } as const;
/** 본체의 기록 읽기 상한(`loadPayrollRound`). */
const EVENTS_READ_MAX = 30;
const ID_CHUNK = 200;
const REASON_READ_MAX = 1000;
/** 본체가 이름을 못 찾았을 때 그리는 글자. */
const NAMELESS = "—";

const failed = (what: string) => new Error(`yura_payroll_${what}_failed`);
/** 본체가 실패를 삼켰다(확인 읽기와 본체 결과가 안 맞는다). */
const swallowed = (what: string) => new Error(`yura_payroll_${what}_swallowed`);
type Read = { data: unknown; error: unknown };
function rowsOf<T>(result: Read, what: string): T[] {
  if (result.error) throw failed(what);
  return (result.data ?? []) as T[];
}
function rowOf<T>(result: Read, what: string): T | null {
  if (result.error) throw failed(what);
  return (result.data ?? null) as T | null;
}
/** 한 번에 온 줄이 전체보다 적은가 — 같은 조건을 한 번에 읽는 본체도 잘린다. */
function cut(result: Read & { count: number | null }, what: string): boolean {
  const got = rowsOf(result, what).length;
  if (typeof result.count !== "number") throw failed(what);
  return got < result.count;
}
const chunks = <T,>(list: readonly T[]): T[][] => Array.from({ length: Math.ceil(list.length / ID_CHUNK) }, (_, i) => list.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));
const at = (iso: string | null) => (iso ? screenLocalTime(iso) : null);
const monthEnd = (ym: string) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;

/** 화면과 같은 문을 DB 의 지금 권한으로 — 통과하면 그 권한만 든 세션. */
async function payrollSession(session: AppSession, surface: YuraSurface, anyOf: readonly Capability[]): Promise<AppSession | null> {
  if (session.supportMode || !hasOrganizationContext(session)) return null;
  const live = await memberCapabilities(session.organization.id, session.user.id);
  const fresh = { ...session, capabilities: session.capabilities.filter((key) => live.includes(key)) };
  if (surface === "admin" && !hasAdminWebAccess(fresh)) return null;
  return anyOf.some((key) => fresh.capabilities.includes(key)) ? fresh : null;
}

const currencyOf = async (session: AppSession) => (await readOrgLocale(getSupabaseServiceClient(), session.organization.id)).currencyCode;

type Amount = { userId: string; amount: number | null };
/** 0 은 「금액이 있는 사람」이 아니다 — 0 인 사람을 세면 나머지 한 사람의 금액이 곧 합계다. */
const othersWithAmount = (rows: readonly Amount[], askerId: string) => rows.filter((row) => row.userId !== askerId && row.amount !== null && row.amount !== 0).length;
/** `settled` = 그 달 금액이 더는 바뀌지 않는다. 대상이 없으면 null. */
function safeTotal(rows: readonly Amount[], askerId: string, amount: number, currencyCode: string, settled: boolean): YuraPayTotal | null {
  if (rows.length === 0) return null;
  if (!settled) return { withheld: "not_locked_yet" };
  if (rows.some((row) => row.amount === null)) return { withheld: "uncalculated_people" };
  if (rows.filter((row) => row.userId !== askerId).length < PAY_TOTAL_OTHERS_MIN) return { withheld: "too_few_people" };
  return othersWithAmount(rows, askerId) >= PAY_TOTAL_OTHERS_MIN ? { amount, currencyCode, withheld: null } : { withheld: "no_or_few_amounts" };
}

/** 급여 본체가 회사 전체를 한 번에(이어 읽지 않고) 읽는 표들 — 하나라도 잘리면 계산이 틀릴 수 있다. */
async function monthCut(organizationId: string, ym: string): Promise<boolean> {
  const db = getSupabaseServiceClient();
  const first = `${ym}-01`;
  const exact = { count: "exact" } as const;
  const [members, rates, employment, allowances, snapshots, pending, transport, inputs] = await Promise.all([
    db.from("memberships").select("id", exact).eq("organization_id", organizationId),
    db.from("hourly_rate_history").select("id", exact).eq("organization_id", organizationId),
    db.from("employment_type_history").select("id", exact).eq("organization_id", organizationId),
    db.from("attendance_pay_allowances").select("id", exact).eq("organization_id", organizationId).eq("status", "active").gte("target_date", first).lte("target_date", monthEnd(ym)),
    db.from("attendance_month_snapshots").select("id", exact).eq("organization_id", organizationId).eq("target_month", first),
    db.from("attendance_correction_requests").select("id", exact).eq("organization_id", organizationId).in("status", ["requested", "in_review"]).is("session_id", null).eq("target_month", first),
    db.from("transport_reimbursement_reports").select("id", exact).eq("organization_id", organizationId).eq("target_month", first).eq("status", "approved"),
    db.from("payroll_month_inputs").select("user_id", exact).eq("organization_id", organizationId).eq("target_month", first),
  ]);
  return [cut(members, "members"), cut(rates, "rates"), cut(employment, "employment"), cut(allowances, "allowances"), cut(snapshots, "snapshots"), cut(pending, "corrections"), cut(transport, "transport"), cut(inputs, "inputs")].some(Boolean);
}

/** 옛 급여 표(모든 달) — 본체는 구성원 읽기 실패를 삼킨다. 필요한 칸만 남긴다. */
async function payrollTable(session: AppSession, ym: string) {
  const members = rowsOf<{ user_id: string }>(await getSupabaseServiceClient().from("memberships").select("user_id").eq("organization_id", session.organization.id).eq("status", "active"), "members");
  const found = await getAdminAttendancePayroll(session, ym, "en-US");
  if (!found.isPrivileged) throw swallowed("permission");
  const seen = new Set(found.rows.map((row) => row.userId));
  if (members.some((row) => !seen.has(row.user_id))) throw swallowed("members");
  const { excludedTotal, expectedTotal, hourlyTarget } = found.kpi;
  return {
    hourly: found.rows.filter((row) => row.employment === "hourly" || row.employment === "mixed").map((row) => ({ allowance: row.allowanceTotal, finalized: row.finalized, gross: row.blockers.missingPayInfo > 0 ? null : row.expectedGross, userId: row.userId })),
    kpi: { excludedTotal, expectedTotal, hourlyTarget },
  };
}

/** 그 달 급여가 굳었는가(결재 요청 뒤). 새 계산을 시작하기 전 달은 결재 회차가 없어 null — 근태 마감으로 본다. */
async function payrollLocked(organizationId: string, ym: string): Promise<boolean | null> {
  if (!payrollPrepAvailable(ym)) return null;
  const row = rowOf<{ status: string }>(await getSupabaseServiceClient().from("payroll_month_approvals").select("status").eq("organization_id", organizationId).eq("target_month", `${ym}-01`).maybeSingle(), "approval");
  return parseRoundStatus(row?.status) !== "preparing";
}

const REASON_OF: Record<PrepIssue, YuraPayCheckReason> = {
  allowance_without_work: "entry_to_check",
  bank_missing: "payment_info",
  hei_no_hire_date: "tax_or_insurance_setting",
  hei_over: "tax_or_insurance_setting",
  katakana: "name_in_katakana",
  no_insurance_rate: "tax_or_insurance_setting",
  no_tax_table: "tax_or_insurance_setting",
  not_finalized: "attendance_not_closed",
  override_no_reason: "tax_or_insurance_setting",
  payment_method: "payment_info",
  prev_adjustment_month_missing: "entry_to_check",
  withholding: "tax_or_insurance_setting",
};
const reasonsOf = (row: PrepRow) => PAY_CHECK_REASONS.filter((reason) => row.issues.some((issue) => REASON_OF[issue] === reason));

const MONTH_NO = "(?:1[0-2]|0?[1-9])";
const DAY_NO = "(?:3[01]|[12][0-9]|0?[1-9])";
/** 숫자 뒤에 붙는 단위 — 가린 숫자의 크기가 드러난다. */
const UNIT = "(?:[십백천만억十拾百千仟万萬億]|k(?![a-z]))";
/** 2000년대의 있을 수 있는 달 · 날이고, 앞뒤가 숫자 · 구분 글자 · 단위로 이어지지 않는 것만. */
const DATE_LIKE = String.raw`(?<!\p{Nd})(?<!\p{Nd}[-/.,])(?<!\p{Nd}\s*[년年]\s*)(?:20[0-9]{2}[-/.]${MONTH_NO}[-/.]${DAY_NO}|(?:20[0-9]{2}\s*[년年]\s*)?${MONTH_NO}\s*[월月](?:\s*${DAY_NO}\s*[일日])?|${DAY_NO}\s*[일日]|${MONTH_NO}/${DAY_NO})(?![-/.,]?\p{Nd})(?!${UNIT})`;
/** 까닭에 사람별 금액이 적힐 수 있다 — 날짜만 남기고 숫자(뒤에 붙은 단위까지)를 모두 가린다. 글자로 적은 금액(「삼만」 「三万」)은 못 가린다. */
const hideNumbers = (text: string) => text.normalize("NFKC").replace(new RegExp(`(${DATE_LIKE})|\\p{Nd}[\\p{Nd},.]*(?:\\s*${UNIT})*`, "giu"), (all, date?: string) => (date ? all : HIDDEN_LABEL));

/** 결재 회차를 확인 읽기와 맞춰 본다 — 본체는 회차 · 지급 체크 · 기록 · 이름의 읽기 실패를 「준비 중」 · 0 · 빈 이름으로 삼킨다. */
async function checkRound(organizationId: string, ym: string, prep: PayrollPrepData): Promise<void> {
  const db = getSupabaseServiceClient();
  const { round } = prep;
  const month = `${ym}-01`;
  const [approvalRes, checksRes, eventsRes, settingsRes] = await Promise.all([
    db.from("payroll_month_approvals").select(PAYROLL_APPROVAL_SELECT).eq("organization_id", organizationId).eq("target_month", month).maybeSingle(),
    db.from("payroll_payment_checks").select("user_id").eq("organization_id", organizationId).eq("target_month", month),
    db.from("payroll_month_approval_events").select("action, actor_user_id, created_at").eq("organization_id", organizationId).eq("target_month", month).order("created_at", { ascending: false }).limit(EVENTS_READ_MAX),
    db.from("org_payroll_settings").select("pay_day, president_approver_id, senmu_approver_id, employment_insurance_rates").eq("organization_id", organizationId).maybeSingle(),
  ]);
  const row = rowOf<ApprovalRow>(approvalRes, "approval");
  const events = rowsOf<{ action: string; actor_user_id: string | null; created_at: string }>(eventsRes, "events");
  const settings = rowOf<{ employment_insurance_rates: unknown; pay_day: number | null; president_approver_id: string | null; senmu_approver_id: string | null }>(settingsRes, "settings");
  if (parseRoundStatus(row?.status) !== round.status) throw swallowed("approval");
  if (rowsOf(checksRes, "checks").length !== Object.keys(round.checks).length) throw swallowed("checks");
  if (events.length !== round.events.length) throw swallowed("events");
  if (round.status === "preparing") {
    // 아직 굳히지 않은 달은 회사 급여 설정의 지금 값으로 셈한다.
    const president = settings?.president_approver_id ?? null;
    const senmu = settings?.senmu_approver_id && settings.senmu_approver_id !== president ? settings.senmu_approver_id : null;
    if (president !== round.president.approverId || senmu !== (round.senmu?.approverId ?? null) || paydayFor(ym, settings?.pay_day ?? 10).date !== prep.payday.date) throw swallowed("settings");
    if (parseInsuranceRates(settings?.employment_insurance_rates)[String(insuranceFiscalYear(ym))] !== undefined && prep.rows.some((item) => item.issues.includes("no_insurance_rate"))) throw swallowed("settings");
  } else if (!parseSnapshot(row?.snapshot)) {
    // 굳힌 값이 없으면 본체는 지금 값으로 다시 셈한다 — 결재한 숫자가 아니다.
    throw failed("snapshot");
  }
  const { lastReturn, president, senmu } = round;
  const returnedBy = lastReturn ? events.find((item) => item.action === lastReturn.action && item.created_at === lastReturn.at)?.actor_user_id : null;
  const locked = round.status !== "preparing";
  const named: [string | null | undefined, string | null | undefined][] = [
    [president.approverId, president.approverName],
    [senmu?.approverId, senmu?.approverName],
    [returnedBy, lastReturn?.actorName],
    [row?.sent_by, round.sentByName],
    ...(locked ? ([[row?.requested_by, round.requestedByName], [row?.president_approved_by, president.approvedByName], [senmu ? row?.senmu_approved_by : null, senmu?.approvedByName]] as [string | null | undefined, string | null | undefined][]) : []),
  ];
  await assertNameless(named.flatMap(([id, name]) => (id && !name ? [id] : [])));
}

/** 아직 굳히지 않은 달의 사람 줄 — 본체는 이름 · 급여 설정 · 계좌의 읽기 실패를 「비어 있음」으로 삼킨다. */
async function checkPeople(organizationId: string, rows: readonly PrepRow[]): Promise<void> {
  const db = getSupabaseServiceClient();
  for (const part of chunks(rows)) {
    const ids = part.map((row) => row.userId);
    const [settingsRes, profilesRes, banksRes] = await Promise.all([
      db.from("payroll_member_settings").select("user_id, payment_method, withholding_class, dependents, employment_insurance, employment_insurance_since").eq("organization_id", organizationId).in("user_id", ids),
      db.from("profiles").select("id, name, name_katakana, hire_date").in("id", ids),
      // 계좌는 있는지만 — 번호 칸은 고르지 않는다.
      db.from("member_bank_accounts").select("user_id").eq("organization_id", organizationId).in("user_id", ids),
    ]);
    const settings = new Map(rowsOf<Parameters<typeof rowToMemberSetting>[0] & { user_id: string }>(settingsRes, "member_settings").map((row) => [row.user_id, rowToMemberSetting(row)]));
    const profiles = new Map(rowsOf<{ hire_date: string | null; id: string; name: string | null; name_katakana: string | null }>(profilesRes, "profiles").map((row) => [row.id, row]));
    const banks = new Set(rowsOf<{ user_id: string }>(banksRes, "banks").map((row) => row.user_id));
    for (const row of part) {
      const setting = settings.get(row.userId) ?? rowToMemberSetting(null);
      const profile = profiles.get(row.userId);
      if (setting.withholdingClass !== row.withholdingClass || setting.dependents !== row.dependents || setting.paymentMethod !== row.paymentMethodDefault) throw swallowed("member_settings");
      if ((row.name === NAMELESS && profile?.name?.trim()) || (!row.nameKatakana && profile?.name_katakana?.trim()) || (row.issues.includes("hei_no_hire_date") && profile?.hire_date)) throw swallowed("profiles");
      if (row.issues.includes("bank_missing") && banks.has(row.userId)) throw swallowed("banks");
    }
  }
}

/** 바뀐 뒤 확인을 기다리는 계좌 수 — 본체는 계좌 읽기 실패를 「계좌 없음」으로 삼킨다. 번호 칸은 고르지 않는다. */
async function bankChanges(organizationId: string, prep: PayrollPrepData): Promise<number> {
  let waiting = 0;
  for (const part of chunks(prep.rows)) {
    const found = rowsOf<{ user_id: string }>(await getSupabaseServiceClient().from("member_bank_accounts").select("user_id").eq("organization_id", organizationId).in("user_id", part.map((row) => row.userId)), "banks");
    if (found.some((row) => !prep.banks[row.user_id])) throw swallowed("banks");
    waiting += part.filter((row) => prep.banks[row.userId]?.pending).length;
  }
  return waiting;
}

async function roundOut(session: AppSession, round: PayrollRound): Promise<YuraPayRound> {
  const { lastReturn, president, senmu } = round;
  const [requestedBy, sentBy, returnedBy, finalApprover, finalBy, firstApprover, firstBy] = await labels(session, [round.requestedByName, round.sentByName, lastReturn?.actorName, president.approverName, president.approvedByName, senmu?.approverName, senmu?.approvedByName]);
  const [reason] = await labels(session, [lastReturn?.reason], REASON_READ_MAX);
  const slot = (view: ApprovalSlotView, approver: string | undefined, approvedBy: string | undefined): YuraPaySlot => ({ approvedAt: at(view.approvedAt), approvedBy: approvedBy || null, approver: approver || null });
  return {
    accountantSentAt: at(round.sentAt),
    accountantSentBy: sentBy || null,
    askerBlockedAsRequester: round.myTurnBlockedRequester,
    askersTurn: round.myTurn !== null,
    finalApproval: slot(president, finalApprover, finalBy),
    finalApproverNotSet: round.status === "preparing" ? !round.approversReady : round.status.startsWith("approval_") && !president.approverId,
    firstApproval: senmu ? slot(senmu, firstApprover, firstBy) : null,
    paidAt: at(round.paidAt),
    requestedAt: at(round.requestedAt),
    requestedBy: requestedBy || null,
    returned: lastReturn ? { at: screenLocalTime(lastReturn.at), by: returnedBy || null, reason: hideNumbers(reason ?? "") } : null,
    status: round.status,
    waitingFor: (round.status === "approval_senmu" ? firstApprover : round.status === "approval_president" ? finalApprover : null) || null,
  };
}

/** 그 달(오늘까지)에 월급제인 날이 있는가 — 날마다의 고용 형태는 급여 계산과 같은 함수로 고른다. */
function salariedDayIn(history: { effective_from: string; effective_to: string | null; employment_type: string }[], ym: string): boolean {
  const last = [monthEnd(ym), tokyoToday()].sort()[0]!;
  return Array.from({ length: 31 }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`).some((day) => day <= last && resolveEffective(history, day)?.employment_type === "salaried");
}

export const payrollLoaders: YuraPayrollLoaders = {
  async myPay(session, month) {
    if (session.supportMode || !hasOrganizationContext(session)) throw failed("own_session");
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const [view, currencyCode, allowances, employmentRes] = await Promise.all([
      getMonthlyPayView(organizationId, session.user.id, month, session.user.preferredLanguage, { strict: true }),
      currencyOf(session),
      // 본체는 회사의 그달 수당을 한 번에 읽어 본인 것을 고른다 — 잘리면 본인 수당이 빠질 수 있다.
      db.from("attendance_pay_allowances").select("id", { count: "exact" }).eq("organization_id", organizationId).eq("status", "active").gte("target_date", `${month}-01`).lte("target_date", monthEnd(month)),
      // 본체의 날 목록에는 출근 기록이 있는 날만 있다 — 월급제로 바뀐 뒤 기록이 없는 달도 알게 본인 이력을 읽는다.
      db.from("employment_type_history").select("employment_type, effective_from, effective_to").eq("organization_id", organizationId).eq("user_id", session.user.id),
    ]);
    const employment = rowsOf<{ effective_from: string; effective_to: string | null; employment_type: string }>(employmentRes, "employment");
    if (cut(allowances, "allowances")) throw failed("allowances_capped");
    // 화면과 같은 차례: 월급제 → 기록 없음 → 마감 금액 → 예상 금액.
    const state = view.salariedOnly ? "salaried" : view.days.length === 0 ? "no_records" : view.finalization ? "finalized" : "expected";
    return {
      currencyCode,
      month,
      pay:
        state === "salaried" || state === "no_records"
          ? null
          : {
              allowanceTotal: view.allowanceTotal,
              excludedRecords: view.excludedCount,
              grossTotal: view.finalization?.gross ?? view.expectedGross,
              hasSalariedDays: salariedDayIn(employment, month),
              paidMinutes: view.finalization?.paidMinutes ?? view.totalPaidMinutes,
              rates: view.rateSegments.map((item) => ({ hourlyRate: item.rate, paidMinutes: item.paidMinutes })),
              recordsWithoutRate: view.unpricedCount,
            },
      state,
    };
  },

  async payrollStatus(session, month, surface) {
    const fresh = await payrollSession(session, surface, ["payroll.view", "payroll.approve"]);
    if (!fresh) return NO_PERMISSION;
    const organizationId = fresh.organization.id;
    const startMonth = payrollPrepStartYm();
    if (!payrollPrepAvailable(month)) {
      // 모바일 급여 화면은 시작 달 전으로 가지 않는다. 대시보드의 옛 표는 `payroll.view` 만 연다.
      if (surface === "mobile") return { kind: "before_start", month, ok: true, startMonth };
      if (!fresh.capabilities.includes("payroll.view")) return NO_PERMISSION;
      if (await monthCut(organizationId, month)) return { kind: "old_format", month, numbers: null, ok: true, startMonth };
      const [{ hourly, kpi }, currencyCode] = await Promise.all([payrollTable(fresh, month), currencyOf(fresh)]);
      const total = safeTotal(hourly.map((row) => ({ amount: row.gross, userId: row.userId })), fresh.user.id, kpi.expectedTotal, currencyCode, hourly.every((row) => row.finalized));
      return { kind: "old_format", month, numbers: { attendanceClosed: hourly.filter((row) => row.finalized).length, excludedRecords: kpi.excludedTotal, hourlyPeople: kpi.hourlyTarget, total }, ok: true, startMonth };
    }
    const [prep, currencyCode] = await Promise.all([getPayrollPrep(fresh, month), currencyOf(fresh)]);
    if (!prep.canView) throw swallowed("permission");
    await checkRound(organizationId, month, prep);
    const locked = prep.round.status !== "preparing";
    // 굳힌 달은 표를 다시 읽지 않는다.
    const readCapped = !locked && (await monthCut(organizationId, month));
    if (!locked && !readCapped) await checkPeople(organizationId, prep.rows);
    const bankChangesToConfirm = fresh.capabilities.includes("payroll.view") ? await bankChanges(organizationId, prep) : null;
    const round = await roundOut(fresh, prep.round);
    const payday = { date: prep.payday.date, movedFrom: prep.payday.date === prep.payday.nominal ? null : prep.payday.nominal };
    if (readCapped) return { kind: "prep", month, numbers: null, ok: true, payday, round, toCheck: [] };
    const flagged = prep.rows.filter((row) => row.issues.length > 0);
    const names = await labels(fresh, flagged.map((row) => row.name));
    const toCheck = flagged.map((row, index) => ({ name: names[index] || NAMELESS, reasons: reasonsOf(row) }));
    return {
      kind: "prep",
      month,
      numbers: {
        attendanceClosed: prep.rows.filter((row) => row.finalized).length,
        bankChangesToConfirm,
        confirmedPaid: prep.round.paidPeople,
        needsCheck: prep.totals.needsCheck,
        people: prep.totals.people,
        reasonCounts: Object.fromEntries(PAY_CHECK_REASONS.map((reason) => [reason, toCheck.filter((item) => item.reasons.includes(reason)).length] as const).filter(([, count]) => count > 0)),
        total: safeTotal(prep.rows.map((row) => ({ amount: row.net, userId: row.userId })), fresh.user.id, prep.totals.net, currencyCode, locked),
        uncalculated: prep.totals.uncalculated,
      },
      ok: true,
      payday,
      round,
      toCheck,
    };
  },

  async payrollCarryOver(session, month, surface) {
    const fresh = await payrollSession(session, surface, ["payroll.manage"]);
    if (!fresh) return NO_PERMISSION;
    const organizationId = fresh.organization.id;
    // 지난달 입력도 본체가 한 번에 읽는다.
    const lastInputs = await getSupabaseServiceClient().from("payroll_month_inputs").select("user_id", { count: "exact" }).eq("organization_id", organizationId).eq("target_month", `${shiftYm(month, -1)}-01`);
    const readCapped = cut(lastInputs, "last_inputs") || (await monthCut(organizationId, month));
    // 지난달 결재 줄을 못 읽으면 본체는 입력 표로 센다 — 결재 중인 달은 입력을 바꿀 수 없어 두 값이 같으므로 수는 달라지지 않는다.
    const found = await previewPayrollCarryOver({ ym: month });
    if (!found.ok) {
      if (found.reason === "locked") return { ok: true, state: "locked" };
      // 권한은 위에서 봤다 — 여기서 막히면 액션이 다시 읽은 세션이 다르거나 읽기에 실패한 것이다.
      throw failed(`carry_over_${found.reason}`);
    }
    if (found.fromYm !== shiftYm(month, -1)) throw swallowed("carry_over_month");
    const { memo, overtimeWeekend, special, withholding } = found.counts;
    return { fromMonth: found.fromYm, ok: true, people: readCapped ? null : { memo, overtimeWeekend, special, withholding }, state: "ready" };
  },

  async payAllowances(session, month) {
    const fresh = await payrollSession(session, "admin", ["payroll.view"]);
    if (!fresh) return NO_PERMISSION;
    const organizationId = fresh.organization.id;
    // 화면 목록의 본체는 취소한 줄을 회사 전체 최근 80개로 자르고 읽기 실패를 삼킨다 — 같은 표를 달로 좁혀 끝까지 읽는다. 금액 · 메모 칸은 고르지 않는다.
    const rows = await everyRow<{ allowance_type: string; category: string; status: string; target_user_id: string | null }>(
      (from, to) =>
        getSupabaseServiceClient()
          .from("attendance_pay_allowances")
          .select("id, allowance_type, category, status, target_user_id", { count: "exact" })
          .eq("organization_id", organizationId)
          .gte("target_date", `${month}-01`)
          .lte("target_date", monthEnd(month))
          .order("id", { ascending: true })
          .range(from, to),
      "pay_allowances",
    );
    const active = rows.filter((row) => row.status === "active");
    const count = (test: (row: (typeof active)[number]) => boolean) => active.filter(test).length;
    const readCapped = active.length > 0 && (await monthCut(organizationId, month));
    let total: YuraPayTotal | null = null;
    if (active.length > 0 && !readCapped) {
      const [{ hourly }, currencyCode, settled] = await Promise.all([payrollTable(fresh, month), currencyOf(fresh), payrollLocked(organizationId, month)]);
      const amounts = hourly.map((row) => ({ amount: row.allowance, userId: row.userId }));
      // 모두에게 준 금액은 누구나 안다 — 한 사람에게 준 것이 섞이면 전체에서 빼서 그 몫이 나온다.
      total = active.some((row) => row.target_user_id !== null)
        ? { withheld: "given_to_one_person" }
        : // 수당은 있는데 시급제가 없으면 들어간 금액이 없다 — 까닭 없이 비워 두지 않는다.
          (safeTotal(amounts, fresh.user.id, amounts.reduce((sum, row) => sum + row.amount, 0), currencyCode, settled ?? hourly.every((row) => row.finalized)) ?? { withheld: "no_or_few_amounts" });
    }
    return {
      active: active.length,
      byCategory: { regular: count((row) => row.category !== "special"), special: count((row) => row.category === "special") },
      byType: { dailyFixed: count((row) => row.allowance_type !== "hourly_extra"), hourlyExtra: count((row) => row.allowance_type === "hourly_extra") },
      cancelled: rows.length - active.length,
      forEveryone: count((row) => row.target_user_id === null),
      forOnePerson: count((row) => row.target_user_id !== null),
      month,
      ok: true,
      readCapped,
      total,
    };
  },
};
