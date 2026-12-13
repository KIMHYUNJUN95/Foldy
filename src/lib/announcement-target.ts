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
 * 저장할 칸 — 새 대상 세 칸 + 옛 `target_roles`. J5 ⑤ 작성 창은 `roles` 를 비워 보낸다(`target_roles = []`) — 역할로
 * 되돌릴 수 없는 대상(팀 · 단계)이라서. 그래서 J5 로 저장한 공지는 옛 칸만 읽는 코드(되돌린 J4 앱 ·
 * `scripts/dev/0j-j5-rollback.sql` 뒤)에서 대상 칸이 비고 · 모바일은 일반 글자 · J4 작성 창은 저장을 막거나 팀을 덮는다
 * (되돌리기 머리말 · 07 참고). 칸은 J6 에서 지운다. DB 트리거 `announcements_sync_target` 은 세 칸을 같이 보내면 덮어쓰지 않는다.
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

/**
 * 두 대상이 같은가 — 범위 · 단계 · 고용 형태 · 팀을 순서 · 중복과 상관없이 비교한다(J5 ⑤ 고치기 2).
 * 게시 중 공지를 대상 그대로 고칠 때 서버가 받는 사람 수를 다시 세지 않을지 판정하는 데 쓴다 — 기준은 DB 에 저장된 값.
 */
export function announcementTargetsEqual(a: AnnouncementTarget, b: AnnouncementTarget): boolean {
  if (a.scope !== b.scope) return false;
  if (a.scope === "everyone") return true;
  const same = (x: readonly string[], y: readonly string[]) => {
    const sx = new Set(x);
    const sy = new Set(y);
    return sx.size === sy.size && [...sx].every((v) => sy.has(v));
  };
  return same(a.tiers, b.tiers) && same(a.employmentTypes, b.employmentTypes) && same(a.teamIds, b.teamIds);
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

const TEAM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 한 공지에 고를 수 있는 팀 수 상한 — 입력 크기 막기(회사 팀 수보다 넉넉히). */
export const MAX_ANNOUNCEMENT_TARGET_TEAMS = 100;

/** 클라이언트가 보낸 그대로 — 타입을 믿지 않는다(서버 액션 입력은 아무 JSON 이나 올 수 있다). */
export type AnnouncementTargetInput = {
  scope: unknown;
  tiers: unknown;
  employmentTypes: unknown;
  teamIds: unknown;
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * 작성 창(J5 ⑤ 단계 · 고용 형태 · 팀 고르기) 입력 → 대상. 모양만 본다(팀이 이 회사 것인지는 서버 액션이 DB 로 확인).
 * 배열이 아니거나 글자가 아닌 값, 모르는 단계 · 고용 형태, uuid 가 아닌 팀 id, 너무 많은 팀,
 * 「골라서」인데 세 칸이 모두 비었으면 null(액션은 `invalid_target` — 500 이 나지 않게 맨 먼저 모양을 본다).
 * 「전체」면 세 칸을 비운다. 순서는 단계 · 고용 형태는 정해진 순서, 팀은 고른 순서(중복 제거).
 */
export function announcementTargetFromInput(input: AnnouncementTargetInput): AnnouncementTarget | null {
  if (!input || typeof input !== "object" || typeof input.scope !== "string") return null;
  if (input.scope === "everyone") return { scope: "everyone", tiers: [], employmentTypes: [], teamIds: [] };
  if (input.scope !== "roles") return null;
  const { tiers: rawTiers, employmentTypes: rawEmp, teamIds: rawTeams } = input;
  if (!isStringArray(rawTiers) || !isStringArray(rawEmp) || !isStringArray(rawTeams)) return null;
  if (rawTeams.length > MAX_ANNOUNCEMENT_TARGET_TEAMS * 2) return null;
  if (!rawTiers.every(isTier) || !rawEmp.every(isEmployment)) return null;
  const teamIds = [...new Set(rawTeams)];
  if (teamIds.length > MAX_ANNOUNCEMENT_TARGET_TEAMS || !teamIds.every((id) => TEAM_ID_RE.test(id))) return null;
  const tiers = ORG_TIERS.filter((tier) => rawTiers.includes(tier));
  const employmentTypes = EMPLOYMENT_TYPES.filter((type) => rawEmp.includes(type));
  if (tiers.length === 0 && employmentTypes.length === 0 && teamIds.length === 0) return null;
  return { scope: "roles", tiers, employmentTypes, teamIds };
}

/**
 * 저장해도 되는 팀인가 — 지금 이 회사의 팀이거나, 이미 이 공지에 들어 있던 팀(지워진 팀을 그대로 두고 다시 저장).
 * 새로 넣는 팀이 다른 회사 것 · 없는 것이면 false. DB 트리거(23514)와 같은 규칙을 먼저 본다.
 */
export function announcementTeamsAllowed(
  teamIds: readonly string[],
  orgTeamIds: ReadonlySet<string>,
  previousTeamIds: readonly string[],
): boolean {
  return teamIds.every((id) => orgTeamIds.has(id) || previousTeamIds.includes(id));
}

/**
 * 원래 팀이 몰래 빠지지 않았나(J5 ⑤ 고치기 M2) — 수정 전 공지의 팀은 새 대상에 그대로 있거나, 사용자가 직접 뺀 목록
 * (`removed`)에 있어야 한다. 화면이 이름을 못 찾아 버린 id 가 있으면 false → 저장 거절(대상이 넓어지는 것을 막는다).
 * 「전체」로 바꾼 저장은 범위를 직접 바꾼 것이라 보지 않는다(부르는 쪽이 `roles` 일 때만 부른다).
 */
export function announcementTeamsKept(
  previousTeamIds: readonly string[],
  nextTeamIds: readonly string[],
  removed: unknown,
): boolean {
  const removedIds = isStringArray(removed) ? removed : [];
  return previousTeamIds.every((id) => nextTeamIds.includes(id) || removedIds.includes(id));
}

/** 역할 문자열 목록에서 조직 역할만 남긴다(작성 창 · 액션 입력 검사). */
export function organizationRolesOnly(values: readonly string[]): OrganizationRole[] {
  return values.filter(isRole);
}

export { isEmployment as isEmploymentTypeValue, isTier as isOrgTierValue };
