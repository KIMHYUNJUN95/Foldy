// 연차 — 관리자 쪽 신청 생성(Phase 2, 1b 단계). 관리자 콘솔에서 승인권자가
// 다른 직원 대신(대리) 또는 본인 휴가 신청을 올린다. 모든 조회/쓰기는
// service-role 클라이언트로 하고 현재 조직 id 로 거른다. 실제 insert 는 createLeaveRequest
// (본인 범위 제출)를 재사용한다. 일수 정규화는 모바일 휴가 폼
// (src/components/attendance/leave-form.tsx)과 똑같다. docs/product/26-annual-leave-workflow.md 참고.

import "server-only";
import { shouldTrySoleAdminSelfApproval } from "@/lib/leave-sole-admin";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { readActiveOperatorIds } from "@/lib/platform-operator-flags";
import type { AppSession } from "@/lib/session";
import {
  isSessionLeaveApprover,
  trySoleAdminSelfApproval,
  type LeaveType,
  type LeaveDurationUnit,
  type LeaveStatus,
} from "@/lib/annual-leave-approvals-server";
import { createLeaveRequest } from "@/lib/annual-leave-requests-server";
import { scheduleLeaveRequestedNotification } from "@/lib/notifications/sources/leave";
import { LEAVE_APPROVAL_KIND_SOLE_ADMIN, parseLeaveApprovalKind } from "@/lib/leave-sole-admin";
import { leaveStampChar } from "@/lib/leave-document-stamp";
import {
  getAnnualLeaveBaseline,
  isLeaveHourlyOn,
  LeaveReadError,
  MAX_LEAVE_BONUS,
  MAX_LEAVE_GRANT,
  selectAllPages,
  setAnnualLeaveBaselineForUser,
  sumApprovedLeaveUsage,
} from "@/lib/annual-leave-server";
import { isHourlyOn } from "@/lib/employment-type";
import { loadEmploymentHistoryByUser } from "@/lib/employment-type-server";
import {
  computeAnnualLeaveSummary,
  getScheduledGrants,
  leaveUsagesFromRows,
  normalizeLeaveRequest,
  tokyoToday,
} from "@/lib/annual-leave";

// 시급제는 연차 대상이 아니다(확정 정책). 0-J J3d 부터 역할이 아니라 고용 형태 이력의 그날 줄(`employment-type.ts` 의
// `isHourlyOn` — 기본값 한 곳). 한 사람은 `isLeaveHourlyOn`(annual-leave-server.ts), 목록은 회사 이력을 한 번 읽어 같은 판정.

// 곧 소멸하는 묶음을 잔여 표의 소멸 예정 열에 보여 주는 남은 일수 기준.
const EXPIRING_SOON_DAYS = 180;

// 결정적 아바타 배경 팔레트(핸드오프의 사람별 색과 같다). 사용자 id 의 안정적인
// 해시로 인덱싱해 같은 사람이 렌더/세션이 바뀌어도 항상 같은 색을 갖는다.
const AVATAR_BG = ["#9a4d6d", "#557a8a", "#7a5ea8", "#4d6db5", "#3f7d5a", "#b5683f", "#9c5a2c", "#4d7a6d"];

function avatarBgFor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return AVATAR_BG[hash % AVATAR_BG.length];
}

