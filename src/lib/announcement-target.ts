import { defaultTierForRole, ORG_TIERS, type OrgTier } from "@/config/capabilities";
import { organizationRoles, type OrganizationRole } from "@/config/roles";
import type { EmploymentType } from "@/lib/attendance";

/**
 * 공지 대상 — 0-J J4(17f §3-4). 대상은 역할 이름이 아니라 **단계 · 고용 형태 · 팀** 세 칸으로 고른다.
 * 한 칸 안은 OR(관리자 또는 매니저), 칸끼리는 AND(스태프 단계이면서 시급). 빈 칸은 제한 없음 — 세 칸이 모두 비면 아무도 아니다.
 * DB 쪽 같은 판정은 `public.is_announcement_target`(202612170101) — 공지 읽기 · 댓글 · 팝업 · 읽음 RLS 가 쓴다.
 * 순수 모듈 — 세션 · 쿠키 없이 데이터만 받는다(모바일 · 관리자 · 알림 · 사진 경로, 앞으로 RN API 가 같이 쓴다).
 */

export const EMPLOYMENT_TYPES = ["hourly", "salaried"] as const satisfies readonly EmploymentType[];

export type AnnouncementTargetSets = {
  tiers: OrgTier[];
  employmentTypes: EmploymentType[];
  teamIds: string[];
};

export type AnnouncementTarget = AnnouncementTargetSets & {
  /** `roles` = 「고른 사람만」(J6 에서 이름을 바꾼다). */
  scope: "everyone" | "roles";
};

/** 받는 사람 판정에 필요한 멤버 한 사람 — 활성 멤버십의 단계 · 그날 고용 형태 · 소속 팀. */
export type AnnouncementAudienceMember = {
  userId: string;
  tier: OrgTier;
  employmentType: EmploymentType;
  teamId: string | null;
};

export type AnnouncementTargetRow = {
  target_scope: "everyone" | "roles";
  target_tiers?: readonly string[] | null;
  target_employment_types?: readonly string[] | null;
  target_team_ids?: readonly string[] | null;
};

const isTier = (v: string): v is OrgTier => (ORG_TIERS as readonly string[]).includes(v);
const isEmployment = (v: string): v is EmploymentType => (EMPLOYMENT_TYPES as readonly string[]).includes(v);
const isRole = (v: string): v is OrganizationRole => (organizationRoles as readonly string[]).includes(v);

/**
 * 옛 역할 고르기 → 새 대상(지난 공지 옮기기 · 작성 창 칩 저장). SQL `announcement_target_tiers_from_roles` ·
 * `announcement_target_employment_from_roles` 와 같은 규칙(짝 확인 = md5, j4 시험 · guard-sim):
 * 단계 = 고른 역할의 기본 단계 모음. 고용 형태 = 고른 역할이 모두 스태프 단계이고 그중 한쪽(아르바이트 / 직원)만일 때만
 * 시급 / 시급 아님, 그 밖엔 제한 없음. 팀 = 없음.
 */
export function announcementTargetFromRoles(roles: readonly string[]): AnnouncementTargetSets {
  const picked = organizationRoles.filter((role) => roles.includes(role));
  const tierSet = new Set(picked.map((role) => defaultTierForRole(role)));
  const tiers = ORG_TIERS.filter((tier) => tierSet.has(tier));
  let employmentTypes: EmploymentType[] = [];
  if (tiers.length === 1 && tiers[0] === "staff") {
    const partTime = picked.includes("part_time_staff");
    const other = picked.some((role) => role !== "part_time_staff");
    if (partTime && !other) employmentTypes = ["hourly"];
    else if (!partTime && other) employmentTypes = ["salaried"];
  }
  return { tiers, employmentTypes, teamIds: [] };
}

/** 작성 창(역할 칩 — 모양 그대로, J4)에서 고른 것 → 새 대상. 전체면 세 칸 모두 비움. */
export function announcementTargetFromPicker(scope: "everyone" | "roles", roles: readonly string[]): AnnouncementTarget {
  if (scope === "everyone") return { scope, tiers: [], employmentTypes: [], teamIds: [] };
  return { scope, ...announcementTargetFromRoles(roles) };
}

/**
 * 저장할 칸 — 새 대상 세 칸 + 옛 `target_roles`(J6 에서 지울 때까지 같이 쓴다: 옛 앱 · 되돌리기 스크립트가 읽는다).
 * DB 트리거 `announcements_sync_target` 은 세 칸을 같이 보내면 덮어쓰지 않는다.
 */
export function announcementTargetColumns(target: AnnouncementTarget, roles: readonly OrganizationRole[]) {
  return {
    target_scope: target.scope,
    target_roles: target.scope === "roles" ? [...roles] : [],
    target_tiers: [...target.tiers],
    target_employment_types: [...target.employmentTypes],
    target_team_ids: [...target.teamIds],
  };
}

