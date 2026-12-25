/**
 * 유라 급여 보기 묶음(Y5-8) — 문서 51c 「Y5-8 에서 정한 세부」. 읽기만(결재 · 지급 확인 · 이어받기 실행 · 마감은 화면에서만).
 *
 * - **본인 급여는 보인다. 남의 급여는 권한이 있어도 합계 · 사람 수 · 상태만** — 사람별 금액은 화면 링크로 안내한다.
 * - **묶음 셋은 문이 다르다**: 내 급여 = 회사 사람 누구나(본인 것) · 급여 = 급여 키(결재만 가진 사람 포함) · 추가 수당 = 대시보드의 `payroll.view`.
 *   대시보드에서는 관리자 웹 접근도 본다. 모바일 급여 화면은 급여 키만 보므로 모바일에서는 보지 않는다.
 * - **입력은 달 하나뿐이다.** 사람 · 팀 · 지급 방식으로 합계를 좁힐 수 없다.
 * - 합계를 말할지는 로더가 정한다(`PAY_TOTAL_OTHERS_MIN`). 현금 · 이체, 원천세 같은 나눈 합계는 없다.
 */
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import { isRealYm } from "@/lib/iso-date-param";
import { payrollPrepAvailable, payrollPrepStartYm } from "@/lib/payroll-prep";
import { shiftYm } from "@/lib/payroll-settings-rules";
import { hasOrganizationContext } from "@/lib/session-context";
import { tokyoToday } from "@/lib/tokyo-date";
import type { YuraEvidenceRef } from "../chat/chat-model";
import { refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import { MY_WORK_WHOSE_NOTE } from "./my-work-bundle";
import { cutText } from "./outside-text";
import type { YuraPayrollStatus, YuraPayTotal } from "./payroll-types";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

export const PAY_TO_CHECK_MAX = 40;
export const PAY_REASON_MAX = 300;

const HREF = {
  allowances: "/admin/attendance/wages",
  myPay: "/mobile/attendance/pay",
  payroll: { admin: "/admin/attendance/payroll", mobile: "/mobile/payroll" },
} as const;

const compact = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false)) as Partial<T>;
const answer = (data: Record<string, unknown>, evidence: YuraEvidenceRef[]): YuraToolResult => ({ data, evidence, ok: true });

type Input = Record<string, unknown>;
/** 문(화면과 같다) → 모르는 열쇠. */
function gate(input: Input, { session, surface }: YuraToolContext, anyOf: readonly Capability[] | "own", adminOnly = false): YuraToolResult | null {
  if (session.supportMode || !hasOrganizationContext(session)) return refuse("no_permission");
  if (anyOf !== "own") {
    if (surface === "admin" ? !hasAdminWebAccess(session) : adminOnly) return refuse("no_permission");
    if (!anyOf.some((key) => session.capabilities.includes(key))) return refuse("no_permission");
  }
  // 사람 · 팀 · 지급 방식을 고르려는 물음을 조용히 무시하지 않는다.
  return Object.keys(input).some((key) => key !== "month") ? refuse("invalid_input") : null;
}
/** 화면의 달과 같이 도쿄의 이번 달까지만. 틀리면 null. */
const thisMonth = () => tokyoToday().slice(0, 7);
function monthOf(raw: unknown, fallback: string): string | null {
  if (raw === undefined) return fallback;
  return isRealYm(raw) && raw <= thisMonth() ? raw : null;
}
/** 급여 준비 화면의 기본 달 — 지난달, 새 계산 시작 달보다 앞이면 시작 달. */
function payrollMonth(): string {
  const last = shiftYm(thisMonth(), -1);
  const start = payrollPrepStartYm();
  return last < start ? start : last;
}

