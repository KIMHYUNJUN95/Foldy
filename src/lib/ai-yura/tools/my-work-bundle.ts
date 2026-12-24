/**
 * 유라 「내 근무」 묶음(Y5-6a) — 문서 51c 「Y5-6a 에서 정한 세부」.
 *
 * - **묻는 사람 본인 것만.** 회사와 사람은 세션에서만 온다. 사람을 고르는 입력이 없고, 모르는 열쇠(이름 · id)가 오면 읽기 전에 거절한다
 *   (`runYuraTool` 은 입력 스키마를 검사하지 않는다). 결과마다 `whose: "self"`.
 * - **문은 화면과 같다**: 근태 · 연차 · 교통비 화면은 「로그인 + 회사가 있는 세션」이면 누구나 연다(`hasOrganizationContext`). 권한 키를 보지 않는다.
 *   지원 보기 세션에는 묶음 자체가 실리지 않는다(`loadableYuraBundles`).
 * - **화면은 모바일에만 있다.** 근거 링크는 모바일에서만 붙인다 — PC 에서는 답만 하고 링크가 없다(/mobile 링크를 PC 에 붙이지 않는다).
 * - **값은 화면 본체의 것**: 근무 · 쉬는 시간(초)은 본체가 준 값을 더하기만 하고 분으로 내린다. 급여 금액은 없다(Y5-8).
 * - **자유 글은 `material` 아래에만**(로더가 가린 뒤 여기서 자른다) + `materialNote`.
 */
import type { LeaveRequestType } from "@/lib/annual-leave-requests-server";
import { attendanceExclusionReason, attendanceMonthTotal, type AttendanceMonthTotal, type AttendanceMonthTotalRow } from "@/lib/attendance-month-total";
import { hasOrganizationContext } from "@/lib/session-context";
import { ymdShift } from "@/lib/tokyo-date";
import { transportMonthAllowed } from "@/lib/transport-month";
import type { YuraEvidenceRef } from "../chat/chat-model";
import { isDateKey, refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import type { YuraMyAttendanceRow } from "./my-work-types";
import { cleanLabel, cutText } from "./outside-text";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolResult } from "./types";

/** 한 번에 보여 주는 근무 기록 줄(두 달 치 남짓). 합계는 기간 전체로 낸다. */
export const MY_WORK_RECORDS_MAX = 62;
export const MY_WORK_LIST_MAX = 20;
export const MY_WORK_TRANSPORT_ITEMS_MAX = 40;
export const MY_WORK_TEXT_MAX = 300;
export const MY_WORK_NAME_MAX = 80;
/** 기간 상한(오늘 포함 366일). */
export const MY_WORK_PERIOD_DAYS_MAX = 366;

const HREF = {
  attendance: "/mobile/attendance",
  corrections: "/mobile/attendance/correction/status",
  history: "/mobile/attendance/history",
  leave: "/mobile/attendance/leave",
  leaveHistory: "/mobile/attendance/leave/history",
  transport: "/mobile/attendance/transport",
} as const;

const READ = { capability: "own", guard: "loader", outside: "none", permissionSource: "own", risk: "read", secretOutput: false } as const;
const OWN = "Never answer about another person with this; say that only one's own can be looked up.";
/** 결과마다 `whose: "self"` 옆에 붙는다 — 질문에 다른 사람 이름이 있어도 묶음은 실릴 수 있다(낱말만으로는 가를 수 없다). */
export const MY_WORK_WHOSE_NOTE =
  "These are the asker's own records. If the question was about another person, do not use these numbers for that person; say that only one's own records can be looked up.";
const SELF = { whose: "self", whoseNote: MY_WORK_WHOSE_NOTE } as const;

const compact = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false)) as Partial<T>;
const minutes = (sec: number) => Math.floor(sec / 60);

