// 연차 — 승인 검토 대기열(Phase 2, 2단계). 관리자/승인자 범위: 모든 쿼리/쓰기가
// service-role 클라이언트로 실행되며 현재 조직 id 로 필터링된다. 승인 권한은
// 여기서 서버 측으로 검증한다(플랫폼 관리자, 또는 null 이 아닌
// `leave_approver_role` 이 있는 활성 조직 멤버십) — SQL `is_leave_approver()` 헬퍼는 인증 컨텍스트가 필요해 쓰지
// 않는다(이 service-role 경로에서는). 본인 범위 신청 제출은 annual-leave-requests-server.ts 에 있다.
// 참고: 마이그레이션 202607060002 와 docs/product/26-annual-leave-workflow.md.

import "server-only";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { readActiveOperatorIds } from "@/lib/platform-operator-flags";
import { memberCapabilities } from "@/lib/capabilities-server";
import { escapeIlikeFragment } from "@/lib/guest-search";
import { leaveApprovalRoute, soleAdminResultToError } from "@/lib/leave-sole-admin";
import type { AppSession } from "@/lib/session";
import {
  computeAnnualLeaveSummary,
  leaveSpansOverlap,
  tokyoToday,
  type LeaveSpan,
  type LeaveUsage,
  leaveUsagesFromRows,
} from "@/lib/annual-leave";
import {
  getAnnualLeaveBaseline,
  isLeaveHourlyOn,
  isMissingFunctionError,
  selectAllPages,
  sumApprovedLeaveUsage,
  getAnnualLeaveBaselinesForUsers,
  listApprovedLeaveRowsForUsers,
} from "@/lib/annual-leave-server";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export type LeaveType = "annual" | "paid" | "special" | "other";
export type LeaveDurationUnit = "full" | "am" | "pm";
export type LeaveStatus = "requested" | "approved" | "rejected" | "cancelled";
export type LeaveStatusGroup = "pending" | "approved" | "rejectedCancelled" | "all";

export type LeaveQueueItem = {
  id: string;
  applicantName: string;
  applicantRole: string | null;
  /** 0-J J-D7 — 활성 플랫폼 운영자면 역할 글자 대신 「개발자」(표시만). */
  applicantIsDeveloper: boolean;
  avatarInitial: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  durationUnit: LeaveDurationUnit;
  daysCount: number;
  reason: string;
  submittedAt: string | null;
  status: LeaveStatus;
};

export type LeaveQueueSummary = {
  pendingCount: number;
  pendingDays: number;
  approvedThisWeekCount: number;
  balanceWarningName: string | null;
};

export type LeaveOverlap = {
  applicantName: string;
  avatarInitial: string;
  startDate: string;
  endDate: string;
  durationUnit: LeaveDurationUnit;
  status: LeaveStatus;
};

export type LeaveApprovalDetail = LeaveQueueItem & {
  emergencyContact: string;
  imageUrls: string[];
  balancePool: "paid" | "special" | "none";
  /** 이 신청을 뺀, 같은 사람의 다른 승인된 휴가만 반영한 잔여(2026-11-11 — 승인된 신청은 두 번 빠지지 않는다). */
  balanceBefore: number | null;
  /** 이 신청까지 반영한 잔여. 사용일 기준이라 `balanceBefore - daysCount` 와 다를 수 있다(그날 소멸 · 새 부여). */
  balanceAfter: number | null;
  /** 승인하면 잔여를 넘는다(사용일에 쓸 수 있는 묶음이 모자람). 이때 승인에는 사유가 필요하다(M7). */
  overBalance: boolean;
  /** 승인하면 잔여를 넘는 일수(0 = 안 넘침). 화면 경고는 이 값만 그린다(2026-11-11). */
  overflowDays: number;
  /** 같은 풀에서 아직 대기 중인 이 사람의 다른 신청 일수 — 잔여에서 빼지 않고 따로 보여 준다. */
  otherPendingDays: number;
  /** 기준 잔여가 아직 결재자 확인 전(M11). */
  baselineProvisional: boolean;
  /** 승인 때 남긴 잔여 초과 사유(승인된 신청만). */
  balanceOverrideReason: string | null;
  /** 원래 휴무라 뺀 날짜(안 A, 2026-11-11). 결재자가 확인한다 — 화면 표시는 2차. */
  excludedDates: string[];
  overlaps: LeaveOverlap[];
  /** 'mobile' | 'admin' | 'admin_proxy' — 이 칸이 생기기 전 신청은 null. */
  submittedVia: string | null;
};

type RequestRow = {
  id: string;
  user_id: string;
  applicant_name: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  duration_unit: string;
  days_count: number;
  reason: string;
  emergency_contact: string;
  image_urls: string[];
  status: string;
  submitted_at: string | null;
  created_at: string;
};

