import type { OrgTier } from "@/config/capabilities";
import type { EmploymentType } from "@/lib/attendance";
import type { TeamKind } from "@/lib/work-conditions";

/**
 * 사람을 나타내는 값 — 단계 · 팀 종류 · 고용 형태(17g §7-1). 화면 이름 글자는 여기 한 곳에서 만든다.
 * 순수 모듈(클라이언트 · 서버 공용). 서버 읽기는 `member-descriptor-server.ts`.
 */
export type MemberDescriptor = {
  tier: OrgTier | null;
  /** 팀이 없으면 null(빈 회사) — 「미지정」. */
  teamKind: TeamKind | null;
  /** 고용 형태를 읽지 않은 화면은 null. */
  employmentType: EmploymentType | null;
  /** 활성 플랫폼 운영자면 단계 대신 「개발자」(J-D7, 표시만). */
  isDeveloper: boolean;
};

/** `dictionary.admin.users.console` 에서 쓰는 키만. */
export type MemberLabelCopy = {
  wTierAdmin: string;
  wTierManager: string;
  wTierStaff: string;
  wTierDeveloper: string;
  empSalaried: string;
  empHourly: string;
  teamFieldOption: string;
  teamOfficeOption: string;
  teamUnassigned: string;
  colTier: string;
  colTeam: string;
  colEmployment: string;
};

export const EMPTY_MEMBER_DESCRIPTOR: MemberDescriptor = {
  tier: null,
  teamKind: null,
  employmentType: null,
  isDeveloper: false,
};

export function memberTierLabel(d: MemberDescriptor, c: MemberLabelCopy): string {
  if (d.isDeveloper) return c.wTierDeveloper;
  if (d.tier === "admin") return c.wTierAdmin;
  if (d.tier === "manager") return c.wTierManager;
  if (d.tier === "staff") return c.wTierStaff;
  return "";
}

export function memberTeamLabel(d: MemberDescriptor, c: MemberLabelCopy): string {
  if (d.teamKind === "office") return c.teamOfficeOption;
  if (d.teamKind === "field") return c.teamFieldOption;
  return c.teamUnassigned;
}

export function memberEmploymentLabel(d: MemberDescriptor, c: MemberLabelCopy): string {
  if (d.employmentType === "hourly") return c.empHourly;
  if (d.employmentType === "salaried") return c.empSalaried;
  return "";
}

function join(parts: string[]): string {
  return parts.filter(Boolean).join(" · ") || "—";
}

/** 「단계 · 팀」 — 연차 · 공지 읽은 사람. */
export function memberTierTeamLabel(d: MemberDescriptor, c: MemberLabelCopy): string {
  return join([memberTierLabel(d, c), memberTeamLabel(d, c)]);
}

/** 「단계 · 고용 형태」 — 근태 · 시급 · 배정 설정 사람별. */
export function memberTierEmploymentLabel(d: MemberDescriptor, c: MemberLabelCopy): string {
  return join([memberTierLabel(d, c), memberEmploymentLabel(d, c)]);
}

/** 표 머리글 「단계 · 팀」. */
export function memberTierTeamHeader(c: MemberLabelCopy): string {
  return `${c.colTier} · ${c.colTeam}`;
}

/** 표 머리글 「단계 · 고용 형태」. */
export function memberTierEmploymentHeader(c: MemberLabelCopy): string {
  return `${c.colTier} · ${c.colEmployment}`;
}