/** 127가지 역할 조합의 규칙 지문(시험 · SQL 짝 확인용). 줄 = `역할들>단계들|고용 형태들`. */
export function announcementTargetCanonical(): string {
  const lines: string[] = [];
  for (let mask = 1; mask < 1 << organizationRoles.length; mask += 1) {
    const roles = organizationRoles.filter((_, i) => (mask & (1 << i)) !== 0);
    const target = announcementTargetFromRoles(roles);
    lines.push(`${roles.join(",")}>${target.tiers.join(",")}|${target.employmentTypes.join(",")}`);
  }
  return lines.join("\n");
}

/** DB 줄 → 대상. 모르는 값은 버린다. */
export function announcementTargetFromRow(row: AnnouncementTargetRow): AnnouncementTarget {
  return {
    scope: row.target_scope,
    tiers: ORG_TIERS.filter((tier) => (row.target_tiers ?? []).includes(tier)),
    employmentTypes: EMPLOYMENT_TYPES.filter((type) => (row.target_employment_types ?? []).includes(type)),
    teamIds: [...new Set(row.target_team_ids ?? [])],
  };
}

/** 이 멤버가 공지 대상인가. 멤버가 아니면(null) 아니다. */
export function isAnnouncementTarget(target: AnnouncementTarget, member: AnnouncementAudienceMember | null): boolean {
  if (!member) return false;
  if (target.scope === "everyone") return true;
  const { tiers, employmentTypes, teamIds } = target;
  if (tiers.length === 0 && employmentTypes.length === 0 && teamIds.length === 0) return false;
  if (tiers.length > 0 && !tiers.includes(member.tier)) return false;
  if (employmentTypes.length > 0 && !employmentTypes.includes(member.employmentType)) return false;
  if (teamIds.length > 0 && (!member.teamId || !teamIds.includes(member.teamId))) return false;
  return true;
}

/** 받는 사람 목록 — 쓴 사람(`authorUserId`)은 뺀다(읽음 분모 · 알림 · 「받는 사람 n명」이 같은 함수). */
export function announcementAudience<T extends AnnouncementAudienceMember>(
  target: AnnouncementTarget,
  members: readonly T[],
  authorUserId: string | null,
): T[] {
  return members.filter((member) => member.userId !== authorUserId && isAnnouncementTarget(target, member));
}

/**
 * 받는 사람 수 — 쓴 사람(대상이면)을 뺀 수. 패널 분모 · 작성 창 「받는 사람 n명」 · 상세 읽음 현황이 같은 규칙.
 * 서버에서만 센다(멤버마다의 고용 형태 · 단계는 화면으로 보내지 않는다 — 0-J J4 리뷰 M2).
 */
export function announcementRecipientCount(
  target: AnnouncementTarget,
  members: readonly AnnouncementAudienceMember[],
  authorUserId: string | null,
): number {
  return announcementAudience(target, members, authorUserId).length;
}

/** 대상 하나를 가리키는 글자 — 작성 창이 고른 칩과 서버가 미리 센 수를 잇는다(같은 대상 = 같은 글자). */
export function announcementTargetKey(target: AnnouncementTarget): string {
  if (target.scope === "everyone") return "everyone";
  const sorted = (values: readonly string[]) => [...values].sort().join(",");
  return `roles|${sorted(target.tiers)}|${sorted(target.employmentTypes)}|${sorted(target.teamIds)}`;
}

/** 작성 창(역할 칩)에서 고를 수 있는 모든 대상 — 「전체」 · 아무 칩도 안 고름 · 역할 조합 127가지(겹치면 하나). */
export function announcementPickerTargets(): AnnouncementTarget[] {
  const byKey = new Map<string, AnnouncementTarget>();
  const add = (target: AnnouncementTarget) => byKey.set(announcementTargetKey(target), target);
  add(announcementTargetFromPicker("everyone", []));
  add(announcementTargetFromPicker("roles", []));
  for (let mask = 1; mask < 1 << organizationRoles.length; mask += 1) {
    add(announcementTargetFromPicker("roles", organizationRoles.filter((_, i) => (mask & (1 << i)) !== 0)));
  }
  return [...byKey.values()];
}

/**
 * 작성 창용 「받는 사람 n명」 — 고를 수 있는 대상마다 서버가 센 수(쓴 사람 뺌). 화면에는 이 숫자 표만 간다.
 */
export function announcementPickerRecipientCounts(
  members: readonly AnnouncementAudienceMember[],
  authorUserId: string | null,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const target of announcementPickerTargets()) {
    counts[announcementTargetKey(target)] = announcementRecipientCount(target, members, authorUserId);
  }
  return counts;
}

/** 역할 문자열 목록에서 조직 역할만 남긴다(작성 창 · 액션 입력 검사). */
export function organizationRolesOnly(values: readonly string[]): OrganizationRole[] {
  return values.filter(isRole);
}

export { isEmployment as isEmploymentTypeValue, isTier as isOrgTierValue };