const QUEUE_COLUMNS =
  "id, user_id, applicant_name, leave_type, start_date, end_date, duration_unit, days_count, reason, emergency_contact, image_urls, status, submitted_at, created_at";

function avatarInitialOf(name: string): string {
  return Array.from(name)[0] ?? "?";
}

function statusesForGroup(group: LeaveStatusGroup): LeaveStatus[] {
  switch (group) {
    case "pending":
      return ["requested"];
    case "approved":
      return ["approved"];
    case "rejectedCancelled":
      return ["rejected", "cancelled"];
    case "all":
      return ["requested", "approved", "rejected", "cancelled"];
  }
}

async function getLeaveApproverRole(
  service: Service,
  organizationId: string,
  userId: string,
): Promise<{ isApprover: boolean; approverRole: null }> {
  // 0-G G1: 운영자도 따로 열지 않는다 — 그 회사 멤버십 + `leave.approve`(운영자 + 그 회사 활성 멤버면 `memberCapabilities` 가 모든 키를 준다, G2).
  // 결재 권한은 권한 키 `leave.approve`(단계로 받음, 0-J J3). 예전 표시 `memberships.leave_approver_role` 은 권한을 주지 않는다.
  // `approved_role` 은 0-J J3c 부터 **쓰지 않는다(null)** — 예전엔 누가 승인해도 「전무」를 적어 휴가계에 특정 사람 도장을 찍었다.
  // 휴가계 「承認」 도장은 `approved_by_user_id`(실제 승인자) 이름으로 그린다(`leaveStampChar`, src/lib/leave-document-stamp.ts).
  if (!(await memberCapabilities(organizationId, userId)).includes("leave.approve")) {
    return { isApprover: false, approverRole: null };
  }
  return { isApprover: true, approverRole: null };
}

/** 공개 승인자 확인(`leave.approve`).
 *  승인자 전용 콘솔 뒤에 있는 관리 쓰기(잔여 수정, 승인자 토글)를 막는 데 쓰지만
 *  서버에서 다시 검증해야 한다. */
export async function isSessionLeaveApprover(session: AppSession): Promise<boolean> {
  const service = getSupabaseServiceClient();
  const { isApprover } = await getLeaveApproverRole(service, session.organization.id, session.user.id);
  return isApprover;
}

function toQueueItem(row: RequestRow, who: ApplicantDisplay): LeaveQueueItem {
  return {
    id: row.id,
    applicantName: row.applicant_name,
    applicantRole: who.roleByUser.get(row.user_id) ?? null,
    applicantIsDeveloper: who.operatorIds.has(row.user_id),
    avatarInitial: avatarInitialOf(row.applicant_name),
    leaveType: row.leave_type as LeaveType,
    startDate: row.start_date,
    endDate: row.end_date,
    durationUnit: row.duration_unit as LeaveDurationUnit,
    daysCount: Number(row.days_count),
    reason: row.reason,
    submittedAt: row.submitted_at,
    status: row.status as LeaveStatus,
  };
}

type ApplicantDisplay = { roleByUser: Map<string, string>; operatorIds: Set<string> };

async function rolesByUser(
  service: Service,
  organizationId: string,
  userIds: string[],
): Promise<ApplicantDisplay> {
  const map = new Map<string, string>();
  if (userIds.length === 0) return { roleByUser: map, operatorIds: new Set() };
  const ids = Array.from(new Set(userIds));
  const [{ data }, operatorIds] = await Promise.all([
    service.from("memberships").select("user_id, role").eq("organization_id", organizationId).in("user_id", ids),
    readActiveOperatorIds(service, ids),
  ]);
  const rows = (data ?? []) as { user_id: string; role: string }[];
  // 화면 표시용(연차 큐의 역할 글자) — 멤버십 역할 + 활성 운영자면 「개발자」(0-J J-D7, 글자만).
  rows.forEach((r) => map.set(r.user_id, r.role));
  return { roleByUser: map, operatorIds };
}

/** `today`(YYYY-MM-DD)가 속한 도쿄 주(월–일), 양끝 포함 날짜 문자열로 반환. */
function tokyoWeekRange(today: string): { weekStart: string; weekEnd: string } {
  const [y, m, d] = today.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  const dow = base.getUTCDay(); // 0=일..6=토
  const daysSinceMonday = (dow + 6) % 7;
  const start = new Date(base);
  start.setUTCDate(start.getUTCDate() - daysSinceMonday);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return {
    weekStart: start.toISOString().slice(0, 10),
    weekEnd: end.toISOString().slice(0, 10),
  };
}