const totalOut = (total: YuraPayTotal | null, kind: string) => (total === null ? {} : total.withheld ? { totalsWithheld: total.withheld } : { total: { amount: total.amount, currencyCode: total.currencyCode, kind } });
const payrollEvidence = (ctx: YuraToolContext, month: string): YuraEvidenceRef[] => [{ href: HREF.payroll[ctx.surface], kind: "payroll", label: month, params: { ym: month } }];

function prepOut(found: Extract<YuraPayrollStatus, { kind: "prep" }>): Record<string, unknown> {
  const { numbers, round, toCheck } = found;
  const reason = round.returned?.reason ? cutText(round.returned.reason, PAY_REASON_MAX) : null;
  const slot = (view: typeof round.finalApproval | null) => (view && Object.values(view).some(Boolean) ? compact(view) : undefined);
  const people = numbers
    ? {
        people: numbers.people,
        attendanceClosed: numbers.attendanceClosed,
        needsCheck: numbers.needsCheck,
        reasonCounts: numbers.reasonCounts,
        uncalculated: numbers.uncalculated,
        confirmedPaid: numbers.confirmedPaid,
        ...compact({ bankChangesToConfirm: numbers.bankChangesToConfirm }),
        ...totalOut(numbers.total, "take_home"),
        toCheck: toCheck.slice(0, PAY_TO_CHECK_MAX),
        toCheckOmitted: Math.max(0, toCheck.length - PAY_TO_CHECK_MAX),
      }
    : { readCapped: true };
  return {
    month: found.month,
    status: round.status,
    payday: { date: found.payday.date, ...compact({ movedFrom: found.payday.movedFrom }) },
    ...people,
    approval: compact({
      waitingFor: round.waitingFor,
      askersTurn: round.askersTurn,
      askerBlockedAsRequester: round.askerBlockedAsRequester,
      requestedAt: round.requestedAt,
      requestedBy: round.requestedBy,
      firstApproval: slot(round.firstApproval),
      finalApproval: slot(round.finalApproval),
      finalApproverNotSet: round.finalApproverNotSet,
      paidAt: round.paidAt,
      accountantSentAt: round.accountantSentAt,
      accountantSentBy: round.accountantSentBy,
      returned: round.returned ? { at: round.returned.at, ...compact({ by: round.returned.by, material: reason ? { reason: reason.text, ...compact({ reasonCut: reason.cut }) } : undefined }) } : undefined,
    }),
    materialNote: YURA_MATERIAL_NOTE,
  };
}

const MY_PAY_NOTE =
  "Amounts are before tax and deductions. state expected = calculated from the records so far and can still change; finalized = attendance for that month is closed. What is actually paid follows the payslip, so say this is not the amount that arrives in the bank.";
const PAYDAY_NOTE = "This tool does not know when pay arrives. If payroll_status is also available, answer with its payday as the company's payday; otherwise say you do not know and point to the payslip or the person in charge of payroll.";
const NO_RATE_NOTE = "Some worked records have no hourly rate or employment type yet, so the amount is too low. Say so, and never say the pay is 0; the person in charge has to set it.";
const SALARIED_DAYS_NOTE = "Part of this month is on a monthly salary; that salary is not in the amount.";