function daysBetweenISO(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

export type LeaveApplicantOption = { id: string; name: string };

/** 신청 예정자의 잔여 스냅샷 — 신청 모달의 실시간 "잔여 영향" 미리 보기에 쓴다.
 * `ineligible` = 아직 입사일/기준선이 없음(아직 발생하지 않음으로 취급 / 미도래). */
export type ApplicantLeaveSummary = {
  userId: string;
  name: string;
  role: string | null;
  /** 0-J J-D7 — 활성 플랫폼 운영자면 역할 글자 대신 「개발자」(표시만). */
  isDeveloper: boolean;
  hireDate: string | null;
  baseRemaining: number;
  bonusRemaining: number;
  ineligible: boolean;
  nextGrantDate: string | null;
  /** 기준 잔여가 결재자 확인 전(M11). 기준이 없으면 false. */
  provisional: boolean;
};

export async function getApplicantLeaveSummary(
  session: AppSession,
  userId: string,
): Promise<ApplicantLeaveSummary | null> {
  // 남의 입사일 · 잔여는 결재자만 본다(2026-10-28 보안 점검). 본인 것은 누구나.
  if (userId !== session.user.id && !(await isSessionLeaveApprover(session))) return null;

  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  const { data: memData } = await service
    .from("memberships")
    .select("role, status")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();
  const membership = memData as { role: string; status: string } | null;
  if (!membership || membership.status !== "active") return null;

  const [{ data: profData }, operatorIds] = await Promise.all([
    service.from("profiles").select("name").eq("id", userId).maybeSingle(),
    readActiveOperatorIds(service, [userId]),
  ]);
  const name = (profData as { name: string } | null)?.name ?? "";
  const isDeveloper = operatorIds.has(userId);

  const baseline = await getAnnualLeaveBaseline(service, organizationId, userId);
  if (!baseline) {
    return {
      userId,
      name,
      role: membership.role,
      isDeveloper,
      hireDate: null,
      baseRemaining: 0,
      bonusRemaining: 0,
      ineligible: true,
      nextGrantDate: null,
      provisional: false,
    };
  }

  const usage = await sumApprovedLeaveUsage(service, organizationId, userId);
  const summary = computeAnnualLeaveSummary({
    hireDate: baseline.hireDate,
    baselineDate: baseline.baselineDate,
    baselineAmount: baseline.baseAmount,
    bonusBaselineAmount: baseline.bonusAmount,
    usages: usage.usages,
    asOf: tokyoToday(),
  });

  return {
    userId,
    name,
    role: membership.role,
    isDeveloper,
    hireDate: baseline.hireDate,
    baseRemaining: summary.baseRemaining,
    bonusRemaining: summary.bonusRemaining,
    ineligible: false,
    nextGrantDate: summary.nextBaseGrant?.date ?? null,
    provisional: baseline.provisional,
  };
}

export type AdminLeaveRequestInput = {
  targetUserId: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  durationUnit: LeaveDurationUnit;
  reason: string;
  emergencyContact: string;
  /** 원래 휴무라 뺀 날짜(안 A, 2026-11-11). */
  excludedDates?: string[];
};

/** 신청 대상이 될 수 있는 활성 조직 멤버(활성만 — 초대된 멤버는 아직
 * 요청을 받을 수 없고, createAdminLeaveRequest 가 어차피 활성 멤버십을 검증한다). */
export async function listLeaveApplicants(session: AppSession): Promise<LeaveApplicantOption[]> {
  const service = getSupabaseServiceClient();
  const { data: memberships } = await service
    .from("memberships")
    .select("user_id")
    .eq("organization_id", session.organization.id)
    .eq("status", "active");

  const userIds = [...new Set(((memberships ?? []) as { user_id: string }[]).map((m) => m.user_id))];
  if (userIds.length === 0) return [];

  const { data: profiles } = await service.from("profiles").select("id, name").in("id", userIds);

  return ((profiles ?? []) as { id: string; name: string }[])
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/** 직원 잔여·부여 표의 활성 정규직 직원 한 명당 한 행(시급/파트타임 제외). */
export type AdminLeaveBalanceRow = {
  userId: string;
  name: string;
  initial: string;
  bg: string;
  role: string | null;
  /** 0-J J-D7 — 표시만(시급 제외 판정은 role · 고용 형태 이력 그대로). */
  isDeveloper: boolean;
  hireDate: string | null;
  grant: number; // 유급 풀 부여 합계 (= baseRemaining + usedBase)
  usedBase: number;
  bonus: number; // 특별 풀 부여 합계 (= bonusRemaining + usedBonus)
  usedBonus: number;
  /** 이번 도쿄 달에 시작하는 승인된 유급 + 특별 일수(내보내기 「이번 달 사용」 열). */
  usedThisMonth: number;
  /** 기준 잔여가 결재자 확인 전(M11). 기준이 없으면 false. */
  provisional: boolean;
  nextGrantDate: string | null;
  nextGrantAmount: number | null;
  expiringDate: string | null;
  expiringAmount: number | null;
  ineligible: boolean; // 미도래 — 아직 기준선이 없거나 지금까지 발생한 것이 없음
};

/**
 * 모든 활성 정규직 직원의 잔여. 승인된 유급/특별 휴가는 computeAnnualLeaveSummary 로
 * 각 풀에서 차감하며, 오늘 시급인 사람(고용 형태 이력 · 없으면 결정 6 기본값)은 제외한다.
 * 조직 격리(service-role, 세션 조직으로 거름).
 */
export async function listAdminLeaveBalances(session: AppSession): Promise<AdminLeaveBalanceRow[]> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const today = tokyoToday();

  const { data: memData } = await service
    .from("memberships")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .eq("status", "active");
  // 시급 판정 = 오늘 고용 형태(0-J J3d). 회사 이력을 한 번 읽는다(사람마다 읽지 않음). 읽기 실패는 던진다(H5).
  const history = await loadEmploymentHistoryByUser(service, organizationId);
  const members = ((memData ?? []) as { user_id: string; role: string }[]).filter(
    (m) => !isHourlyOn(history.get(m.user_id) ?? [], m.role, today),
  );
  const userIds = [...new Set(members.map((m) => m.user_id))];
  if (userIds.length === 0) return [];
  const roleByUser = new Map(members.map((m) => [m.user_id, m.role]));

  const [profRes, baseRes, reqData, operatorIds] = await Promise.all([
    service.from("profiles").select("id, name, hire_date").in("id", userIds),
    service
      .from("annual_leave_baselines")
      // `*` — 확인 칸(confirmed_at)이 아직 없는 DB 에서도 읽힌다.
      .select("*")
      .eq("organization_id", organizationId)
      .in("user_id", userIds),
    // 승인된 신청은 조직 전체에서 1,000행을 넘는다 — 끝까지 읽는다(M14). 읽기 실패는 던진다(H5).
    selectAllPages<{ id: string; user_id: string; leave_type: string; days_count: number; start_date: string }>(
      "annual_leave_requests.approved_org",
      (from, to) =>
        service
          .from("annual_leave_requests")
          .select("id, user_id, leave_type, days_count, start_date")
          .eq("organization_id", organizationId)
          .eq("status", "approved")
          .in("user_id", userIds)
          .order("id", { ascending: true })
          .range(from, to),
    ),
    readActiveOperatorIds(service, userIds),
  ]);
  if (profRes.error) throw new Error(`leave balances: profiles read failed: ${profRes.error.message}`);
  if (baseRes.error) throw new Error(`leave balances: baselines read failed: ${baseRes.error.message}`);
  const profData = profRes.data;
  const baseData = baseRes.data;

  const profiles = new Map(
    ((profData ?? []) as { id: string; name: string; hire_date: string | null }[]).map((p) => [p.id, p]),
  );
  const baselines = new Map(
    (
      (baseData ?? []) as {
        user_id: string;
        base_amount: number;
        bonus_amount: number;
        baseline_date: string;
        confirmed_at?: string | null;
      }[]
    ).map((b) => [b.user_id, b]),
  );

  // 사용자별 승인된 사용량을 풀로 나눈다: 유급(paid) → base, 특별(special) → bonus. 잔여는 사용일 기준(H3).
  const monthKey = today.slice(0, 7);
  const rowsByUser = new Map<string, typeof reqData>();
  for (const r of reqData) {
    const list = rowsByUser.get(r.user_id) ?? [];
    list.push(r);
    rowsByUser.set(r.user_id, list);
  }
  const usage = new Map<
    string,
    { base: number; bonus: number; thisMonth: number; usages: ReturnType<typeof leaveUsagesFromRows> }
  >();
  for (const [uid, list] of rowsByUser) {
    const usages = leaveUsagesFromRows(list);
    const u = { base: 0, bonus: 0, thisMonth: 0, usages };
    for (const x of usages) {
      if (x.pool === "base") u.base += x.days;
      else u.bonus += x.days;
      if (x.date.slice(0, 7) === monthKey) u.thisMonth += x.days;
    }
    usage.set(uid, u);
  }

  const rows: AdminLeaveBalanceRow[] = userIds.map((userId) => {
    const profile = profiles.get(userId);
    const name = profile?.name ?? "";
    const hireDate = profile?.hire_date ?? null;
    const baseline = baselines.get(userId);
    const used = usage.get(userId) ?? { base: 0, bonus: 0, thisMonth: 0, usages: [] };
    const common = {
      userId,
      name,
      initial: Array.from(name)[0] ?? "?",
      bg: avatarBgFor(userId),
      // 역할 칸은 멤버십 역할 그대로, 글자만 활성 운영자면 「개발자」(0-J J-D7 — isDeveloper).
      role: roleByUser.get(userId) ?? null,
      isDeveloper: operatorIds.has(userId),
      hireDate,
      usedBase: used.base,
      usedBonus: used.bonus,
      usedThisMonth: used.thisMonth,
      provisional: baseline ? !baseline.confirmed_at : false,
    };

    if (hireDate && baseline) {
      const summary = computeAnnualLeaveSummary({
        hireDate,
        baselineDate: baseline.baseline_date,
        baselineAmount: Number(baseline.base_amount),
        bonusBaselineAmount: Number(baseline.bonus_amount),
        usages: used.usages,
        asOf: today,
      });
      // 부여는 잔여 + 사용으로 맞추므로 UI 의 "잔여 / 부여"가 항상 맞아떨어진다.
      const grant = summary.baseRemaining + used.base;
      const bonus = summary.bonusRemaining + used.bonus;
      const expiring = summary.buckets
        .filter(
          (b) =>
            b.expiresOn !== null &&
            !b.expired &&
            b.remaining > 0 &&
            b.expiresOn > today &&
            daysBetweenISO(today, b.expiresOn) <= EXPIRING_SOON_DAYS,
        )
        .sort((a, b) => (a.expiresOn! < b.expiresOn! ? -1 : 1))[0];
      return {
        ...common,
        grant,
        bonus,
        nextGrantDate: summary.nextGrant?.date ?? null,
        nextGrantAmount: summary.nextGrant?.amount ?? null,
        expiringDate: expiring?.expiresOn ?? null,
        expiringAmount: expiring ? expiring.remaining : null,
        ineligible: grant === 0 && bonus === 0,
      };
    }

    // 아직 기준선이 없으면 → 미도래. 입사일이 있으면 곧 올 첫 부여는 그래도 보여 준다.
    const nextGrant = hireDate
      ? getScheduledGrants(hireDate, today).find((g) => g.date > today) ?? null
      : null;
    return {
      ...common,
      grant: 0,
      bonus: 0,
      nextGrantDate: nextGrant?.date ?? null,
      nextGrantAmount: nextGrant?.amount ?? null,
      expiringDate: null,
      expiringAmount: null,
      ineligible: true,
    };
  });

  return rows.sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/**
 * 직원의 입사일 + 부여 잔여 관리자 수정(직원 잔여·부여 drawer 편집기).
 * 조직 격리 + 활성 멤버 + 시급 제외 가드. 승인권자 확인은 호출자/액션이 한다.
 */
export async function saveEmployeeLeaveBaseline(
  session: AppSession,
  input: { userId: string; hireDate: string; grant: number; bonus: number },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  if (!ISO_DATE.test(input.hireDate)) return { ok: false, error: "invalid_dates" };
  if (!Number.isFinite(input.grant) || input.grant < 0 || input.grant > MAX_LEAVE_GRANT) {
    return { ok: false, error: "invalid_grant" };
  }
  if (!Number.isFinite(input.bonus) || input.bonus < 0 || input.bonus > MAX_LEAVE_BONUS) {
    return { ok: false, error: "invalid_bonus" };
  }

  const { data: memData } = await service
    .from("memberships")
    .select("status, role")
    .eq("organization_id", organizationId)
    .eq("user_id", input.userId)
    .maybeSingle();
  const membership = memData as { status: string; role: string } | null;
  if (!membership || membership.status !== "active") return { ok: false, error: "target_not_found" };
  // 시급 판정 = 오늘 고용 형태(날짜가 없는 곳, J3d). 아래 setAnnualLeaveBaselineForUser 도 다시 본다.
  try {
    if (await isLeaveHourlyOn(service, organizationId, input.userId, membership.role, tokyoToday())) {
      return { ok: false, error: "hourly_excluded" };
    }
  } catch (error) {
    if (!(error instanceof LeaveReadError)) throw error;
    console.error("[saveEmployeeLeaveBaseline]", error.message);
    return { ok: false, error: "read_failed" };
  }

  // 다른 결재자가 저장하면 「확인됨」, 자기 잔여를 자기가 저장하면 「확인 전」(M6 · M11).
  return setAnnualLeaveBaselineForUser(
    service,
    organizationId,
    input.userId,
    { hireDate: input.hireDate, baseAmount: input.grant, bonusAmount: input.bonus },
    "admin_upsert",
    session.user.id,
  );
}

/**
 * 본인이 입력한 기준 잔여(입사일 + 잔여)를 결재자가 확인한다(2026-11-11, M11). 확인 전에는 잔여가 「확인 전」으로
 * 보인다(화면은 2차). 결재자 확인은 액션이 한다(`leave.approve`). 자기 잔여는 확인할 수 없다(`self_confirm`).
 */
export async function confirmEmployeeLeaveBaseline(
  session: AppSession,
  userId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!userId) return { ok: false, error: "target_not_found" };
  if (userId === session.user.id) return { ok: false, error: "self_confirm" };
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("annual_leave_baselines")
    .update({ confirmed_at: new Date().toISOString(), confirmed_by_user_id: session.user.id })
    .eq("organization_id", session.organization.id)
    .eq("user_id", userId)
    .select("id");
  if (error) return { ok: false, error: "confirm_failed" };
  if (!data || data.length === 0) return { ok: false, error: "target_not_found" };
  return { ok: true };
}

// 결재자 관리(예전 `leave_approver_role` 표시 + 승인자 목록 · 토글)는 권한 키 `leave.approve` 로 옮겨 지웠다(2026-10-21).
// 사용자 화면의 개인 부여 · 차단으로 켜고 끈다. 판정: `annual-leave-approvals-server.ts` `getLeaveApproverRole`.

/** 休暇届 문서로 그려지는 승인된 휴가 신청 하나(문서 하위 탭용). */
export type LeaveDocument = {
  id: string;
  documentNumber: string;
  userId: string;
  applicantName: string;
  applicantInitial: string;
  applicantBg: string;
  applicantRole: string | null; // 원본 조직 역할. 라벨은 클라이언트에서 붙인다
  applicantIsDeveloper: boolean; // 0-J J-D7 — 표시만
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  durationUnit: LeaveDurationUnit;
  daysCount: number;
  reason: string;
  emergencyContact: string;
  appliedOn: string; // YYYY/MM/DD (申請日, 도쿄)
  approverName: string | null;
  approverInitial: string | null;
  /** 「本人」 칸 도장 글자 — `leaveStampChar(신청자 이름)`. */
  applicantStamp: string;
  /**
   * 「承認」 칸 도장 글자 — 실제로 승인한 사람(`approved_by_user_id`) 이름의 첫 글자, `leaveStampChar` 하나로(0-J J3c). 예전엔
   * `approved_role` 이 전무일 때만 특정 사람 글자를 박아 찍었다. 지난 승인도 저장된 `approved_by_user_id` 로 다시 그린다.
   */
  approverStamp: string;
  /** 어드민 혼자인 회사의 본인 승인(0-J J3c, `approval_kind = 'sole_admin_self'`) — 承認 칸 아래 「본인 승인」 표시. */
  selfApproved: boolean;
  decidedAt: string; // "MM/DD HH:mm" (도쿄) — 기록이 없으면 빈 문자열
  /** 원래 휴무라 뺀 날짜(안 A). 휴가계 표시는 2차. */
  excludedDates: string[];
};

function tokyoYmdSlash(iso: string | null): string {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
  return p.replace(/-/g, "/");
}

function tokyoMdHm(iso: string | null): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tokyo",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${g("month")}/${g("day")} ${g("hour")}:${g("minute")}`;
}