/**
 * 한 신청의 잔여 영향 — **모바일 잔여 화면과 같은 계산**(`getMyAnnualLeaveSummary` 와 같은 기준 · 사용 읽기 +
 * `computeAnnualLeaveSummary`)으로, 이 신청을 뺀 잔여(before)와
 * 넣은 잔여(after), 그리고 넘는지(over)를 낸다(2026-11-11, M7). 넘는지는 사용일 기준이다 — 그날 이미 소멸한 묶음은
 * 못 쓰고, 그날 들어온 새 부여는 쓴다. 기준 잔여가 없으면 null(입사 6개월 미도달 / 미설정).
 *
 * 계산을 여기에 다시 인라인하지 말 것: 승인 화면 · 승인 판정 · 신청자 화면이 같은 숫자를 보여 주려면
 * 하나의 코드 경로를 공유해야 한다(2026-08-03 에 승인 화면만 총 부여량을 보여 잔여 초과가 조용히 승인됐다).
 */
async function poolImpactFor(
  service: Service,
  organizationId: string,
  userId: string,
  pool: "paid" | "special",
  request: { id: string; startDate: string; daysCount: number },
  /** 이미 읽은 기준 잔여(승인 경로) — 주면 다시 읽지 않는다. 빼면 여기서 읽는다. */
  preloadedBaseline?: Awaited<ReturnType<typeof getAnnualLeaveBaseline>>,
): Promise<{
  before: number;
  after: number;
  over: boolean;
  overflowDays: number;
  provisional: boolean;
  approvedUsedDays: number;
} | null> {
  const [baseline, approved] = await Promise.all([
    preloadedBaseline !== undefined ? preloadedBaseline : getAnnualLeaveBaseline(service, organizationId, userId),
    sumApprovedLeaveUsage(service, organizationId, userId, { excludeRequestId: request.id }),
  ]);
  return impactFromData(baseline, approved, pool, request);
}

/** `poolImpactFor` 의 계산 부분(읽기 없음) — 결재 큐 요약이 한 번에 읽은 값으로 같은 계산을 한다. */
function impactFromData(
  baseline: Awaited<ReturnType<typeof getAnnualLeaveBaseline>>,
  approved: { base: number; bonus: number; usages: LeaveUsage[] },
  pool: "paid" | "special",
  request: { id: string; startDate: string; daysCount: number },
): {
  before: number;
  after: number;
  over: boolean;
  overflowDays: number;
  provisional: boolean;
  approvedUsedDays: number;
} | null {
  if (!baseline) return null;
  const common = {
    hireDate: baseline.hireDate,
    baselineDate: baseline.baselineDate,
    baselineAmount: baseline.baseAmount,
    bonusBaselineAmount: baseline.bonusAmount,
    asOf: tokyoToday(),
  };
  const usage: LeaveUsage = { date: request.startDate, days: request.daysCount, pool: pool === "paid" ? "base" : "bonus" };
  const before = computeAnnualLeaveSummary({ ...common, usages: approved.usages });
  const after = computeAnnualLeaveSummary({ ...common, usages: [...approved.usages, usage] });
  const isPaid = pool === "paid";
  // 이 신청 때문에 새로 넘치는 일수 — 승인 판정(over)과 결재 화면 경고가 같은 값을 쓴다.
  const overflowDays = isPaid ? after.baseOverflow - before.baseOverflow : after.bonusOverflow - before.bonusOverflow;
  return {
    before: isPaid ? before.baseRemaining : before.bonusRemaining,
    after: isPaid ? after.baseRemaining : after.bonusRemaining,
    over: overflowDays > 0,
    overflowDays: Math.max(0, overflowDays),
    provisional: baseline.provisional,
    approvedUsedDays: approved.base + approved.bonus,
  };
}

function poolForType(leaveType: LeaveType): "paid" | "special" | "none" {
  if (leaveType === "paid") return "paid";
  if (leaveType === "special") return "special";
  return "none";
}