const RUN = {
  async my_pay(input, ctx, loaders) {
    const refused = gate(input, ctx, "own");
    if (refused) return refused;
    const month = monthOf(input.month, thisMonth());
    if (!month) return refuse("invalid_input");
    const found = await loaders.myPay(ctx.session, month);
    const { pay } = found;
    return answer(
      {
        whose: "self",
        whoseNote: MY_WORK_WHOSE_NOTE,
        month: found.month,
        state: found.state,
        paydayNote: PAYDAY_NOTE,
        ...(pay
          ? {
              amountKind: "before_tax",
              currencyCode: found.currencyCode,
              grossTotal: pay.grossTotal,
              allowanceTotal: pay.allowanceTotal,
              paidMinutes: pay.paidMinutes,
              rates: pay.rates,
              excludedRecords: pay.excludedRecords,
              ...(pay.recordsWithoutRate > 0 ? { recordsWithoutRate: pay.recordsWithoutRate, recordsWithoutRateNote: NO_RATE_NOTE } : {}),
              ...(pay.hasSalariedDays ? { hasSalariedDays: true, salariedDaysNote: SALARIED_DAYS_NOTE } : {}),
              note: MY_PAY_NOTE,
            }
          : {}),
      },
      // 화면은 모바일에만 있다.
      ctx.surface === "mobile" ? [{ href: HREF.myPay, kind: "my_pay", label: month, params: { ym: month } }] : [],
    );
  },

  async payroll_status(input, ctx, loaders) {
    const refused = gate(input, ctx, ["payroll.view", "payroll.approve"]);
    if (refused) return refused;
    const month = monthOf(input.month, payrollMonth());
    if (!month) return refuse("invalid_input");
    const found = await loaders.payrollStatus(ctx.session, month, ctx.surface);
    if (!found.ok) return refuse(found.error);
    if (found.kind === "prep") return answer(prepOut(found), payrollEvidence(ctx, month));
    const before = { month, newPayrollStartsFrom: found.startMonth, state: "before_new_payroll" };
    if (found.kind === "before_start") return answer(before, []);
    const { numbers } = found;
    return answer(
      { ...before, ...(numbers ? { hourlyPeople: numbers.hourlyPeople, attendanceClosed: numbers.attendanceClosed, excludedRecords: numbers.excludedRecords, ...totalOut(numbers.total, "before_tax") } : { readCapped: true }) },
      payrollEvidence(ctx, month),
    );
  },

  async payroll_carry_over_preview(input, ctx, loaders) {
    const refused = gate(input, ctx, ["payroll.manage"]);
    if (refused) return refused;
    const month = monthOf(input.month, payrollMonth());
    if (!month) return refuse("invalid_input");
    if (!payrollPrepAvailable(month)) return answer({ month, newPayrollStartsFrom: payrollPrepStartYm(), state: "before_new_payroll" }, []);
    const found = await loaders.payrollCarryOver(ctx.session, month, ctx.surface);
    if (!found.ok) return refuse(found.error);
    return answer(
      { applied: false, month, state: found.state, ...(found.state === "ready" ? { fromMonth: found.fromMonth, ...(found.people ? { peopleToFill: found.people } : { readCapped: true }) } : {}) },
      payrollEvidence(ctx, month),
    );
  },

  async pay_allowance_summary(input, ctx, loaders) {
    const refused = gate(input, ctx, ["payroll.view"], true);
    if (refused) return refused;
    const month = monthOf(input.month, thisMonth());
    if (!month) return refuse("invalid_input");
    const found = await loaders.payAllowances(ctx.session, month);
    if (!found.ok) return refuse(found.error);
    const { active, byCategory, byType, cancelled, forEveryone, forOnePerson, readCapped, total } = found;
    return answer(
      { month, active, cancelled, byCategory, byType, forEveryone, forOnePerson, ...totalOut(total, "allowances_in_pay"), ...compact({ readCapped }) },
      [{ href: HREF.allowances, kind: "payroll", label: month, params: { ym: month } }],
    );
  },
} satisfies Record<string, YuraTool["run"]>;

const MONTH = (text: string) => ({ additionalProperties: false, properties: { month: { description: `YYYY-MM, up to the current month. ${text}`, type: "string" } }, type: "object" }) as const;
/** 사람별 금액을 묻는 말에 답하는 법 — 급여 도구 모두에 싣는다. */
const NO_PERSON = "Never gives any other person's pay, hourly rate, hours, tax class or payment method; when asked, say it is on the linked screen and do not estimate it from totals or from another month.";
const WITHHELD_TEXT =
  "totalsWithheld = why there is no total; say the reason and point to the screen. not_locked_yet: amounts can still change (a total may come after approval is requested, or for older months once everyone's attendance is closed; do not promise it); uncalculated_people: someone's pay is not calculated; too_few_people: a total would reveal someone's pay; no_or_few_amounts: there are no amounts or too few to add up, do not guess whose.";

