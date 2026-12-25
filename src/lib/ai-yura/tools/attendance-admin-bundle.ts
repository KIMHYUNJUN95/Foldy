/**
 * 유라 관리자 근태 · 연차 · 교통비 묶음(Y5-7a) — 문서 51c 「Y5-7a 에서 정한 세부」. 읽기만(승인 · 반려 · 고치기 없음).
 *
 * - **묶음 셋은 권한으로 갈린다**: 출근자 명단 = 관리자 웹 접근(매니저도) · 근태 = `attendance.manage` · 연차/교통비 = `leave.approve` / `transport.manage`.
 *   화면의 문과 같다. 도구가 세션으로 먼저 거르고, 로더가 자료를 읽기 전에 DB 에서 다시 본다(명단은 화면도 세션으로 본다).
 * - **화면 쪽**: 근태 · 연차 · 교통비 관리 화면은 대시보드에만 있어 모바일에는 묶음이 없다(`cleaning_assign` 과 같다). 명단은 모바일에도 화면이 있다.
 * - **금액은 교통비뿐이다.** 급여 · 시급은 Y5-8.
 * - 직원 id 는 같은 이름이 여럿일 때의 후보에만 나간다. 신청 · 기록 id 는 한 건을 여는 도구에 다시 넣는 용도다.
 * - 사람이 쓴 글(사유 · 메모)은 `material` 아래에만.
 */
import { hasAdminWebAccess, type Capability } from "@/config/capabilities";
import type { LeaveStatusGroup } from "@/lib/annual-leave-approvals-server";
import { transportMonthAllowed } from "@/lib/transport-month";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import type { YuraLeaveBalance, YuraLeaveQueueRow, YuraStaffRef } from "./attendance-admin-types";
import { clockOf, monthsBetween } from "./cleaning-args";
import { CLEANING_MONTHS_BACK, STAFF_CANDIDATES_MAX } from "./cleaning-bundle";
import { isDateKey, MONTH_KEY, refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import { MY_WORK_LEAVE_TYPES } from "./my-work-bundle";
import { cutText } from "./outside-text";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolLoaders, YuraToolResult } from "./types";

export const ROSTER_PEOPLE_MAX = 60;
export const REVIEW_RECORDS_MAX = 30;
export const MONTH_RECORDS_MAX = 62;
export const CORRECTIONS_MAX = 20;
export const HISTORY_ENTRIES_MAX = 20;
export const LEAVE_REQUESTS_MAX = 20;
export const LEAVE_BALANCES_MAX = 50;
export const TRANSPORT_CLAIMS_MAX = 50;
export const TRANSPORT_ITEMS_MAX = 40;
export const ADMIN_TEXT_MAX = 300;

const HREF = {
  leave: "/admin/attendance/leave",
  queue: "/admin/attendance/queue",
  roster: { admin: "/admin/attendance/roster", mobile: "/mobile/attendance/roster" },
  staff: "/admin/attendance/staff",
  transport: "/admin/attendance/transport",
} as const;

const compact = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false)) as Partial<T>;
const capped = <T,>(list: readonly T[], max: number) => ({ list: list.slice(0, max), omitted: Math.max(0, list.length - max) });
const chip = (kind: "attendance" | "leave" | "transport", href: string, label: string, params?: Record<string, string>): YuraEvidenceRef[] => [{ href, kind, label, ...(params ? { params } : {}) }];