async function buildSummary(
  service: Service,
  organizationId: string,
): Promise<LeaveQueueSummary> {
  const today = tokyoToday();
  const { weekStart, weekEnd } = tokyoWeekRange(today);

  const [pending, approvedData] = await Promise.all([
    selectAllPages<{
      id: string;
      user_id: string;
      applicant_name: string;
      leave_type: string;
      days_count: number;
      start_date: string;
    }>("annual_leave_requests.pending", (from, to) =>
      service
        .from("annual_leave_requests")
        .select("id, user_id, applicant_name, leave_type, days_count, start_date")
        .eq("organization_id", organizationId)
        .eq("status", "requested")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    selectAllPages<{ user_id: string }>("annual_leave_requests.week", (from, to) =>
      service
        .from("annual_leave_requests")
        .select("id, user_id")
        .eq("organization_id", organizationId)
        .eq("status", "approved")
        .lte("start_date", weekEnd)
        .gte("end_date", weekStart)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  const pendingCount = pending.length;
  const pendingDays = pending.reduce((sum, r) => sum + Number(r.days_count), 0);

  const approvedThisWeekCount = new Set(approvedData.map((r) => r.user_id)).size;

  // 잔여가 걸린 대기 건의 사람들 기준 잔여 · 승인 기록을 한 번에 읽고 메모리에서 계산한다(2026-11-11 — 예전엔 건마다 두 번씩 읽었다).
  const poolRows = pending.filter((r) => poolForType(r.leave_type as LeaveType) !== "none");
  const poolUserIds = poolRows.map((r) => r.user_id);
  const [baselines, approvedRows] = await Promise.all([
    getAnnualLeaveBaselinesForUsers(service, organizationId, poolUserIds),
    listApprovedLeaveRowsForUsers(service, organizationId, poolUserIds),
  ]);
  let balanceWarningName: string | null = null;
  for (const r of poolRows) {
    const pool = poolForType(r.leave_type as LeaveType) as "paid" | "special";
    const usages = leaveUsagesFromRows(approvedRows.filter((a) => a.user_id === r.user_id && a.id !== r.id));
    const approved = {
      base: usages.filter((u) => u.pool === "base").reduce((sum, u) => sum + u.days, 0),
      bonus: usages.filter((u) => u.pool === "bonus").reduce((sum, u) => sum + u.days, 0),
      usages,
    };
    const impact = impactFromData(baselines.get(r.user_id) ?? null, approved, pool, {
      id: r.id,
      startDate: r.start_date,
      daysCount: Number(r.days_count),
    });
    // 기준 없음(입사 6개월 미도달 / 미설정) 또는 승인하면 잔여를 넘는 신청.
    if (!impact || impact.over) {
      balanceWarningName = r.applicant_name;
      break;
    }
  }

  return { pendingCount, pendingDays, approvedThisWeekCount, balanceWarningName };
}

export async function getAdminLeaveQueue(
  session: AppSession,
  opts: { statusGroup: LeaveStatusGroup; type?: LeaveType | "all"; search?: string },
): Promise<{ isApprover: boolean; items: LeaveQueueItem[]; summary: LeaveQueueSummary }> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  const { isApprover } = await getLeaveApproverRole(service, organizationId, session.user.id);
  if (!isApprover) {
    return {
      isApprover: false,
      items: [],
      summary: { pendingCount: 0, pendingDays: 0, approvedThisWeekCount: 0, balanceWarningName: null },
    };
  }

  // 1,000행 상한을 넘겨 끝까지 읽는다(2026-11-11, M14) — 정렬 끝에 id 를 붙여 쪽이 흔들리지 않게.
  const rows = await selectAllPages<RequestRow>("annual_leave_requests.queue", (from, to) => {
    let query = service
      .from("annual_leave_requests")
      .select(QUEUE_COLUMNS)
      .eq("organization_id", organizationId)
      .in("status", statusesForGroup(opts.statusGroup));
    if (opts.type && opts.type !== "all") {
      query = query.eq("leave_type", opts.type);
    }
    if (opts.search && opts.search.trim().length > 0) {
      const safe = escapeIlikeFragment(opts.search).trim();
      if (safe.length > 0) {
        const term = `%${safe}%`;
        query = query.or(`applicant_name.ilike.${term},reason.ilike.${term}`);
      }
    }
    return query
      .order("submitted_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
  });
  const roleByUser = await rolesByUser(service, organizationId, rows.map((r) => r.user_id));
  const items = rows.map((r) => toQueueItem(r, roleByUser));

  const summary = await buildSummary(service, organizationId);

  return { isApprover: true, items, summary };
}

export async function getAdminLeaveApprovalDetail(
  session: AppSession,
  requestId: string,
): Promise<LeaveApprovalDetail | null> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  const { isApprover } = await getLeaveApproverRole(service, organizationId, session.user.id);
  if (!isApprover) return null;

  const { data, error: rowError } = await service
    .from("annual_leave_requests")
    // `*` — 새 칸(submitted_via · excluded_dates)이 아직 없는 DB 에서도 읽힌다(코드 먼저 배포).
    .select("*")
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .not("status", "eq", "draft")
    .maybeSingle();
  if (rowError) throw new Error(`annual leave detail read failed: ${rowError.message}`);
  const row = data as unknown as
    | (RequestRow & {
        submitted_via?: string | null;
        balance_override_reason?: string | null;
        excluded_dates?: string[] | null;
      })
    | null;
  if (!row) return null;

  const roleByUser = await rolesByUser(service, organizationId, [row.user_id]);
  const item = toQueueItem(row, roleByUser);

  const balancePool = poolForType(item.leaveType);
  let balanceBefore: number | null = null;
  let balanceAfter: number | null = null;
  let overBalance = false;
  let overflowDays = 0;
  let baselineProvisional = false;
  let otherPendingDays = 0;
  if (balancePool !== "none") {
    // 이 신청을 빼고 계산한다 — 이미 승인된 신청을 열면 예전에는 잔여에서 두 번 빠졌다(2026-11-11).
    const impact = await poolImpactFor(service, organizationId, row.user_id, balancePool, {
      id: row.id,
      startDate: row.start_date,
      daysCount: item.daysCount,
    });
    if (impact) {
      balanceBefore = impact.before;
      balanceAfter = impact.after;
      overBalance = impact.over;
      overflowDays = impact.overflowDays;
      baselineProvisional = impact.provisional;
    }
    const pendingRows = await selectAllPages<{ id: string; days_count: number }>(
      "annual_leave_requests.pending_same_user",
      (from, to) =>
        service
          .from("annual_leave_requests")
          .select("id, days_count")
          .eq("organization_id", organizationId)
          .eq("user_id", row.user_id)
          .eq("status", "requested")
          .eq("leave_type", item.leaveType)
          .order("id", { ascending: true })
          .range(from, to),
    );
    otherPendingDays = pendingRows.filter((r) => r.id !== row.id).reduce((sum, r) => sum + Number(r.days_count), 0);
  }

  const { data: overlapData } = await service
    .from("annual_leave_requests")
    .select("applicant_name, start_date, end_date, duration_unit, status")
    .eq("organization_id", organizationId)
    .neq("id", requestId)
    .in("status", ["requested", "approved"])
    .lte("start_date", row.end_date)
    .gte("end_date", row.start_date)
    .order("start_date", { ascending: true })
    .limit(10);

  const overlaps: LeaveOverlap[] = (
    (overlapData ?? []) as {
      applicant_name: string;
      start_date: string;
      end_date: string;
      duration_unit: string;
      status: string;
    }[]
  ).map((o) => ({
    applicantName: o.applicant_name,
    avatarInitial: avatarInitialOf(o.applicant_name),
    startDate: o.start_date,
    endDate: o.end_date,
    durationUnit: o.duration_unit as LeaveDurationUnit,
    status: o.status as LeaveStatus,
  }));

  return {
    ...item,
    emergencyContact: row.emergency_contact,
    imageUrls: row.image_urls,
    balancePool,
    balanceBefore,
    balanceAfter,
    overBalance,
    overflowDays,
    otherPendingDays,
    baselineProvisional,
    balanceOverrideReason: row.balance_override_reason ?? null,
    excludedDates: row.excluded_dates ?? [],
    overlaps,
    submittedVia: row.submitted_via ?? null,
  };
}

/**
 * 승인 함수(`approve_annual_leave_request_atomic`)가 아직 없는 DB 용 예전 승인 경로 — 코드가 마이그레이션보다 먼저
 * 배포돼도 승인이 멈추지 않게(2026-11-11 배포 순서). 같은 사람 잠금이 없어 동시 승인 경합은 막지 못한다
 * (마이그레이션 뒤에는 이 경로를 타지 않는다). 겹침 · 상태 조건 · 문서 번호(숫자 기준 최대 + 1)는 지킨다.
 */
async function legacyApproveWithoutRpc(
  service: Service,
  organizationId: string,
  requestId: string,
  row: { user_id: string; start_date: string; end_date: string; duration_unit: string },
  actor: { userId: string; approverRole: string | null },
  overrideReason: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const span: LeaveSpan = {
    startDate: row.start_date,
    endDate: row.end_date,
    durationUnit: row.duration_unit as LeaveSpan["durationUnit"],
  };
  const { data: sameUserApproved, error: overlapError } = await service
    .from("annual_leave_requests")
    .select("id, start_date, end_date, duration_unit")
    .eq("organization_id", organizationId)
    .eq("user_id", row.user_id)
    .eq("status", "approved")
    .lte("start_date", row.end_date)
    .gte("end_date", row.start_date);
  if (overlapError) return { ok: false, error: "approve_failed" };
  const clash = ((sameUserApproved ?? []) as { id: string; start_date: string; end_date: string; duration_unit: string }[])
    .filter((o) => o.id !== requestId)
    .some((o) =>
      leaveSpansOverlap(span, {
        startDate: o.start_date,
        endDate: o.end_date,
        durationUnit: o.duration_unit as LeaveSpan["durationUnit"],
      }),
    );
  if (clash) return { ok: false, error: "overlap" };

  const { data: updated, error } = await service
    .from("annual_leave_requests")
    .update({
      status: "approved",
      approved_by_user_id: actor.userId,
      approved_role: actor.approverRole,
      approved_at: new Date().toISOString(),
      balance_override_reason: overrideReason,
    })
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .eq("status", "requested")
    .select("id");
  if (error) return { ok: false, error: "approve_failed" };
  if (!updated || updated.length === 0) return { ok: false, error: "not_requested" };

  const ym = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit" }).format(
    new Date(),
  );
  const prefix = `AL-${ym}-`;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const { data: numbered } = await service
      .from("annual_leave_requests")
      .select("document_number")
      .eq("organization_id", organizationId)
      .like("document_number", `${prefix}%`);
    // 숫자로 최대값 — 글자 정렬은 999 다음 1000 을 못 찾는다.
    const maxNo = ((numbered ?? []) as { document_number: string | null }[]).reduce((max, r) => {
      const n = parseInt((r.document_number ?? "").slice(prefix.length), 10);
      return Number.isFinite(n) && n > max ? n : max;
    }, 0);
    const next = maxNo + 1;
    const candidate = `${prefix}${next < 1000 ? String(next).padStart(3, "0") : String(next)}`;
    const { error: numError } = await service
      .from("annual_leave_requests")
      .update({ document_number: candidate })
      .eq("id", requestId)
      .eq("organization_id", organizationId)
      .is("document_number", null);
    if (!numError || (numError as { code?: string }).code !== "23505") break;
  }
  return { ok: true };
}

/** 잔여 초과 사유 최대 글자 수. */
const MAX_OVERRIDE_REASON = 500;

type ApprovalRow = {
  id: string;
  status: string;
  user_id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  duration_unit: string;
  days_count: number;
};

type ApprovalOutcome = { ok: true } | { ok: false; error: string };

async function readApprovalRow(
  service: Service,
  organizationId: string,
  requestId: string,
): Promise<{ ok: true; row: ApprovalRow } | { ok: false; error: string }> {
  const { data, error } = await service
    .from("annual_leave_requests")
    .select("id, status, user_id, leave_type, start_date, end_date, duration_unit, days_count")
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) return { ok: false, error: "approve_failed" };
  const row = data as ApprovalRow | null;
  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "requested") return { ok: false, error: "not_requested" };
  return { ok: true, row };
}