/** 가린 글 → `material` 칸. 빈 글은 넣지 않고, 자르면 `…Cut` 을 적는다. 하나도 없으면 undefined. */
function material(fields: Record<string, string | null | undefined>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, text] of Object.entries(fields)) {
    if (!text) continue;
    const cut = cutText(text, MY_WORK_TEXT_MAX);
    out[key] = cut.text;
    if (cut.cut) out[`${key}Cut`] = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 문(화면과 같다) → 입력 열쇠. 통과하면 null. */
function gate(input: Record<string, unknown>, ctx: YuraToolContext, allowed: readonly string[] = []): YuraToolResult | null {
  if (!hasOrganizationContext(ctx.session)) return refuse("no_permission");
  // 사람을 고르는 입력(이름 · id)을 포함해 모르는 열쇠는 조용히 무시하지 않는다 — 남의 것을 물은 것일 수 있다.
  if (Object.keys(input).some((key) => !allowed.includes(key))) return refuse("invalid_input");
  return null;
}
/** 화면이 모바일에만 있다 — 모바일에서만 근거 링크를 붙인다. */
const mobileEvidence = (ctx: YuraToolContext, ref: YuraEvidenceRef): YuraEvidenceRef[] => (ctx.surface === "mobile" ? [ref] : []);
const pick = <T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T | null =>
  raw === undefined ? fallback : typeof raw === "string" && (allowed as readonly string[]).includes(raw) ? (raw as T) : null;

const CORRECTION_FILTERS = {
  all: undefined,
  approved: ["approved"],
  cancelled: ["cancelled"],
  pending: ["requested", "in_review"],
  rejected: ["rejected"],
} as const;
/** 화면의 상태 값 그대로 + `pending`(= requested 의 다른 이름). */
const LEAVE_FILTERS = ["all", "requested", "approved", "rejected", "cancelled", "draft", "pending"] as const;

/**
 * 휴가 종류의 내부 값 → 뜻이 드러나는 값 + 어디서 빠지는가. 내부 값 `annual` 은 「연차」가 아니라 경조 휴가다.
 * 빠지는 곳은 `leaveUsagesFromRows`(annual-leave.ts)와 같다: paid → 유급(base) · special → 특별(bonus) · 나머지는 안 빠짐.
 */
export const MY_WORK_LEAVE_TYPES = {
  annual: { deductsFrom: "none", leaveType: "family_event_leave" },
  other: { deductsFrom: "none", leaveType: "other_unpaid" },
  paid: { deductsFrom: "base", leaveType: "paid_leave" },
  special: { deductsFrom: "bonus", leaveType: "special_leave" },
} as const satisfies Record<LeaveRequestType, { deductsFrom: "base" | "bonus" | "none"; leaveType: string }>;

/** 달 합계 규칙(화면과 같은 함수)에 넘기는 모양. */
const totalRow = (row: YuraMyAttendanceRow): AttendanceMonthTotalRow => ({
  clockOutLabel: row.hasClockOut ? "set" : null,
  isAbnormal: row.isAbnormal,
  operatingDate: row.date,
  reviewState: row.reviewState,
  status: row.status,
  workedSec: row.workedSec,
});
const excludedOut = (excluded: AttendanceMonthTotal["excluded"]) => ({
  needsReview: { count: excluded.needs_review.count, minutes: minutes(excluded.needs_review.sec) },
  correction: { count: excluded.correction.count, minutes: minutes(excluded.correction.sec) },
  missingClockOut: { count: excluded.missing_clock_out.count, minutes: minutes(excluded.missing_clock_out.sec) },
  invalid: { count: excluded.invalid.count, minutes: minutes(excluded.invalid.sec) },
  inProgress: { count: excluded.in_progress.count, minutes: minutes(excluded.in_progress.sec) },
});

/** 근태 기록 화면이 한 달에 보여 주는 줄 수(`getAttendanceHistory` 의 기본 상한). */
export const ATTENDANCE_SCREEN_MONTH_MAX = 60;
/** 합계 읽는 법 — 근태 기록 화면의 달 줄(「N일 · 시간」)과 같은 규칙. */
export const MY_WORK_TOTALS_NOTE =
  "Same rule as the attendance history screen. workedMinutes adds normal finished records only. daysWithRecords = days that have any record, including days whose records are left out; it is not 'days fully worked'. A record with excludedFromTotal is in no worked total: needs_review, correction (a correction is pending, approved or rejected on it), missing_clock_out, invalid, in_progress. totals.excluded gives count and minutes per reason; when any count is not 0, say those are not included.";

const RUN = {
  async my_attendance_today(input, ctx, loaders) {
    const refused = gate(input, ctx);
    if (refused) return refused;
    const found = await loaders.myAttendanceToday(ctx.session);
    return {
      data: compact({
        ...SELF,
        operatingDate: found.operatingDate,
        state: found.state,
        clockInAt: found.open?.clockInAt,
        breakStartedAt: found.open?.breakStartedAt,
        today: {
          date: found.today.date,
          sessionCount: found.today.sessionCount,
          workedMinutes: minutes(found.today.workedSec),
          breakMinutes: minutes(found.today.breakTotalSec),
          stillWorking: found.today.hasOpenSession,
        },
        missedClockOut: found.missedClockOut,
        missedClockOutMore: found.missedClockOutMore || undefined,
      }),
      evidence: mobileEvidence(ctx, { href: HREF.attendance, kind: "attendance", label: found.operatingDate }),
      ok: true,
    };
  },

  async my_attendance_records(input, ctx, loaders) {
    const refused = gate(input, ctx, ["from", "to"]);
    if (refused) return refused;
    const { from = `${ctx.today.slice(0, 7)}-01`, to = ctx.today } = input.from === undefined && input.to === undefined ? {} : (input as { from?: unknown; to?: unknown });
    if (!isDateKey(from) || !isDateKey(to) || from > to || ymdShift(from, MY_WORK_PERIOD_DAYS_MAX - 1) < to) return refuse("invalid_input");
    if ((input.from === undefined) !== (input.to === undefined)) return refuse("invalid_input");
    const found = await loaders.myAttendanceRecords(ctx.session, { from, to });

    // 합계는 근태 기록 화면의 달 합계와 같은 함수로 낸다(`attendance-month-total.ts`) — 기간 전체 · 달별 모두. 초를 먼저 더하고 분으로 내린다.
    const total = attendanceMonthTotal(found.rows.map(totalRow));
    const byMonth = new Map<string, AttendanceMonthTotalRow[]>();
    for (const row of found.rows) byMonth.set(row.date.slice(0, 7), [...(byMonth.get(row.date.slice(0, 7)) ?? []), totalRow(row)]);
    return {
      data: compact({
        ...SELF,
        from,
        to,
        totals: {
          daysWithRecords: total.daysWithRecords,
          workedMinutes: minutes(total.workedSec),
          breakMinutes: minutes(found.rows.reduce((sum, row) => (attendanceExclusionReason(totalRow(row)) ? sum : sum + row.breakSec), 0)),
          countedRecords: total.countedRecords,
          excludedRecords: found.rows.length - total.countedRecords,
          excluded: excludedOut(total.excluded),
        },
        totalsNote: MY_WORK_TOTALS_NOTE,
        months: [...byMonth.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([month, rows]) => {
            const sub = attendanceMonthTotal(rows);
            return { month, daysWithRecords: sub.daysWithRecords, workedMinutes: minutes(sub.workedSec) };
          }),
        records: found.rows.slice(0, MY_WORK_RECORDS_MAX).map((row) =>
          compact({
            date: row.date,
            status: row.status,
            reviewState: row.reviewState === "normal" ? undefined : row.reviewState,
            manual: row.manual,
            clockIn: row.clockInAt,
            clockOut: row.clockOutAt,
            breakCount: row.breakCount,
            breakMinutes: minutes(row.breakSec),
            workedMinutes: row.workedSec === null ? undefined : minutes(row.workedSec),
            correction: row.correction,
            excludedFromTotal: attendanceExclusionReason(totalRow(row)),
          }),
        ),
        recordsOmitted: Math.max(0, found.rows.length - MY_WORK_RECORDS_MAX),
        // 근태 기록 화면은 한 달에 60줄까지만 보인다 — 그보다 많은 달이 있으면 유라의 합계가 화면보다 클 수 있다.
        moreThanScreenShows: [...byMonth.values()].some((rows) => rows.length > ATTENDANCE_SCREEN_MONTH_MAX),
        readCapped: found.readCapped,
      }),
      evidence: mobileEvidence(ctx, { href: HREF.history, kind: "attendance", label: `${from} ~ ${to}`, params: { ym: to.slice(0, 7) } }),
      ok: true,
    };
  },

  async my_correction_requests(input, ctx, loaders) {
    const refused = gate(input, ctx, ["status"]);
    if (refused) return refused;
    const status = pick(input.status, Object.keys(CORRECTION_FILTERS) as (keyof typeof CORRECTION_FILTERS)[], "all");
    if (!status) return refuse("invalid_input");
    const found = await loaders.myCorrectionRequests(ctx.session, { limit: MY_WORK_LIST_MAX, statuses: CORRECTION_FILTERS[status] });
    return {
      data: {
        ...SELF,
        status,
        total: found.total,
        requests: found.rows.map((row) => {
          // 화면(정정 요청 상태)과 같게: 결재 시각 · 결재한 사람은 승인 · 반려 · 취소일 때만, 결재 의견은 승인 · 반려일 때만.
          const decided = row.status === "approved" || row.status === "rejected";
          const done = decided || row.status === "cancelled";
          return compact({
            status: row.status,
            reason: row.reason,
            targetDate: row.targetDate,
            desiredClockIn: row.desiredClockInAt,
            desiredClockOut: row.desiredClockOutAt,
            requestedAt: row.requestedAt,
            reviewedAt: done ? row.reviewedAt : undefined,
            photoCount: row.photoCount,
            material: material({
              memo: row.memo,
              reviewComment: decided ? row.reviewComment : "",
              // 이름도 사람이 쓴 글이다 — 가린 글을 한 줄로 정리하고 잘라 `material` 아래에 둔다.
              reviewerName: done && row.reviewerName ? cutText(cleanLabel(row.reviewerName), MY_WORK_NAME_MAX).text : "",
            }),
          });
        }),
        omitted: Math.max(0, found.total - found.rows.length),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: mobileEvidence(ctx, { href: HREF.corrections, kind: "attendance", label: ctx.today }),
      ok: true,
    };
  },

  async my_leave_summary(input, ctx, loaders) {
    const refused = gate(input, ctx);
    if (refused) return refused;
    const found = await loaders.myLeaveSummary(ctx.session);
    const evidence = mobileEvidence(ctx, { href: HREF.leave, kind: "leave", label: ctx.today });
    if (found.state === "not_set") return { data: { ...SELF, status: "not_set", pendingCount: found.pendingCount }, evidence, ok: true };
    return {
      data: compact({
        ...SELF,
        status: "ok",
        remaining: found.remaining,
        granted: found.granted,
        used: found.used,
        bonusRemaining: found.bonusRemaining,
        provisional: found.provisional,
        pendingCount: found.pendingCount,
        bucketsWithExpiry: found.bucketsWithExpiry,
        nextBaseGrant: found.nextBaseGrant,
        nextBonusGrant: found.nextBonusGrant,
      }),
      evidence,
      ok: true,
    };
  },

  async my_leave_requests(input, ctx, loaders) {
    const refused = gate(input, ctx, ["status"]);
    if (refused) return refused;
    const asked = pick(input.status, LEAVE_FILTERS, "all");
    if (!asked) return refuse("invalid_input");
    // 「대기」 = 화면 상태 값 requested.
    const status = asked === "pending" ? "requested" : asked;
    const found = await loaders.myLeaveRequests(ctx.session);
    // 화면의 목록은 작성 중(아직 내지 않은 것)도 보여 준다 — 같이 싣고, 낸 것으로 읽히지 않게 수를 따로 알린다.
    const rows = status === "all" ? found.rows : found.rows.filter((row) => row.status === status);
    return {
      data: compact({
        ...SELF,
        status,
        total: rows.length,
        draftCount: found.rows.filter((row) => row.status === "draft").length,
        requests: rows.slice(0, MY_WORK_LIST_MAX).map((row) =>
          compact({
            ...MY_WORK_LEAVE_TYPES[row.leaveType],
            startDate: row.startDate,
            endDate: row.endDate,
            durationUnit: row.durationUnit,
            daysCount: row.daysCount,
            status: row.status,
            submittedAt: row.submittedAt,
            excludedDayCount: row.excludedDayCount || undefined,
            photoCount: row.photoCount,
            material: material({ reason: row.reason }),
          }),
        ),
        omitted: Math.max(0, rows.length - MY_WORK_LIST_MAX),
        readCapped: found.readCapped,
        materialNote: YURA_MATERIAL_NOTE,
      }),
      evidence: mobileEvidence(ctx, { href: HREF.leaveHistory, kind: "leave", label: ctx.today }),
      ok: true,
    };
  },

  async my_transport(input, ctx, loaders) {
    const refused = gate(input, ctx, ["month"]);
    if (refused) return refused;
    const currentMonth = ctx.today.slice(0, 7);
    const month = input.month === undefined ? currentMonth : input.month;
    // 화면이 여는 달만(화면의 달 도우미와 같은 판정).
    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !transportMonthAllowed(month, currentMonth)) return refuse("invalid_input");
    const found = await loaders.myTransport(ctx.session, month);
    return {
      data: {
        ...SELF,
        month: found.month,
        exists: found.exists,
        status: found.status,
        ...compact({ submittedAt: found.submittedAt, reviewedAt: found.reviewedAt }),
        total: found.total,
        currencyCode: found.currencyCode,
        itemCount: found.items.length,
        missingReceiptCount: found.items.filter((item) => item.receiptCount === 0).length,
        items: found.items.slice(0, MY_WORK_TRANSPORT_ITEMS_MAX).map((item) =>
          compact({ date: item.date, amount: item.amount, entryMode: item.entryMode, receiptCount: item.receiptCount, material: material({ memo: item.memo, place: item.place }) }),
        ),
        itemsOmitted: Math.max(0, found.items.length - MY_WORK_TRANSPORT_ITEMS_MAX),
        ...compact({ material: material({ reviewNote: found.reviewNote }) }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: mobileEvidence(ctx, { href: HREF.transport, kind: "transport", label: found.month, params: { ym: found.month } }),
      ok: true,
    };
  },

  async my_residence_card(input, ctx, loaders) {
    const refused = gate(input, ctx);
    if (refused) return refused;
    const found = await loaders.myResidenceCard(ctx.session);
    // 근거 링크 없음 — 남은 날 안내는 홈의 띠로만 나오고, 따로 여는 화면 주소가 없다.
    if (found.state !== "ok") return { data: { ...SELF, status: found.state }, evidence: [], ok: true };
    return { data: { ...SELF, status: "ok", daysLeft: found.daysLeft, expired: found.daysLeft < 0 }, evidence: [], ok: true };
  },
} satisfies Record<string, YuraTool["run"]>;

const NO_INPUT = { additionalProperties: false, properties: {}, type: "object" } as const;

const TOOLS: readonly YuraTool[] = [
  {
    description: `The asker's own attendance right now: state (idle = not clocked in / working / on_break), clock-in time, today's worked and break minutes so far (stillWorking = still counting; a break in progress is already taken out of worked), and missedClockOut = past days with no clock-out (missedClockOutMore = the rest). ${OWN}`,
    input_schema: NO_INPUT,
    name: "my_attendance_today",
    action: "src/lib/attendance-sessions.ts#getCurrentOpenSession",
    ...READ,
    run: RUN.my_attendance_today,
  },
  {
    description: `The asker's own attendance records for a period (default: this month to today; max ${MY_WORK_PERIOD_DAYS_MAX} days): per record the date, clock-in / out, breaks and worked minutes, plus totals and per-month subtotals by the attendance history screen's rule (normal finished records; the rest listed by reason). Read totalsNote before quoting totals. moreThanScreenShows = the screen lists fewer, so its totals may be lower. records lists up to ${MY_WORK_RECORDS_MAX} (recordsOmitted = the rest; totals still cover everything). No pay amounts. ${OWN}`,
    input_schema: {
      additionalProperties: false,
      properties: { from: { description: "First day, YYYY-MM-DD. Give from and to together.", type: "string" }, to: { description: "Last day, YYYY-MM-DD.", type: "string" } },
      type: "object",
    },
    name: "my_attendance_records",
    action: "src/lib/attendance-history.ts#getAttendanceHistory",
    ...READ,
    run: RUN.my_attendance_records,
  },
  {
    description: `The asker's own requests to correct an attendance record, newest first (up to ${MY_WORK_LIST_MAX}; omitted = the rest): status (requested / in_review / approved / rejected / cancelled), reason, the work date, the times asked for, and once decided the reviewer's name and comment (under material). ${OWN}`,
    input_schema: { additionalProperties: false, properties: { status: { enum: Object.keys(CORRECTION_FILTERS), type: "string" } }, type: "object" },
    name: "my_correction_requests",
    action: "src/lib/attendance-corrections.ts#getCorrectionRequestView",
    ...READ,
    run: RUN.my_correction_requests,
  },
  {
    description: `The asker's own paid leave balance as on the leave screen: remaining days (can be negative), granted and used, special leave left (bonusRemaining), bucketsWithExpiry = every live grant that has an end date (the date may be far off; do not call it "expiring soon" unless the date is near), the next grant, and pendingCount = requests waiting for approval. status not_set = the balance has not been set up yet; say that, never "0 days". provisional = not confirmed yet. ${OWN}`,
    input_schema: NO_INPUT,
    name: "my_leave_summary",
    action: "src/lib/annual-leave-server.ts#getMyAnnualLeaveSummary",
    ...READ,
    run: RUN.my_leave_summary,
  },
  {
    description: `The asker's own leave requests, newest first (up to ${MY_WORK_LIST_MAX}; omitted = the rest): dates, full / am / pm, days, status (draft = not sent yet / requested = waiting, "pending" is accepted for it / approved / rejected / cancelled) and leaveType with deductsFrom: paid_leave = paid annual leave (base, the remaining days), special_leave (bonus), family_event_leave and other_unpaid (none, nothing deducted). draftCount = unsent drafts. No rejection reason exists. ${OWN}`,
    input_schema: { additionalProperties: false, properties: { status: { enum: LEAVE_FILTERS, type: "string" } }, type: "object" },
    name: "my_leave_requests",
    action: "src/lib/annual-leave-requests-server.ts#listMyLeaveRequests",
    ...READ,
    run: RUN.my_leave_requests,
  },
  {
    description: `The asker's own transport expense claim for one month (default: this month): status (draft / submitted / reviewing / approved / rejected / changes_requested), total with currencyCode as its unit, and items (up to ${MY_WORK_TRANSPORT_ITEMS_MAX}; itemsOmitted = the rest) with date, amount and receipt count. exists false = nothing entered for that month yet. ${OWN}`,
    input_schema: { additionalProperties: false, properties: { month: { description: "YYYY-MM.", type: "string" } }, type: "object" },
    name: "my_transport",
    action: "src/lib/transport-reimbursement.ts#getTransportReport",
    ...READ,
    run: RUN.my_transport,
  },
  {
    description: `Days left on the asker's own residence card: status ok with daysLeft (negative = expired), none = no card registered, no_expiry = a card is registered but its end date cannot be counted. Nothing else about the card is available. ${OWN}`,
    input_schema: NO_INPUT,
    name: "my_residence_card",
    action: "src/lib/staff-documents/server.ts#loadOwnResidenceCardDaysLeft",
    ...READ,
    run: RUN.my_residence_card,
  },
];

/** 내 근무 — 회사 사람이면 누구나(본인 것). 등록부의 맨 뒤. */
export const YURA_MY_WORK_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  key: "my_work",
  // 같은 낱말이 다른 뜻으로 쓰이는 질문(다른 사람들의 출근 · 결재할 것 · 손님 이야기 · 근무표 짜기)은 낱말로 고르지 않는다.
  excludeKeywords: {
    en: ["who is clocked", "who's clocked", "who clocked", "who is working", "anyone clocked", "guest"],
    ja: ["出勤している人", "出勤してる人", "誰が出勤", "出勤者", "ゲスト", "お客", "承認待ち"],
    ko: ["출근한 사람", "출근한 직원", "누가 출근", "출근자", "승인 대기", "승인할", "손님", "게스트", "고객", "시간표"],
  },
  excludeKeywordsYieldToSelf: true,
  keywords: {
    en: [
      "clock in",
      "clock out",
      "clocked",
      "punch in",
      "punch out",
      "punched",
      "attendance",
      "did i work",
      "have i worked",
      "on break",
      "my break",
      "paid leave",
      "annual leave",
      "leave request",
      "leave balance",
      "leave days",
      "my leave",
      "pto",
      "vacation days",
      "time off",
      "transport expense",
      "transport claim",
      "transport cost",
      "transport reimbursement",
      "transport did i",
      "my transport",
      "commuting cost",
      "commute expense",
      "residence card",
      "my visa",
      "correction request",
      "time correction",
    ],
    ja: ["出勤", "退勤", "勤怠", "打刻", "何日働", "勤務時間", "休憩", "修正申請", "有給", "有休", "年休", "半休", "休暇申請", "休みはあと", "休みは何日", "交通費", "在留カード", "在留期限", "ビザ"],
    ko: ["출근", "퇴근", "출퇴근", "근태", "며칠 일했", "몇 시간 일했", "몇 시간째", "근무 시간", "쉬는 중", "쉬는 시간", "휴게", "정정 요청", "정정 신청", "고쳐 달라", "연차", "반차", "유급 휴가", "유급휴가", "내 휴가", "휴가 신청", "휴가 며칠", "휴가 남", "교통비", "재류카드", "비자"],
  },
  screens: ["/mobile/attendance"],
  summary: "The asker's own attendance, correction requests, paid leave, transport expense claims and residence card days left",
  surfaces: ["admin", "mobile"],
  tools: TOOLS,
};