const MY_PAY_TOOLS: YuraTool[] = [
  {
    action: "src/lib/attendance-pay.ts#getMonthlyPayView",
    capability: "own",
    description:
      "The asker's own pay for one month from worked hours: state (expected = estimate so far, finalized = month closed, salaried = monthly salary so no amount here, no_records = nothing worked), gross total before tax with currencyCode, extra allowances included in it, paid minutes, own hourly rates, excludedRecords (attendance records not counted yet), recordsWithoutRate (records with no hourly rate, so the amount is too low) and hasSalariedDays. It does not know the payday. It is not the take-home amount: the payslip is what counts. Only the asker's own; there is no input to pick a person.",
    guard: "loader",
    input_schema: MONTH("Default: this month."),
    name: "my_pay",
    outside: "none",
    permissionSource: "own",
    risk: "read",
    secretOutput: false,
    run: RUN.my_pay,
  },
];

const PAYROLL_TOOLS: YuraTool[] = [
  {
    action: "src/lib/payroll-prep-server.ts#getPayrollPrep",
    capability: ["payroll.view", "payroll.approve"],
    capabilityMode: "any",
    description: `Hourly staff payroll for one work month: preparation, approval and payment status. status: preparing → approval_senmu (waiting for first approval) → approval_president (waiting for final approval) → paying → paid → sent_to_accountant. Gives payday (movedFrom = the usual day was a day off), number of people, how many have attendance closed, who needs a check and why (toCheck), uncalculated people, confirmedPaid, who requested and approved when, waitingFor, and why it was sent back (numbers in that text are hidden). finalApproverNotSet = there is no final approver, so approval cannot be requested or finished. bankChangesToConfirm = changed bank accounts waiting for a check (never the account). total = take-home sum of hourly staff only, given once approval has been requested: monthly-salary staff, taxes and insurance are not in it, so it is not the whole labor cost. ${WITHHELD_TEXT} readCapped = too much data to count. state before_new_payroll = the month is older than the new payroll; its total is before tax and attendanceClosed counts hourly staff only (the screen also counts monthly-salary staff). Approving, paying and editing are done on the screen only. ${NO_PERSON}`,
    guard: "in-lib",
    input_schema: MONTH("The month worked, not the month paid. Default: last month."),
    name: "payroll_status",
    outside: "none",
    permissionSource: "db",
    risk: "read",
    secretOutput: false,
    run: RUN.payroll_status,
  },
  {
    action: "src/actions/payroll-carry-over.ts#previewPayrollCarryOver",
    capability: ["payroll.manage"],
    description: "Preview only: if last month's manually entered payroll values were carried over into this month, how many people would get each kind filled (special, overtimeWeekend, withholding, memo). Nothing is saved (applied false); carrying over is done on the screen. state locked = approval has already been requested, so values cannot change.",
    guard: "in-action",
    input_schema: MONTH("The month to fill. Default: last month."),
    name: "payroll_carry_over_preview",
    outside: "none",
    permissionSource: "db",
    risk: "read",
    secretOutput: false,
    run: RUN.payroll_carry_over_preview,
  },
];

const ALLOWANCE_TOOLS: YuraTool[] = [
  {
    action: "src/lib/admin-attendance.ts#getAdminAttendancePayroll",
    capability: ["payroll.view"],
    description: `Extra pay allowances (busy day, short-staffed day) registered for one month: counts of active and cancelled ones, by category (regular / special) and type (a fixed amount per day / extra per hour), how many are for everyone or for one person, and the sum that went into pay. ${WITHHELD_TEXT} given_to_one_person: an allowance was given to one person, so a total would reveal it. readCapped = too much data to sum. The amount of a single allowance and who got it are not available here. ${NO_PERSON}`,
    guard: "in-lib",
    input_schema: MONTH("Default: this month."),
    name: "pay_allowance_summary",
    outside: "none",
    permissionSource: "db",
    risk: "read",
    secretOutput: false,
    run: RUN.pay_allowance_summary,
  },
];