/**
 * 승인 조건 확인 + 잔여 계산 + 승인 함수 부르기(보통 승인 · 어드민 혼자 본인 승인 공용).
 *  - 유급 · 특별휴가는 승인 때 자격을 다시 본다 — 시급직(`hourly_excluded`, 휴가 시작일의 고용 형태) · 기준 잔여 없음(`baseline_required`).
 *  - 잔여를 넘으면(사용일 기준) 사유가 있어야 한다 — 없으면 `over_balance`(M7).
 *  - 서버가 잔여를 계산한 뒤 다른 승인이 먼저 들어가면 함수가 `stale` → 한 번 다시 계산한다.
 * `call` 이 `missing` 을 돌려주면 함수가 아직 없는 DB — 부른 쪽이 정한다.
 */
async function runApproval(
  service: Service,
  organizationId: string,
  row: ApprovalRow,
  overrideReason: string,
  call: (args: { over: boolean; expectedUsed: number | null }) => Promise<string | "missing" | { error: true }>,
): Promise<ApprovalOutcome | { ok: false; error: "missing"; over: boolean }> {
  const pool = poolForType(row.leave_type as LeaveType);
  try {
    // 기준 잔여는 한 번만 읽어 자격 확인 · 잔여 계산에 같이 쓴다(2026-11-11).
    let baseline: Awaited<ReturnType<typeof getAnnualLeaveBaseline>> = null;
    if (pool !== "none") {
      const { data: memData, error: memError } = await service
        .from("memberships")
        .select("status, role")
        .eq("organization_id", organizationId)
        .eq("user_id", row.user_id)
        .maybeSingle();
      if (memError) return { ok: false, error: "approve_failed" };
      const membership = memData as { status: string; role: string } | null;
      if (!membership || membership.status !== "active") return { ok: false, error: "not_found" };
      // 시급 판정 = 휴가 시작일의 고용 형태(0-J J3d). 읽기 실패는 아래 catch 가 approve_failed 로.
      if (await isLeaveHourlyOn(service, organizationId, row.user_id, membership.role, row.start_date)) {
        return { ok: false, error: "hourly_excluded" };
      }
      baseline = await getAnnualLeaveBaseline(service, organizationId, row.user_id);
      if (!baseline) return { ok: false, error: "baseline_required" };
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let over = false;
      // 잔여와 무관한 종류(경조 · 기타)는 null — 함수가 「그 사이 다른 승인」 확인을 건너뛴다. 예전엔 같은 사람 유급 승인과
      // 동시에 들어오면 stale 이 두 번 나서 승인이 실패했다(2026-11-11).
      let expectedUsed: number | null = null;
      if (pool !== "none") {
        const impact = await poolImpactFor(
          service,
          organizationId,
          row.user_id,
          pool,
          { id: row.id, startDate: row.start_date, daysCount: Number(row.days_count) },
          baseline,
        );
        if (!impact) return { ok: false, error: "baseline_required" };
        over = impact.over;
        expectedUsed = impact.approvedUsedDays;
        if (over && !overrideReason) return { ok: false, error: "over_balance" };
      }

      const result = await call({ over, expectedUsed });
      if (result === "missing") return { ok: false, error: "missing", over };
      if (typeof result !== "string") return { ok: false, error: "approve_failed" };
      if (result === "ok") return { ok: true };
      if (result === "stale" && attempt === 0) continue;
      if (result === "stale") return { ok: false, error: "approve_failed" };
      return { ok: false, error: result };
    }
  } catch {
    // 잔여 읽기 실패 — 0 으로 보고 승인하지 않는다(H5).
    return { ok: false, error: "approve_failed" };
  }
  return { ok: false, error: "approve_failed" };
}