function material(fields: Record<string, string>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, text] of Object.entries(fields)) {
    if (!text) continue;
    const cut = cutText(text, ADMIN_TEXT_MAX);
    out[key] = cut.text;
    if (cut.cut) out[`${key}Cut`] = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

type Input = Record<string, unknown>;
/** 문 → 모르는 열쇠. 관리 화면(명단 말고)은 대시보드에만 있다. */
function gate(input: Input, ctx: YuraToolContext, capability: Capability | null, allowed: readonly string[]): YuraToolResult | null {
  const { session } = ctx;
  if (session.supportMode || !hasAdminWebAccess(session)) return refuse("no_permission");
  if (capability && (ctx.surface !== "admin" || !(session.capabilities as readonly string[]).includes(capability))) return refuse("no_permission");
  return Object.keys(input).some((key) => !allowed.includes(key)) ? refuse("invalid_input") : null;
}

/** 달 입력 — 안 주면 근태의 이번 달(회사 달력이 아니라 화면과 같은 기준). 미래 · 36달보다 옛날은 거절(null). */
function monthInput(raw: unknown, today: string): string | null {
  if (raw === undefined) return today.slice(0, 7);
  if (typeof raw !== "string" || !MONTH_KEY.test(raw)) return null;
  const distance = monthsBetween(today, raw);
  return distance <= 0 && distance >= -CLEANING_MONTHS_BACK ? raw : null;
}
/** 교통비가 받는 달(다음 달까지) — 신청 화면과 같은 규칙. */
function transportMonthInput(raw: unknown, today: string): string | null {
  const month = raw === undefined ? today.slice(0, 7) : raw;
  return typeof month === "string" && MONTH_KEY.test(month) && transportMonthAllowed(month, today.slice(0, 7)) ? month : null;
}

/** 사람 입력 — 이름 또는 id 하나만. 틀리면 null, 안 주면 undefined. */
type StaffInput = { name: string } | { staffId: string };
function staffInput(input: Input): StaffInput | null | undefined {
  const { staff, staffId } = input;
  if (staff !== undefined && staffId !== undefined) return null;
  if (staffId !== undefined) return isUuid(staffId) ? { staffId } : null;
  if (staff === undefined) return undefined;
  return typeof staff === "string" && staff.trim() && staff.length <= 100 ? { name: staff.trim() } : null;
}
/**
 * 사람 고르기 — `staff_work_schedule`(객실 정비 배정)과 같은 규칙: 정확히 같은 이름 → 없으면 포함. 한 명이 아니면 고르지 않는다.
 * id 는 이 회사 목록에 있는 것만 받는다(앞선 답의 후보에서 온 값).
 */
function pickStaff<T extends YuraStaffRef>(people: readonly T[], wanted: StaffInput): { person: T } | { answer: YuraToolResult } {
  if ("staffId" in wanted) {
    const person = people.find((item) => item.staffId === wanted.staffId);
    return person ? { person } : { answer: refuse("not_found") };
  }
  const name = wanted.name.toLowerCase();
  const exact = people.filter((item) => item.name.trim().toLowerCase() === name);
  const hits = exact.length > 0 ? exact : people.filter((item) => item.name.toLowerCase().includes(name));
  if (hits.length === 1) return { person: hits[0]! };
  const { list, omitted } = capped(hits.length > 1 ? hits : people, STAFF_CANDIDATES_MAX);
  const candidates = hits.length > 1 ? list.map((item) => ({ name: item.name, staffId: item.staffId })) : list.map((item) => ({ name: item.name }));
  return { answer: { data: { candidates, candidatesOmitted: omitted, materialNote: YURA_MATERIAL_NOTE, [hits.length > 1 ? "staffAmbiguous" : "staffNotFound"]: true }, evidence: [], ok: true } };
}

/** 신청 줄에서 이름이 하나도 안 걸렸다 — 모르는 이름이면 「0건」 이 아니라 못 찾았다고 한다. null = 아는 사람(정말 0건). */
async function unknownStaff(kind: "corrections" | "leave", name: string, ctx: YuraToolContext, loaders: YuraToolLoaders): Promise<YuraToolResult | null> {
  const found = await loaders.requestStaff(ctx.session, { kind, name });
  if (!found.ok) return refuse(found.error);
  if (found.known) return null;
  const { list, omitted } = capped(found.staff, STAFF_CANDIDATES_MAX);
  return { data: { candidates: list.map((item) => ({ name: item })), candidatesOmitted: omitted, materialNote: YURA_MATERIAL_NOTE, staffNotFound: true }, evidence: [], ok: true };
}

const LEAVE_GROUPS: Record<string, LeaveStatusGroup> = { all: "all", approved: "approved", pending: "pending", rejected_cancelled: "rejectedCancelled" };
const leaveOut = (row: YuraLeaveQueueRow) =>
  compact({ ...MY_WORK_LEAVE_TYPES[row.leaveType], daysCount: row.daysCount, durationUnit: row.durationUnit, endDate: row.endDate, material: material({ reason: row.reason }), name: row.name, currentName: row.currentName, requestId: row.requestId, startDate: row.startDate, status: row.status, submittedAt: row.submittedAt });

/** 화면의 식(남은 날 = 부여 − 사용). 기준값이 없는 사람은 수를 적지 않는다. */
const balanceOut = (row: YuraLeaveBalance) =>
  row.ready
    ? {
        name: row.name,
        status: "ok",
        remaining: row.granted - row.used,
        granted: row.granted,
        used: row.used,
        ...compact({
          bonusRemaining: row.bonusGranted || row.bonusUsed ? row.bonusGranted - row.bonusUsed : undefined,
          expiringSoon: row.expiringSoon,
          nextGrant: row.nextGrant,
          provisional: row.provisional,
          usedThisMonth: row.usedThisMonth || undefined,
        }),
      }
    : { name: row.name, status: "not_set", ...compact({ nextGrant: row.nextGrant }) };

const CLAIM_STATUSES = ["draft", "submitted", "reviewing", "approved", "rejected", "changes_requested", "none"] as const;
const CLAIM_FILTERS = ["all", "waiting", "not_submitted", ...CLAIM_STATUSES] as const;
/** 화면의 묶어 보기 — 「검토 대기」 = 제출 + 검토 중, 「미제출」 = 신청서 없음 + 작성 중. */
const CLAIM_GROUPS: Record<string, readonly string[]> = { not_submitted: ["none", "draft"], waiting: ["submitted", "reviewing"] };
/** 돌려보낸 상태에서만 검토 메모를 싣는다 — 다시 낸 신청서에는 지난 메모가 남아 있다(본인 묶음의 `sentBack` 과 같다). */
const SENT_BACK: readonly string[] = ["changes_requested", "rejected"];

const RUN = {
  async staff_attendance_roster(input, ctx, loaders) {
    const refused = gate(input, ctx, null, ["date"]);
    if (refused) return refused;
    if (input.date !== undefined && !isDateKey(input.date)) return refuse("invalid_input");
    const found = await loaders.attendanceRoster(ctx.session, input.date);
    if (!found.ok) return refuse(found.error);
    // 퇴근이 안 찍힌 사람을 먼저 — 상한에 걸려도 그 사람들이 남는다. 그 안의 순서는 화면(출근 순)과 같다.
    const { list, omitted } = capped([...found.people.filter((person) => person.noClockOut), ...found.people.filter((person) => !person.noClockOut)], ROSTER_PEOPLE_MAX);
    return {
      data: {
        date: found.date,
        isToday: found.date === found.operatingToday,
        counts: found.counts,
        noClockOutCount: found.people.filter((person) => person.noClockOut).length,
        people: list.map((person) => ({
          name: person.name,
          status: person.status,
          clockIn: person.clockIn,
          ...compact({ clockOut: person.clockOut, noClockOut: person.noClockOut, onBreak: person.onBreak, site: person.site, startTime: person.start ? clockOf(person.start.minutes) : undefined }),
          breakMinutes: person.breakMinutes,
          ...(person.start ? { lateMinutes: person.start.lateMinutes } : {}),
        })),
        peopleOmitted: omitted,
        tracksLateness: found.tracksLateness,
        ...compact({ readCapped: found.readCapped }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("attendance", HREF.roster[ctx.surface], found.date, { date: found.date }),
      ok: true,
    };
  },

  async attendance_review_overview(input, ctx, loaders) {
    const refused = gate(input, ctx, "attendance.manage", ["month"]);
    if (refused) return refused;
    const month = monthInput(input.month, await loaders.attendanceToday(ctx.session));
    if (!month) return refuse("invalid_input");
    const found = await loaders.attendanceReview(ctx.session, { limit: REVIEW_RECORDS_MAX, month });
    if (!found.ok) return refuse(found.error);
    return {
      data: {
        month,
        needsReview: found.needsReview,
        noClockOutCount: found.noClockOut,
        noClockOutRecords: found.noClockOutRecords.map((row) => compact({ ...row })),
        noClockOutOmitted: Math.max(0, found.noClockOut - found.noClockOutRecords.length),
        pendingCorrections: found.pendingCorrections,
        records: found.records.map((row) => compact({ ...row })),
        recordsOmitted: Math.max(0, found.needsReview - found.records.length),
        ...compact({ readCapped: found.readCapped }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("attendance", HREF.queue, month, { filter: "review", ym: month }),
      ok: true,
    };
  },

  async staff_attendance_month(input, ctx, loaders) {
    const refused = gate(input, ctx, "attendance.manage", ["month", "staff", "staffId"]);
    if (refused) return refused;
    const month = monthInput(input.month, await loaders.attendanceToday(ctx.session));
    const wanted = staffInput(input);
    if (!month || !wanted) return refuse("invalid_input");
    const people = await loaders.attendanceStaff(ctx.session);
    if (!people.ok) return refuse(people.error);
    const picked = pickStaff(people.staff, wanted);
    if ("answer" in picked) return picked.answer;
    const found = await loaders.staffAttendanceMonth(ctx.session, { month, staffId: picked.person.staffId });
    if (!found.ok) return refuse(found.error);
    const { list, omitted } = capped(found.records, MONTH_RECORDS_MAX);
    return {
      data: {
        month,
        staff: picked.person.name,
        workedDays: found.stats.totalDays,
        finishedRecords: found.stats.doneSessions,
        issueRecords: found.stats.issueSessions,
        workedTime: found.workedTime,
        recognizedTimeStatus: found.recognized.status,
        ...(found.recognized.status === "none" ? {} : { recognizedTime: found.recognized.time }),
        records: list.map((row) => compact({ ...row, issue: row.issue === "none" ? undefined : row.issue, reviewState: row.reviewState === "normal" ? undefined : row.reviewState })),
        recordsOmitted: omitted,
        materialNote: YURA_MATERIAL_NOTE,
      },
      // 화면 주소에 그 사람의 id 가 든다 — 근거는 화면에만 가고 모델에는 실리지 않는다.
      evidence: chip("attendance", `${HREF.staff}/${picked.person.staffId}`, `${picked.person.name} · ${month}`, { ym: month }),
      ok: true,
    };
  },

  async attendance_correction_requests(input, ctx, loaders) {
    const refused = gate(input, ctx, "attendance.manage", ["requestId", "staff"]);
    if (refused) return refused;
    const { requestId } = input;
    const staff = staffInput({ staff: input.staff });
    if (staff === null || (requestId !== undefined && (!isUuid(requestId) || staff !== undefined))) return refuse("invalid_input");
    const found = await loaders.pendingCorrections(ctx.session);
    if (!found.ok) return refuse(found.error);
    const name = staff && "name" in staff ? staff.name.toLowerCase() : undefined;
    const hits = found.rows.filter((row) => (requestId !== undefined ? row.requestId === requestId : name === undefined || row.name.toLowerCase().includes(name)));
    // 이미 처리된 것 · 다른 회사 것도 여기로 온다.
    if (requestId !== undefined && hits.length === 0) return refuse("not_found");
    if (staff && "name" in staff && hits.length === 0) {
      const unknown = await unknownStaff("corrections", staff.name, ctx, loaders);
      if (unknown) return unknown;
    }
    const filtered = requestId !== undefined || name !== undefined;
    const { list } = capped(hits, CORRECTIONS_MAX);
    const total = filtered ? hits.length : found.total;
    return {
      data: {
        total,
        requests: list.map((row) =>
          compact({
            changes: row.changes,
            date: row.date,
            material: material({ memo: row.memo }),
            name: row.name,
            photoCount: row.photoCount || undefined,
            reason: row.reason,
            recordId: row.recordId,
            requestId: row.requestId,
            reviewerName: row.reviewerName,
            status: row.status,
            submittedAt: row.submittedAt,
          }),
        ),
        omitted: total - list.length,
        // 화면도 최신 200건까지만 읽는다 — 이름으로 거른 답은 그 안에서만 찾은 것이다.
        ...compact({ searchedNewestOnly: filtered && found.total > found.rows.length }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("attendance", HREF.queue, ctx.today, { filter: "corr" }),
      ok: true,
    };
  },

  async attendance_record_history(input, ctx, loaders) {
    const refused = gate(input, ctx, "attendance.manage", ["recordId"]);
    if (refused) return refused;
    if (!isUuid(input.recordId)) return refuse("invalid_input");
    const found = await loaders.recordHistory(ctx.session, input.recordId);
    if (!found.ok) return refuse(found.error);
    const { list, omitted } = capped(found.entries, HISTORY_ENTRIES_MAX);
    return {
      data: {
        staff: found.name,
        date: found.date,
        total: found.entries.length,
        entries: list.map(({ reason, ...entry }) => ({ ...entry, ...compact({ material: material({ reason }) }) })),
        omitted,
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("attendance", HREF.queue, `${found.name} · ${found.date}`, { filter: "all", sessionId: input.recordId, ym: found.date.slice(0, 7) }),
      ok: true,
    };
  },

  async leave_approval_queue(input, ctx, loaders) {
    const refused = gate(input, ctx, "leave.approve", ["from", "staff", "status", "to"]);
    if (refused) return refused;
    const { from, to = from } = input;
    if ((from === undefined && to !== undefined) || (from !== undefined && (!isDateKey(from) || !isDateKey(to) || from > to))) return refuse("invalid_input");
    const range = isDateKey(from) && isDateKey(to) ? { from, to } : undefined;
    // 날짜로 묻는 것은 「누가 쉬나」 다 — 승인된 휴가가 기본.
    const status = input.status === undefined ? (range ? "approved" : "pending") : input.status;
    const staff = staffInput({ staff: input.staff });
    if (staff === null || typeof status !== "string" || !Object.hasOwn(LEAVE_GROUPS, status)) return refuse("invalid_input");
    const group = LEAVE_GROUPS[status]!;
    const found = await loaders.leaveQueue(ctx.session, { group, limit: LEAVE_REQUESTS_MAX, name: staff && "name" in staff ? staff.name : undefined, range });
    if (!found.ok) return refuse(found.error);
    if (staff && "name" in staff && found.total === 0) {
      const unknown = await unknownStaff("leave", staff.name, ctx, loaders);
      if (unknown) return unknown;
    }
    return {
      data: {
        status,
        ...range,
        total: found.total,
        requests: found.rows.map(leaveOut),
        omitted: Math.max(0, found.total - found.rows.length),
        pendingCount: found.summary.pendingCount,
        pendingDays: found.summary.pendingDays,
        peopleOnLeaveThisWeek: found.summary.approvedThisWeekCount,
        ...compact({ overBalanceName: found.summary.overBalanceName }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("leave", HREF.leave, ctx.today, { statusGroup: group }),
      ok: true,
    };
  },

  async leave_approval_request(input, ctx, loaders) {
    const refused = gate(input, ctx, "leave.approve", ["requestId"]);
    if (refused) return refused;
    if (!isUuid(input.requestId)) return refuse("invalid_input");
    const found = await loaders.leaveRequest(ctx.session, input.requestId);
    if (!found.ok) return refuse(found.error);
    const balance =
      found.balancePool === "none"
        ? { status: "not_deducted" }
        : found.balanceBefore === null || found.balanceAfter === null
          ? { status: "not_set" }
          : { after: found.balanceAfter, before: found.balanceBefore, overBalance: found.overBalance, ...compact({ overflowDays: found.overflowDays || undefined, provisional: found.baselineProvisional }) };
    return {
      data: {
        ...leaveOut(found),
        material: material({ overBalanceReason: found.overrideReason, reason: found.reason }) ?? {},
        photoCount: found.photoCount,
        balance,
        otherPendingDays: found.otherPendingDays,
        ...compact({ excludedDates: found.excludedDates.length > 0 ? found.excludedDates : undefined }),
        overlaps: found.overlaps.map((item) => compact({ ...item })),
        overlapsOmitted: found.overlapsMore,
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("leave", HREF.leave, `${found.name} · ${found.startDate}`, { requestId: input.requestId, statusGroup: "all" }),
      ok: true,
    };
  },

  async staff_leave_balances(input, ctx, loaders) {
    const refused = gate(input, ctx, "leave.approve", ["staff", "staffId"]);
    if (refused) return refused;
    const wanted = staffInput(input);
    if (wanted === null) return refuse("invalid_input");
    const found = await loaders.leaveBalances(ctx.session);
    if (!found.ok) return refuse(found.error);
    let rows = found.rows;
    if (wanted) {
      const picked = pickStaff(rows, wanted);
      if ("answer" in picked) return picked.answer.ok ? { ...picked.answer, data: { ...picked.answer.data, hourlyStaffNotListed: true } } : picked.answer;
      rows = [picked.person];
    }
    const { list, omitted } = capped(rows, LEAVE_BALANCES_MAX);
    return {
      data: { total: rows.length, staff: list.map(balanceOut), staffOmitted: omitted, hourlyStaffNotListed: true, materialNote: YURA_MATERIAL_NOTE },
      evidence: chip("leave", HREF.leave, ctx.today, { view: "balance" }),
      ok: true,
    };
  },

  async transport_claims(input, ctx, loaders) {
    const refused = gate(input, ctx, "transport.manage", ["month", "status"]);
    if (refused) return refused;
    const month = transportMonthInput(input.month, await loaders.attendanceToday(ctx.session));
    const status = input.status === undefined ? "all" : input.status;
    if (!month || typeof status !== "string" || !(CLAIM_FILTERS as readonly string[]).includes(status)) return refuse("invalid_input");
    const found = await loaders.transportMonth(ctx.session, month);
    if (!found.ok) return refuse(found.error);
    const rows = found.rows.filter((row) => status === "all" || (CLAIM_GROUPS[status] ?? [status]).includes(row.status));
    const { list, omitted } = capped(rows, TRANSPORT_CLAIMS_MAX);
    return {
      data: {
        month,
        status,
        currencyCode: found.currencyCode,
        pendingReview: found.kpi.pendingReview,
        approvedCount: found.kpi.approved,
        submittedTotal: found.kpi.submittedTotal,
        ...(found.kpi.missingReceipts === null ? {} : { missingReceipts: found.kpi.missingReceipts }),
        notSubmittedCount: found.rows.filter((row) => CLAIM_GROUPS.not_submitted!.includes(row.status)).length,
        statusCounts: compact(Object.fromEntries(CLAIM_STATUSES.map((key) => [key, found.rows.filter((row) => row.status === key).length || undefined]))),
        total: rows.length,
        claims: list.map((row) => (row.status === "none" ? { name: row.name, status: row.status } : { ...(row.itemCount === null ? {} : { itemCount: row.itemCount }), ...(row.missingReceipts === null ? {} : { missingReceipts: row.missingReceipts }), name: row.name, status: row.status, total: row.total, ...compact({ submittedAt: row.submittedAt }) })),
        claimsOmitted: omitted,
        ...compact({ readCapped: found.readCapped }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence: chip("transport", HREF.transport, month, { ym: month }),
      ok: true,
    };
  },

  async transport_claim(input, ctx, loaders) {
    const refused = gate(input, ctx, "transport.manage", ["month", "staff", "staffId"]);
    if (refused) return refused;
    const month = transportMonthInput(input.month, await loaders.attendanceToday(ctx.session));
    const wanted = staffInput(input);
    if (!month || !wanted) return refuse("invalid_input");
    // 화면의 그 달 목록에 있는 사람(지금 직원 + 그 달에 신청서가 있는 사람)에서 고른다.
    const people = await loaders.transportMonth(ctx.session, month);
    if (!people.ok) return refuse(people.error);
    const picked = pickStaff(people.rows, wanted);
    if ("answer" in picked) return picked.answer;
    const { name, staffId } = picked.person;
    const evidence = chip("transport", HREF.transport, `${name} · ${month}`, { ym: month });
    const found = await loaders.transportClaim(ctx.session, { month, staffId });
    if (!found.ok) return found.error === "not_found" ? { data: { exists: false, materialNote: YURA_MATERIAL_NOTE, month, staff: name }, evidence, ok: true } : refuse(found.error);
    const list = found.items.slice(0, TRANSPORT_ITEMS_MAX);
    return {
      data: {
        staff: name,
        month,
        exists: true,
        status: found.status,
        currencyCode: people.currencyCode,
        // 화면의 표 · 패널과 같은 합계.
        total: picked.person.total,
        itemCount: found.itemCount,
        ...(found.readCapped ? { readCapped: true } : { missingReceipts: found.items.filter((item) => item.receiptCount === 0).length }),
        items: list.map((item) => ({ amount: item.amount, date: item.date, entryMode: item.entryMode, receiptCount: item.receiptCount, ...compact({ material: material({ note: item.note, place: item.place }) }) })),
        itemsOmitted: found.itemCount - list.length,
        ...compact({ material: material({ reviewNote: SENT_BACK.includes(found.status) ? found.reviewNote : "" }), reviewedAt: found.reviewedAt, reviewerName: found.reviewerName, submittedAt: found.submittedAt }),
        materialNote: YURA_MATERIAL_NOTE,
      },
      evidence,
      ok: true,
    };
  },
} satisfies Record<string, YuraTool["run"]>;

const READ = { outside: "none", risk: "read", secretOutput: false } as const;
/** 도구의 문 — 화면과 같은 권한. 최종 판정은 로더가 DB 로 한다. */
const DB_GATE = { capabilityMode: "all", permissionSource: "db" } as const;
const object = (properties: Record<string, unknown>, required?: string[]): YuraTool["input_schema"] => ({ additionalProperties: false, properties, ...(required ? { required } : {}), type: "object" });
const MONTH = { description: "YYYY-MM. Default: this month.", type: "string" };
const STAFF = { description: "Staff member's name.", type: "string" };
const STAFF_ID = { description: "staffId from a staffAmbiguous answer, instead of staff.", type: "string" };
const WHO = "staffAmbiguous: several people match, so ask which one and call again with that candidate's staffId. staffNotFound: offer the listed names, never guess.";

const ROSTER_TOOLS: readonly YuraTool[] = [
  {
    description: `Who clocked in on one day (default today, up to 90 days back), one row per person as on the attendance roster screen: status working / on_break / done / needs_review / void, clock-in and clock-out time, site. noClockOut = that person has a record that day with no clock-out: normal while working today (isToday); on a past day it is likely forgotten, but someone who clocked in the day before today may still be working past midnight, so do not call it forgotten for sure. Leave date empty for today: the attendance day can differ from the date in <context>. noClockOutCount covers everyone; people lists up to ${ROSTER_PEOPLE_MAX} (peopleOmitted = the rest). It lists only people who clocked in; it cannot tell who was supposed to work. lateMinutes appears only when a start time is known (0 = on time); when it is missing, or tracksLateness is false, say lateness is not known. readCapped = too many records, so counts may be low. No pay.`,
    input_schema: object({ date: { description: "YYYY-MM-DD. Default: today.", type: "string" } }),
    name: "staff_attendance_roster",
    action: "src/lib/attendance-roster.ts#getAttendanceRoster",
    capability: ["admin_web.access"],
    guard: "loader",
    permissionSource: "session",
    ...READ,
    run: RUN.staff_attendance_roster,
  },
];

const ATTENDANCE_TOOLS: readonly YuraTool[] = [
  {
    description: `What needs handling in staff attendance: needsReview = records of the month waiting for review (records without an open correction request, as in the review list), noClockOutCount / noClockOutRecords = records of the month with no clock-out, counted separately whatever their review state (today's open ones excluded; one from yesterday may be a shift past midnight), pendingCorrections = correction requests not decided yet (all months). Lists show up to ${REVIEW_RECORDS_MAX} (…Omitted = the rest). recordId can be passed to attendance_record_history; never show it.`,
    input_schema: object({ month: MONTH }),
    name: "attendance_review_overview",
    action: "src/lib/attendance-review.ts#getAttendanceReviewQueue",
    capability: ["attendance.manage", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    run: RUN.attendance_review_overview,
  },
  {
    description: `One staff member's attendance for a month as on their screen: workedDays (days with any record), finishedRecords, issueRecords, workedTime (HH:MM worked in records with a clock-out, breaks taken out; ones waiting for review included, void ones not) and each record, newest first, with clock-in / out, worked, breaks, site and issue (clockout_missing / correction_pending / abnormal / incomplete). inProgress = working right now, not an issue; an open record from yesterday may also be a shift still going past midnight, so do not call it forgotten for sure. recognizedTime = the counted hours the screen shows, which can be less than workedTime: recognizedTimeStatus partial = only some records are counted, none = no such hours, or not recognized yet (never say 0 hours, never guess why). For hours worked use workedTime. Only current staff. No pay amounts. ${WHO}`,
    input_schema: object({ month: MONTH, staff: STAFF, staffId: STAFF_ID }),
    name: "staff_attendance_month",
    action: "src/lib/admin-attendance.ts#getAdminStaffDetail",
    capability: ["attendance.manage", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    run: RUN.staff_attendance_month,
  },
  {
    description: `Attendance correction requests waiting for a decision (requested / in_review), newest first, all months: who, work date, reason, changes from → to, photo count. total = all of them; up to ${CORRECTIONS_MAX} are listed (omitted = the rest). staff filters by name (people with the same name are listed together). requestId gives one. Decided requests are not here. You cannot approve or reject; point to the screen. staffNotFound: nobody by that name; never say they have 0 requests.`,
    input_schema: object({ requestId: { description: "requestId from an earlier answer.", type: "string" }, staff: STAFF }),
    name: "attendance_correction_requests",
    action: "src/lib/admin-attendance.ts#getAdminAttendanceCorrections",
    capability: ["attendance.manage", "admin_web.access"],
    guard: "in-lib",
    ...DB_GATE,
    ...READ,
    run: RUN.attendance_correction_requests,
  },
  {
    description: `Change history of one attendance record, newest first: what was done, when, by whom, why, and each value from → to. Needs a recordId from another attendance answer. entries empty = no recorded changes; do not say it was never changed.`,
    input_schema: object({ recordId: { description: "recordId from an earlier answer.", type: "string" } }, ["recordId"]),
    name: "attendance_record_history",
    action: "src/app/admin/attendance/actions.ts#loadSessionAuditTrail",
    capability: ["attendance.manage", "admin_web.access"],
    guard: "in-action",
    ...DB_GATE,
    ...READ,
    run: RUN.attendance_record_history,
  },
];

const LEAVE_TRANSPORT_TOOLS: readonly YuraTool[] = [
  {
    description: `Staff leave requests as on the leave approval screen, newest first (default: pending). For who is off give from / to: leave overlapping those days, by start date (default: approved). total covers the filter; up to ${LEAVE_REQUESTS_MAX} are listed (omitted = the rest; if above 0, do not say the list is everyone). pendingCount / pendingDays always cover all waiting requests. peopleOnLeaveThisWeek = people with approved leave this week, Monday to Sunday. overBalanceName = one person whose waiting request exceeds their balance or whose balance is not set. deductsFrom: base = paid leave days, bonus = special leave, none = nothing deducted. staff filters by name (then or now); staffNotFound: nobody by that name, never say 0 requests. You cannot approve or reject.`,
    input_schema: object({ from: { description: "YYYY-MM-DD, first day.", type: "string" }, staff: STAFF, status: { enum: Object.keys(LEAVE_GROUPS), type: "string" }, to: { description: "YYYY-MM-DD, last day. Default: from.", type: "string" } }),
    name: "leave_approval_queue",
    action: "src/lib/annual-leave-approvals-server.ts#getAdminLeaveQueue",
    capability: ["leave.approve", "admin_web.access"],
    guard: "in-lib",
    ...DB_GATE,
    ...READ,
    run: RUN.leave_approval_queue,
  },
  {
    description: `One leave request in full: dates, reason, balance before and after approving it (overBalance = it exceeds the balance; not_set = no balance yet, never say 0; not_deducted), otherPendingDays, and overlaps = other leave in the same period (sameApplicant = this person's own other request).`,
    input_schema: object({ requestId: { description: "requestId from leave_approval_queue.", type: "string" } }, ["requestId"]),
    name: "leave_approval_request",
    action: "src/lib/annual-leave-approvals-server.ts#getAdminLeaveApprovalDetail",
    capability: ["leave.approve", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    run: RUN.leave_approval_request,
  },
  {
    description: `Paid leave days left per staff member (remaining = granted − used; can be negative), expiringSoon, nextGrant. status not_set = no balance yet; say that, never "0 days". Hourly staff are not in this list, so a missing name may be hourly. Up to ${LEAVE_BALANCES_MAX} people (staffOmitted = the rest). ${WHO}`,
    input_schema: object({ staff: STAFF, staffId: STAFF_ID }),
    name: "staff_leave_balances",
    action: "src/lib/annual-leave-admin-server.ts#listAdminLeaveBalances",
    capability: ["leave.approve", "admin_web.access"],
    guard: "loader",
    ...DB_GATE,
    ...READ,
    run: RUN.staff_leave_balances,
  },
  {
    description: `Staff transport expense claims for a month. pendingReview = waiting for a check (submitted + reviewing); submittedTotal = submitted + reviewing + approved, in currencyCode; missingReceipts = items with no receipt. status none = no claim, draft = not handed in yet. Filters: waiting = submitted + reviewing, not_submitted = none + draft (who has not handed it in). readCapped = too many items to count, so item and receipt numbers are left out; say they are not known. Up to ${TRANSPORT_CLAIMS_MAX} people (claimsOmitted = the rest).`,
    input_schema: object({ month: MONTH, status: { enum: CLAIM_FILTERS, type: "string" } }),
    name: "transport_claims",
    action: "src/lib/admin-attendance.ts#getAdminAttendanceTransport",
    capability: ["transport.manage", "admin_web.access"],
    guard: "in-lib",
    ...DB_GATE,
    ...READ,
    run: RUN.transport_claims,
  },
  {
    description: `One staff member's transport claim for a month: status, total in currencyCode, items (up to ${TRANSPORT_ITEMS_MAX}; itemsOmitted = the rest) with receipt counts. readCapped = missing receipts not known. exists false = no claim that month.`,
    input_schema: object({ month: MONTH, staff: STAFF, staffId: STAFF_ID }),
    name: "transport_claim",
    action: "src/app/admin/attendance/actions.ts#loadAdminTransportDetail",
    capability: ["transport.manage", "admin_web.access"],
    guard: "in-action",
    ...DB_GATE,
    ...READ,
    limitHandled: "로더가 영수증 서명 주소 · 신청서 원본 줄을 버리고 장수만 넘긴다",
    secretOutput: true,
    run: RUN.transport_claim,
  },
];

/** 손님의 말은 직원 일이 아니다(「손님이 교통비를 물어봤어」). */
const NOT_GUEST = { en: ["guest"], ja: ["ゲスト", "お客"], ko: ["손님", "게스트", "고객"] } as const;
/** 「승인할 것」 「정정」 은 다른 일에도 쓴다 — 제안 · AI 답변 · 요금 · 예약 · 주문 이야기면 거르되, 근태 · 연차 · 교통비라고 밝힌 질문은 거르지 않는다. */
const NOT_STAFF_REQUEST = {
  unless: {
    en: ["attendance", "leave request", "leave balance", "leave day", "paid leave", "annual leave", "on leave", "transport claim", "transport expense", "transport cost"],
    ja: ["勤怠", "有給", "有休", "年休", "半休", "休暇", "交通費"],
    ko: ["근태", "연차", "반차", "휴가", "교통비"],
  },
  words: {
    en: ["suggestion", "ai repl", "ai answer", "price", "pricing", "room rate", "booking", "reservation", "occupancy", "orders"],
    ja: ["提案", "返信", "回答", "料金", "予約", "稼働率", "注文", "休暇シーズン"],
    ko: ["제안", "답변", "답장", "요금", "예약", "휴가철", "주문"],
  },
} as const;

/** 「체크아웃 몇 명 나왔어?」 는 출근이 아니다. 직원 · 출근 · 청소를 말하면 근태다. */
const NOT_ROSTER = {
  unless: {
    en: ["staff", "employee", "clock", "shift", "attendance", "working", "cleaning"],
    ja: ["スタッフ", "従業員", "出勤", "退勤", "勤務", "打刻", "清掃"],
    ko: ["직원", "스태프", "알바", "출근", "퇴근", "근무", "일하고", "청소"],
  },
  words: {
    en: ["booking", "reservation", "check-in", "check in", "checkin", "check-out", "check out", "checkout"],
    ja: ["予約", "チェックイン", "チェックアウト", "宿泊"],
    ko: ["예약", "체크인", "체크아웃", "퇴실", "입실", "숙박", "투숙"],
  },
} as const;
export const YURA_ATTENDANCE_ROSTER_BUNDLE: YuraBundle = {
  allCapability: ["admin_web.access"],
  anyCapability: ["admin_web.access"],
  defaultLevel: "read",
  excludeKeywords: NOT_GUEST,
  key: "attendance_roster",
  keywords: {
    en: ["who is clocked", "who's clocked", "who clocked", "who has clocked", "anyone clocked", "who is working", "who's working", "who is on break", "who's on break", "who is late", "who was late", "attendance roster"],
    ja: ["誰が出勤", "出勤者", "出勤している人", "出勤してる人", "出勤した人", "誰が働いて", "勤務中の人", "休憩中の人", "遅刻した人"],
    ko: ["누가 출근", "출근한 사람", "출근한 직원", "출근자", "누가 일하고", "근무 중인 사람", "근무 중인 직원", "일하고 있는 사람", "쉬는 중인 사람", "휴게 중인", "지각한 사람", "누가 지각", "안 찍은 사람", "안 찍은 직원"],
  },
  // 「나 퇴근 안 찍었나?」 는 본인 묶음의 일이다.
  keywordsWhenNotSelf: {
    en: ["clocked in", "clock in yet", "clock out", "forgot to clock", "staff worked", "employees worked", "people worked", "didn't clock", "did not clock", "hasn't clocked", "haven't clocked", "not clocked out"],
    ja: ["出勤した", "出勤してる", "出勤している", "人出勤", "人働いた", "名働いた", "人来てる", "名来てる", "打刻していない", "打刻してない", "打刻漏れ", "退勤していない", "退勤してない", "退勤した"],
    ko: ["출근했", "출근 했", "명 출근", "명이 출근", "명 나왔", "명이 나왔", "명 일했", "명이 일했", "퇴근 안", "퇴근 못", "퇴근 누락", "퇴근 찍", "퇴근했"],
  },
  screens: ["/admin/attendance/roster"],
  softExclude: NOT_ROSTER,
  summary: "Everyone's clock-ins for a day: who is working, on break, finished, or has no clock-out",
  surfaces: ["admin", "mobile"],
  tools: ROSTER_TOOLS,
};

export const YURA_ATTENDANCE_ADMIN_BUNDLE: YuraBundle = {
  allCapability: ["attendance.manage", "admin_web.access"],
  anyCapability: ["attendance.manage"],
  defaultLevel: "read",
  excludeKeywords: NOT_GUEST,
  softExclude: NOT_STAFF_REQUEST,
  key: "attendance_admin",
  keywords: { en: ["staff attendance", "attendance review"], ja: ["勤怠確認", "勤怠の確認"], ko: ["근태 검토", "직원 근태", "직원들 근태"] },
  keywordsWhenNotSelf: {
    en: ["attendance", "correction request", "time correction", "to approve", "pending approval", "waiting for approval"],
    ja: ["勤怠", "修正申請", "承認待ち", "承認する", "何日働", "何時間働"],
    ko: ["근태", "근무 기록", "정정", "검토 필요", "승인할", "승인 대기", "결재할", "며칠 일했", "몇 시간 일했"],
  },
  screens: ["/admin/attendance/queue", "/admin/attendance/staff"],
  summary: "Staff attendance management: records to review, one staff member's month, correction requests waiting, change history of a record",
  surfaces: ["admin"],
  tools: ATTENDANCE_TOOLS,
};

export const YURA_LEAVE_TRANSPORT_ADMIN_BUNDLE: YuraBundle = {
  allCapability: ["admin_web.access"],
  anyCapability: ["leave.approve", "transport.manage"],
  defaultLevel: "read",
  excludeKeywords: NOT_GUEST,
  softExclude: NOT_STAFF_REQUEST,
  key: "leave_transport_admin",
  keywords: { en: ["staff leave", "leave approval"], ja: ["休暇承認", "有給の承認"], ko: ["연차 승인", "휴가 승인", "교통비 검토"] },
  keywordsWhenNotSelf: {
    en: ["paid leave", "annual leave", "leave request", "leave balance", "leave days", "on leave", "who is off", "who's off", "staff are off", "employees are off", "people are off", "transport claim", "transport expense", "transport cost", "to approve", "pending approval", "waiting for approval"],
    ja: ["有給", "さんの有給", "有休", "年休", "半休", "休暇", "休暇申請", "休みの人", "休みのスタッフ", "誰が休み", "何人休み", "何名休み", "交通費", "承認待ち", "承認する"],
    ko: ["연차", "반차", "휴가", "누가 쉬어", "명 쉬어", "명이 쉬어", "교통비", "승인할", "승인 대기", "결재할"],
  },
  screens: ["/admin/attendance/leave", "/admin/attendance/transport"],
  summary: "Staff leave requests waiting for approval, leave days left per staff member, and staff transport expense claims to check",
  surfaces: ["admin"],
  tools: LEAVE_TRANSPORT_TOOLS,
};
