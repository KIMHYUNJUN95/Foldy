import {
  memberEmploymentLabel,
  memberTeamLabel,
  memberTierLabel,
  type MemberDescriptor,
  type MemberLabelCopy,
} from "@/lib/member-descriptor";

/**
 * 직원 목록(모바일) 묶음 · 이름 옆 글자 · 상세 글자 — 0-J J6c(17g §7-1). 옛 역할은 쓰지 않는다.
 * - 묶음: 아르바이트(시급)는 팀과 상관없이 「아르바이트」, 그 밖은 팀 종류(사무실 · 현장 정직원), 팀이 없으면 「팀 없음」.
 *   고용 이력이 없는 사람을 아르바이트로 짐작하지 않는다(빈 회사 · 다른 회사).
 * - 이름 옆: 어드민 · 매니저 · 개발자만 단계 이름. 스태프는 안 그린다.
 * - 태블릿 상세: 「단계 · 고용 형태 · 팀」.
 */
export type DirectoryGroupId = "office" | "field" | "part" | "noTeam";

export const DIRECTORY_GROUP_ORDER: readonly DirectoryGroupId[] = ["office", "field", "part", "noTeam"];

export function directoryGroupOf(d: MemberDescriptor): DirectoryGroupId {
  if (d.employmentType === "hourly") return "part";
  if (d.teamKind === "office") return "office";
  if (d.teamKind === "field") return "field";
  return "noTeam";
}

/** 묶음 안 순서 — 나 먼저(부르는 쪽), 그다음 단계(어드민 · 매니저 · 스태프 · 모름). 개발자 표시는 글자에만(J-D7) — 순서에 안 섞는다. */
export function directoryTierRank(d: MemberDescriptor): number {
  if (d.tier === "admin") return 0;
  if (d.tier === "manager") return 1;
  if (d.tier === "staff") return 2;
  return 3;
}

export function directoryNameTag(d: MemberDescriptor, c: MemberLabelCopy): string {
  if (d.isDeveloper || d.tier === "admin" || d.tier === "manager") return memberTierLabel(d, c);
  return "";
}

export function directoryDetailLabel(d: MemberDescriptor, c: MemberLabelCopy): string {
  return [memberTierLabel(d, c), memberEmploymentLabel(d, c), memberTeamLabel(d, c)].filter(Boolean).join(" · ");
}