/**
 * 어드민 혼자인 회사의 본인 승인(0-J J3c, 2026-12-10 사용자 결정). 신청자 본인 신청에만 — 「다른 결재자가 없나」는
 * DB 함수 `approve_annual_leave_request_sole_admin` 이 승인 쓰기와 같은 거래 안에서 센다(멤버십 줄 · 조직 줄 잠금).
 * 다른 승인 조건(시급직 · 기준 잔여 · 잔여 초과 · 겹침)은 보통 승인과 같다 — 하나라도 걸리면 승인하지 않고 대기로 둔다.
 * 함수가 없는 DB 면 승인하지 않는다(닫힌 쪽 — 예전 승인 길로 돌리지 않는다).
 * 결과의 `error` 는 DB 글자 그대로(`not_sole` · `not_approver` · `not_self` · `overlap` …) — 버튼 오류로 바꾸는 건 `soleAdminResultToError`.
 * `actorUserId` = 실제로 누른 · 낸 사람. DB 함수가 신청 줄의 신청자와 같은지 본다(service_role 이라 auth.uid() 가 없다 — 대신 신청 막기).
 */
async function approveAsSoleAdmin(
  service: Service,
  organizationId: string,
  row: ApprovalRow,
  overrideReason: string,
  actorUserId: string,
): Promise<ApprovalOutcome> {
  const outcome = await runApproval(service, organizationId, row, overrideReason, async ({ over, expectedUsed }) => {
    const { data, error } = await service.rpc("approve_annual_leave_request_sole_admin", {
      p_organization_id: organizationId,
      p_request_id: row.id,
      p_actor_user_id: actorUserId,
      p_override_reason: over ? overrideReason : null,
      p_expected_used_days: expectedUsed,
    });
    if (error && isMissingFunctionError(error)) return "missing";
    if (error) return { error: true };
    return String(data);
  });
  if (!outcome.ok && outcome.error === "missing") return { ok: false, error: "approve_failed" };
  return outcome.ok ? { ok: true } : { ok: false, error: outcome.error };
}