/** 급여가 아닌 돈 · 손님 이야기. */
const NOT_PAY = {
  en: ["guest", "customer", "tenant", "revenue", "booking", "reservation", "sales", "refund"],
  ja: ["ゲスト", "お客", "宿泊", "売上", "予約", "返金"],
  ko: ["손님", "게스트", "고객", "투숙", "매출", "예약", "환불"],
} as const;
/** 근무 급여가 아닌 요금 · 비용 · 휴가 — 급여를 가리키는 낱말이 함께 있으면 급여 이야기다(「급여에 교통비도 들어가?」). */
const NOT_PAY_UNLESS = {
  unless: { en: ["salary", "salaries", "wage", "payroll", "payslip", "paycheck"], ja: ["給料", "給与", "時給", "バイト代"], ko: ["급여", "월급", "시급", "알바비"] },
  words: {
    en: ["paid leave", "leave request", "review", "transport", "commut", "check-in", "check-out", "checkout", "parking", "cleaning fee", "room rate"],
    ja: ["料金", "駐車", "清掃費", "交通費", "客室", "チェックアウト", "チェックイン", "有給", "休暇"],
    ko: ["요금", "주차", "청소비", "교통비", "객실", "체크아웃", "체크인", "연차", "휴가"],
  },
} as const;
/** 급여와 함께 물으면 급여 이야기인 낱말 — 홀로 나오면 위의 `softExclude` 가 뺀다. 교통비 · 연차 묶음에 밀리지 않게 한 점을 더한다. */
const ASKED_WITH_PAY = { ja: ["交通費", "有給", "休暇"], ko: ["교통비", "연차", "휴가"] } as const;
/** 「예약 많은 날 추가 수당」 처럼 수당을 준 까닭에 손님 이야기가 나온다 — 수당을 가리키면 빼지 않는다. */
const NOT_ALLOWANCE = {
  unless: { en: [...NOT_PAY_UNLESS.unless.en, "pay allowance", "extra pay", "bonus pay"], ja: [...NOT_PAY_UNLESS.unless.ja, "手当"], ko: [...NOT_PAY_UNLESS.unless.ko, "수당"] },
  words: { en: [...NOT_PAY.en, ...NOT_PAY_UNLESS.words.en], ja: [...NOT_PAY.ja, ...NOT_PAY_UNLESS.words.ja], ko: [...NOT_PAY.ko, ...NOT_PAY_UNLESS.words.ko] },
} as const;
/** 다른 것의 결재. */
const NOT_PAYROLL = {
  en: [...NOT_PAY.en, "purchase", "supplies", "linen", "shift", "suggestion"],
  ja: [...NOT_PAY.ja, "注文", "発注", "オーダー", "備品", "リネン", "シフト", "提案"],
  ko: [...NOT_PAY.ko, "주문", "발주", "오더", "비품", "구매", "린넨", "시프트", "근무 신청", "제안"],
} as const;