/**
 * 休暇届 문서 번호가 있는 승인된 휴가 신청(문서 하위 탭용). 조직 격리.
 * 복원력: `document_number` 컬럼이 아직 마이그레이션되지 않았으면 []를 돌려준다.
 */
export async function listLeaveDocuments(session: AppSession): Promise<LeaveDocument[]> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  // 1,000행 넘게 끝까지(M14). `*` — 뺀 날짜 칸이 아직 없는 DB 에서도 읽힌다. 읽기 실패는 던진다(빈 목록으로 숨기지 않음).
  const data = await selectAllPages<Record<string, unknown>>("annual_leave_requests.documents", (from, to) =>
    service
      .from("annual_leave_requests")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("status", "approved")
      .not("document_number", "is", null)
      .order("start_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );

  type Row = {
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
    submitted_at: string | null;
    created_at: string;
    document_number: string;
    approved_by_user_id: string | null;
    approved_at: string | null;
    excluded_dates?: string[] | null;
    approval_kind?: string | null;
  };
  const rows = data as unknown as Row[];
  if (rows.length === 0) return [];

  const applicantIds = [...new Set(rows.map((r) => r.user_id))];
  const approverIds = [...new Set(rows.map((r) => r.approved_by_user_id).filter((v): v is string => Boolean(v)))];
  const [memRes, profRes, operatorIds] = await Promise.all([
    service.from("memberships").select("user_id, role").eq("organization_id", organizationId).in("user_id", applicantIds),
    approverIds.length > 0
      ? service.from("profiles").select("id, name").in("id", approverIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    readActiveOperatorIds(service, applicantIds),
  ]);
  const roleByUser = new Map(((memRes.data ?? []) as { user_id: string; role: string }[]).map((m) => [m.user_id, m.role]));
  const nameById = new Map(((profRes.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));

  return rows.map((r) => {
    const approverName = r.approved_by_user_id ? nameById.get(r.approved_by_user_id) ?? null : null;
    return {
      id: r.id,
      documentNumber: r.document_number,
      userId: r.user_id,
      applicantName: r.applicant_name,
      applicantInitial: Array.from(r.applicant_name)[0] ?? "?",
      applicantBg: avatarBgFor(r.user_id),
      applicantRole: roleByUser.get(r.user_id) ?? null,
      applicantIsDeveloper: operatorIds.has(r.user_id),
      leaveType: r.leave_type as LeaveType,
      startDate: r.start_date,
      endDate: r.end_date,
      durationUnit: r.duration_unit as LeaveDurationUnit,
      daysCount: Number(r.days_count),
      reason: r.reason,
      emergencyContact: r.emergency_contact,
      appliedOn: tokyoYmdSlash(r.submitted_at ?? r.created_at),
      approverName,
      approverInitial: approverName ? Array.from(approverName)[0] ?? null : null,
      applicantStamp: leaveStampChar(r.applicant_name),
      approverStamp: leaveStampChar(approverName),
      selfApproved: parseLeaveApprovalKind(r.approval_kind) === LEAVE_APPROVAL_KIND_SOLE_ADMIN,
      decidedAt: tokyoMdHm(r.approved_at),
      excludedDates: r.excluded_dates ?? [],
    };
  });
}

function tokyoYmdHm(iso: string | null): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}/${g("month")}/${g("day")} ${g("hour")}:${g("minute")}`;
}

/** 휴가 신청 하나당 한 행(초안 제외 모든 상태), 이력(승인 장부) 하위 탭용. */
export type LeaveLedgerEntry = {
  id: string;
  documentNumber: string | null;
  applicantName: string;
  applicantInitial: string;
  applicantBg: string;
  applicantRole: string | null;
  applicantIsDeveloper: boolean; // 0-J J-D7 — 표시만
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  durationUnit: LeaveDurationUnit;
  daysCount: number;
  status: LeaveStatus;
  reason: string; // 신청 사유
  decisionReason: string | null; // 반려/취소 사유 (해당 시)
  processorName: string | null; // 승인/반려/취소 처리자
  processedAt: string; // 결정 시각(도쿄, "YYYY/MM/DD HH:mm"). 대기 중이면 제출 시각.
  submittedAt: string; // 신청일 (Tokyo, "YYYY/MM/DD")
};

/**
 * 전체 승인 장부 — 모든 휴가 신청(초안 제외), 최신순, 누가 처리했는지
 * 와 언제인지 포함. 조직 격리. 복원력: 마이그레이션 이전에 승인된 행은 `document_number` 가 null 일 수 있다.
 */
export async function listLeaveLedger(session: AppSession): Promise<LeaveLedgerEntry[]> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  // 1,000행 넘게 끝까지(M14). 읽기 실패는 던진다.
  const data = await selectAllPages<Record<string, unknown>>("annual_leave_requests.ledger", (from, to) =>
    service
      .from("annual_leave_requests")
      .select(
        "id, user_id, applicant_name, leave_type, start_date, end_date, duration_unit, days_count, reason, rejected_reason, status, submitted_at, created_at, document_number, approved_by_user_id, approved_at, rejected_by_user_id, rejected_at, cancelled_at, cancelled_by_user_id, cancelled_reason",
      )
      .eq("organization_id", organizationId)
      .in("status", ["requested", "approved", "rejected", "cancelled"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to),
  );

  type Row = {
    id: string;
    user_id: string;
    applicant_name: string;
    leave_type: string;
    start_date: string;
    end_date: string;
    duration_unit: string;
    days_count: number;
    reason: string;
    rejected_reason: string | null;
    status: string;
    submitted_at: string | null;
    created_at: string;
    document_number: string | null;
    approved_by_user_id: string | null;
    approved_at: string | null;
    rejected_by_user_id: string | null;
    rejected_at: string | null;
    cancelled_at: string | null;
    cancelled_by_user_id: string | null;
    cancelled_reason: string | null;
  };
  const rows = data as unknown as Row[];
  if (rows.length === 0) return [];

  const applicantIds = [...new Set(rows.map((r) => r.user_id))];
  const processorIds = [
    ...new Set(
      rows
        .flatMap((r) => [r.approved_by_user_id, r.rejected_by_user_id, r.cancelled_by_user_id])
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  const [memRes, profRes, operatorIds] = await Promise.all([
    service.from("memberships").select("user_id, role").eq("organization_id", organizationId).in("user_id", applicantIds),
    processorIds.length > 0
      ? service.from("profiles").select("id, name").in("id", processorIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    readActiveOperatorIds(service, applicantIds),
  ]);
  const roleByUser = new Map(((memRes.data ?? []) as { user_id: string; role: string }[]).map((m) => [m.user_id, m.role]));
  const nameById = new Map(((profRes.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));

  return rows.map((r) => {
    const processorId =
      r.status === "approved"
        ? r.approved_by_user_id
        : r.status === "rejected"
          ? r.rejected_by_user_id
          : r.status === "cancelled"
            ? r.cancelled_by_user_id
            : null;
    const decisionReason =
      r.status === "rejected"
        ? r.rejected_reason
        : r.status === "cancelled"
          ? r.cancelled_reason
          : null;
    const decisionIso =
      r.status === "approved"
        ? r.approved_at
        : r.status === "rejected"
          ? r.rejected_at
          : r.status === "cancelled"
            ? r.cancelled_at
            : r.submitted_at;
    return {
      id: r.id,
      documentNumber: r.document_number,
      applicantName: r.applicant_name,
      applicantInitial: Array.from(r.applicant_name)[0] ?? "?",
      applicantBg: avatarBgFor(r.user_id),
      applicantRole: roleByUser.get(r.user_id) ?? null,
      applicantIsDeveloper: operatorIds.has(r.user_id),
      leaveType: r.leave_type as LeaveType,
      startDate: r.start_date,
      endDate: r.end_date,
      durationUnit: r.duration_unit as LeaveDurationUnit,
      daysCount: Number(r.days_count),
      status: r.status as LeaveStatus,
      reason: r.reason,
      decisionReason: decisionReason && decisionReason.trim() ? decisionReason.trim() : null,
      processorName: processorId ? nameById.get(processorId) ?? null : null,
      processedAt: tokyoYmdHm(decisionIso ?? r.created_at),
      submittedAt: tokyoYmdHm(r.submitted_at ?? r.created_at).slice(0, 10),
    };
  });
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 관리자 콘솔에서 (본인 또는 대리) 휴가 신청을 올린다. 승인 대기열에 `requested` 로 들어간다.
 * `targetUserId` 는 세션 조직의 활성 멤버여야 한다(조직 격리). 남의 이름으로 내는
 * 대리 신청은 휴가 승인권자만 할 수 있다(액션 `createAdminLeaveRequestAction` 이 검사, 2026-10-26).
 * 시급직의 유급 · 특별휴가는 모바일과 같이 막는다(`hourly_excluded`).
 */
export async function createAdminLeaveRequest(
  session: AppSession,
  input: AdminLeaveRequestInput,
): Promise<{ ok: true; id: string; soleAdminSelfApproved: boolean } | { ok: false; error: string }> {
  const service = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  if (!input.targetUserId) return { ok: false, error: "target_not_found" };
  if (input.reason.trim().length === 0) return { ok: false, error: "invalid_reason" };

  const membership = await service
    .from("memberships")
    .select("status, role")
    .eq("organization_id", organizationId)
    .eq("user_id", input.targetUserId)
    .maybeSingle();
  const member = membership.data as { status: string; role: string } | null;
  if (member?.status !== "active") {
    return { ok: false, error: "target_not_found" };
  }
  // 날짜부터 다듬는다(모바일 액션과 같은 순서) — 잘못된 날짜는 시급 판정 전에 invalid_dates.
  const normalizedRes = normalizeLeaveRequest(input);
  if (!normalizedRes.ok) return { ok: false, error: normalizedRes.error };
  const normalized = normalizedRes.value;

  // 유급 · 특별휴가는 잔여에서 빠지는 종류 — 시급직은 낼 수 없다(모바일 신청과 같은 규칙, 2026-10-26).
  // 시급 판정 = 휴가 시작일의 고용 형태(0-J J3d).
  if (input.leaveType === "paid" || input.leaveType === "special") {
    try {
      if (await isLeaveHourlyOn(service, organizationId, input.targetUserId, member.role, normalized.startDate)) {
        return { ok: false, error: "hourly_excluded" };
      }
    } catch (error) {
      if (!(error instanceof LeaveReadError)) throw error;
      console.error("[createAdminLeaveRequest]", error.message);
      return { ok: false, error: "read_failed" };
    }
  }

  const profile = await service
    .from("profiles")
    .select("name")
    .eq("id", input.targetUserId)
    .maybeSingle();
  const applicantName = (profile.data as { name: string } | null)?.name;
  if (!applicantName) return { ok: false, error: "target_not_found" };

  // 유급 · 특별휴가는 기준 잔여가 있어야 한다 — 모바일 신청과 같은 규칙(2026-11-11, 예전에는 대신 신청만 건너뛰었다).
  if (
    (input.leaveType === "paid" || input.leaveType === "special") &&
    !(await getAnnualLeaveBaseline(service, organizationId, input.targetUserId))
  ) {
    return { ok: false, error: "baseline_required" };
  }

  const result = await createLeaveRequest(service, organizationId, input.targetUserId, {
    applicantName,
    leaveType: input.leaveType,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    durationUnit: normalized.durationUnit,
    daysCount: normalized.daysCount,
    reason: input.reason,
    emergencyContact: input.emergencyContact,
    asDraft: false,
    excludedDates: normalized.excludedDates,
    submittedVia: input.targetUserId === session.user.id ? "admin" : "admin_proxy",
  });
  if (!result.ok) return { ok: false, error: "create_failed" };
  // 어드민 혼자인 회사의 본인이 낸 본인 신청이면 바로 본인 승인(0-J J3c) — 판정은 DB 함수. 대신 신청 · 운영자는 시도하지 않고
  // 대기 그대로(수정 1차 — 본인이 직접 확정해야 본인 승인).
  const trySelf = shouldTrySoleAdminSelfApproval({
    actorUserId: session.user.id,
    applicantUserId: input.targetUserId,
    actorPlatformOperator: session.user.platformOperator,
  });
  const self = trySelf
    ? await trySoleAdminSelfApproval(service, organizationId, result.id, session.user.id)
    : { approved: false };
  // 결재자에게 알림(N3) — 본인 · 대신 신청 모두. 낸 사람(대신 신청이면 관리자)은 엔진이 뺀다. 바로 본인 승인됐으면 알릴 사람이 없다(0-J).
  if (!self.approved) {
    scheduleLeaveRequestedNotification({
      organizationId,
      requestId: result.id,
      applicantUserId: input.targetUserId,
      submittedByUserId: session.user.id,
      applicantName,
      leaveType: input.leaveType,
      startDate: normalized.startDate,
      endDate: normalized.endDate,
      daysCount: normalized.daysCount,
    });
  }
  return { ok: true, id: result.id, soleAdminSelfApproved: self.approved };
}