/**
 * 제출 직후 부른다 — **본인이 낸 본인 신청만**(호출부가 `shouldTrySoleAdminSelfApproval` 로 거른다 · 대신 신청은 부르지 않음, 수정 1차).
 * 어드민 혼자인 회사면 바로 승인. `actorUserId` 는 낸 사람 — DB 함수가 신청자와 같은지 한 번 더 본다.
 * 조건이 안 맞으면(다른 결재자 있음 · 권한 없음 · 잔여 초과 · 겹침 …) 아무것도 바꾸지 않고 `requested` 대기로 둔다.
 * 실패는 던지지 않는다 — 신청은 이미 저장됐다.
 */
export async function trySoleAdminSelfApproval(
  service: Service,
  organizationId: string,
  requestId: string,
  actorUserId: string,
): Promise<{ approved: boolean; reason: string | null }> {
  try {
    const read = await readApprovalRow(service, organizationId, requestId);
    if (!read.ok) return { approved: false, reason: read.error };
    if (read.row.user_id !== actorUserId) return { approved: false, reason: "not_self" };
    const outcome = await approveAsSoleAdmin(service, organizationId, read.row, "", actorUserId);
    return outcome.ok ? { approved: true, reason: null } : { approved: false, reason: outcome.error };
  } catch {
    return { approved: false, reason: "approve_failed" };
  }
}