/** 내 급여 — 회사 사람이면 누구나(본인 것). `my_work` 에 넣지 않은 까닭은 문서 51c(설명 4,000자 상한 · 문이 다른 낱말). */
export const YURA_MY_PAY_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  excludeKeywords: NOT_PAY,
  key: "my_pay",
  keywords: { en: ["paycheck", "payslip", "did i earn", "have i earned", "do i get paid", "will i get paid"], ja: ["いくら稼", "手取り"], ko: ["얼마 벌었", "실수령", "예상 급여"] },
  // 본인을 가리키는 말이 없는 「급여 얼마야?」 는 급여 권한이 없는 사람에게는 본인 것이다 — 권한이 있으면 급여 묶음이 앞선다.
  keywordsWhenNotSelf: { en: ["how much is the salary", "hourly wage"], ja: ["給料はいくら", "時給", "バイト代"], ko: ["급여 얼마", "월급 얼마", "급여 언제", "월급 언제", "시급"] },
  keywordsWhenSelf: { en: ["my pay", "salary", "wage", "hourly rate", "how much did i make", "how much have i made"], ja: ["給料", "給与", "時給", "バイト代", "手当", ...ASKED_WITH_PAY.ja], ko: ["급여", "월급", "시급", "알바비", "수당", "얼마 받", ...ASKED_WITH_PAY.ko] },
  softExclude: NOT_PAY_UNLESS,
  screens: ["/mobile/attendance/pay"],
  summary: "The asker's own pay for a month: expected or finalized amount before tax, paid hours, own hourly rate",
  surfaces: ["admin", "mobile"],
  tools: MY_PAY_TOOLS,
};

/** Y6 · Y7 의 급여 쓰기 도구가 들어올 묶음 — 예정 목록의 열쇠(`payroll`)와 같다. */
export const YURA_PAYROLL_BUNDLE: YuraBundle = {
  anyCapability: ["payroll.view", "payroll.approve", "payroll.manage"],
  defaultLevel: "read",
  excludeKeywords: NOT_PAYROLL,
  key: "payroll",
  keywords: {
    en: ["payroll", "payday", "pay day", "salaries", "labor cost", "labour cost"],
    ja: ["給与の承認", "給与承認", "給与の決裁", "給与の準備", "給与計算", "給与の締", "給料日", "給与の支払", "給料の支払", "給与の合計", "税理士", "人件費", "給料に", "給与に", ...ASKED_WITH_PAY.ja],
    ko: ["급여 준비", "급여 결재", "급여 승인", "급여 마감", "급여 지급", "급여 합계", "급여 총", "급여 상태", "급여 확인", "급여 값", "급여 왜", "급여 반려", "급여 돌려", "급여 다 ", "급여 계산", "급여에", "월급날", "급여일", "결재할 급여", "승인할 급여", "세무사", "인건비", ...ASKED_WITH_PAY.ko],
  },
  keywordsWhenNotSelf: {
    en: ["salary", "wages"],
    ja: ["給与は", "給料は", "決裁はどこまで", "決裁待ち"],
    ko: ["급여 얼마", "월급 얼마", "급여 언제", "월급 언제", "직원 급여", "직원 월급", "알바비", "결재 어디", "결재 상태", "결재 끝", "급여 있"],
  },
  keywordsWhenSelf: { en: [], ja: [], ko: ["급여 결재해야"] },
  softExclude: NOT_PAY_UNLESS,
  screens: ["/admin/attendance/payroll", "/mobile/payroll"],
  summary: "Hourly staff payroll of a month: preparation, who needs a check, approval and payment status, payday, company total (never one person's pay)",
  surfaces: ["admin", "mobile"],
  tools: PAYROLL_TOOLS,
};

export const YURA_PAY_ALLOWANCES_BUNDLE: YuraBundle = {
  allCapability: ["payroll.view", "admin_web.access"],
  anyCapability: ["payroll.view"],
  defaultLevel: "read",
  key: "pay_allowances",
  keywords: {
    en: ["allowance", "extra pay", "bonus pay"],
    ja: ["追加手当", "特別手当", "手当は", "手当の合計"],
    ko: ["추가 수당", "추가수당", "특별 수당", "특별수당", "수당 몇", "수당 합계", "수당 건수", "취소된 수당", "취소한 수당"],
  },
  keywordsWhenNotSelf: { en: [], ja: ["手当いくら"], ko: ["수당 얼마"] },
  softExclude: NOT_ALLOWANCE,
  screens: ["/admin/attendance/wages"],
  summary: "Extra pay allowances of a month: how many, kinds, cancelled ones, total that went into pay",
  surfaces: ["admin"],
  tools: ALLOWANCE_TOOLS,
};