/**
 * 휴가 승인(2026-11-11 점검 수정 · 0-J J3c).
 *
 *  - 남의 신청: 보통 승인. 상태 바꾸기 · 같은 사람 겹침 · 잔여 경합 · 문서 번호는 DB 함수 `approve_annual_leave_request_atomic` 이
 *    같은 사람 잠금 안에서 한 번에 한다(M8).
 *  - 자기 신청: 자기 승인 금지(`self_approval`, M6)는 그대로 — 단 어드민 혼자인 회사면 「어드민 혼자 본인 승인」 규칙으로
 *    (`leaveApprovalRoute`). 혼자가 된 뒤에도 남아 있던 본인 대기 신청은 이 버튼으로 같은 규칙을 탄다(★ 17f §5).
 *  - 조건 확인(시급직 · 기준 잔여 · 잔여 초과 사유)은 두 길이 같다(`runApproval`).
 */
export async function approveLeaveRequestForApprover(
  session: AppSession,
  requestId: string,
  opts: { overrideReason?: string } = {},
): Promise<{ ok: true; soleAdminSelf?: boolean } | { ok: false; error: string }> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  const { isApprover, approverRole } = await getLeaveApproverRole(
    service,
    organizationId,
    session.user.id,
  );
  if (!isApprover) return { ok: false, error: "forbidden" };

  const read = await readApprovalRow(service, organizationId, requestId);
  if (!read.ok) return read;
  const row = read.row;
  const overrideReason = (opts.overrideReason ?? "").trim().slice(0, MAX_OVERRIDE_REASON);

  if (leaveApprovalRoute(session.user.id, row.user_id) === "sole_admin_self") {
    const self = await approveAsSoleAdmin(service, organizationId, row, overrideReason, session.user.id);
    return self.ok ? { ok: true, soleAdminSelf: true } : { ok: false, error: soleAdminResultToError(self.error) };
  }

  const outcome = await runApproval(service, organizationId, row, overrideReason, async ({ over, expectedUsed }) => {
    const { data: result, error } = await service.rpc("approve_annual_leave_request_atomic", {
      p_organization_id: organizationId,
      p_request_id: requestId,
      p_actor_user_id: session.user.id,
      p_approved_role: approverRole,
      p_override_reason: over ? overrideReason : null,
      p_expected_used_days: expectedUsed,
    });
    if (error && isMissingFunctionError(error)) return "missing";
    if (error) return { error: true };
    return String(result);
  });
  if (!outcome.ok && outcome.error === "missing") {
    const over = "over" in outcome ? outcome.over : false;
    return legacyApproveWithoutRpc(
      service,
      organizationId,
      requestId,
      row,
      { userId: session.user.id, approverRole },
      over ? overrideReason : null,
    );
  }
  return outcome.ok ? { ok: true } : { ok: false, error: outcome.error };
}

export async function rejectLeaveRequestForApprover(
  session: AppSession,
  requestId: string,
  reason?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  const { isApprover } = await getLeaveApproverRole(service, organizationId, session.user.id);
  if (!isApprover) return { ok: false, error: "forbidden" };

  const { data: existing } = await service
    .from("annual_leave_requests")
    .select("status")
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const row = existing as { status: string } | null;
  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "requested") return { ok: false, error: "not_requested" };

  const { data: updated, error } = await service
    .from("annual_leave_requests")
    .update({
      status: "rejected",
      rejected_by_user_id: session.user.id,
      rejected_reason: reason ?? "",
      rejected_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .eq("status", "requested")
    .select("id");
  if (error) return { ok: false, error: "reject_failed" };
  if (!updated || updated.length === 0) return { ok: false, error: "not_requested" };

  return { ok: true };
}

/**
 * 이미 승인된 휴가를 철회한다(대시보드 "승인 취소"). 요청을 `cancelled` 로 바꾸고 다음을 기록한다:
 * 누가/왜. 승인된 사용 분은 `status = 'approved'` 로 판정하므로 취소하면 자동으로
 * 신청자의 잔여가 복원되고 캘린더/문서에서 신청이 빠진다. 승인자 전용, 조직 격리,
 * `approved` 에서만 가능. 休暇届 문서 번호는 유지되지만(감사 기록) 더 이상 노출되지 않는다.
 */
export async function cancelApprovedLeaveForApprover(
  session: AppSession,
  requestId: string,
  reason?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  const { isApprover } = await getLeaveApproverRole(service, organizationId, session.user.id);
  if (!isApprover) return { ok: false, error: "forbidden" };

  const { data: existing } = await service
    .from("annual_leave_requests")
    .select("status")
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const row = existing as { status: string } | null;
  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "approved") return { ok: false, error: "not_approved" };

  const { data: updated, error } = await service
    .from("annual_leave_requests")
    .update({
      status: "cancelled",
      cancelled_by_user_id: session.user.id,
      cancelled_reason: reason ?? "",
      cancelled_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .eq("status", "approved")
    .select("id");
  if (error) return { ok: false, error: "cancel_failed" };
  if (!updated || updated.length === 0) return { ok: false, error: "not_approved" };

  return { ok: true };
}
