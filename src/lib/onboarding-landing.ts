// 로그인 뒤 「어디로 들어가나」 순수 판정 — 쿠키 · redirect · DB 없음. 웹 온보딩(`getOnboardingState`)이 I/O 를 하고 이 함수를
// 부른다. 앱 Bearer API 도 같은 판정을 다시 쓴다(설계 규칙 docs/planning/23 §6-1).

import { tierCan, type OrgTier } from "@/config/capabilities";
import type { AppMode } from "@/config/routes";

/** 회사 멤버십이 없는 플랫폼 운영자의 빈 자리(0-G G1). */
export const OPS_HOME_PATH = "/ops";

export type TeamKind = "office" | "field";

/** 도착을 정하는 멤버십 값 — 단계 + 소속 팀 종류(0-J J6c, 17g §4). 둘 다 없을 수 있다(새 회사 · 팀 없음). */
export type LandingMembership = { tier: OrgTier | null; teamKind: TeamKind | null };

/**
 * 기본 도착 화면(0-J J6c, 2026-12-18 바로잡음) — 그 단계의 권한표(`TIER_CAPABILITIES`)에 `admin_web.access` 가 있을 때만 대시보드 후보.
 * 후보 중 사무 팀 → 대시보드, 팀이 없으면 어드민 단계만 대시보드. 현장 팀 · 권한 없음 · 단계 모름 → 모바일. 역할 이름은 보지 않는다.
 * 도착을 정하는 곳은 이 함수 하나다(세션 `preferredMode` · 회사 바꾸기 · 가입 뒤 도착).
 */
export function defaultModeForMembership(input: LandingMembership): AppMode {
  if (input.tier === null || !tierCan(input.tier, "admin_web.access")) return "mobile";
  if (input.teamKind === "office") return "admin";
  if (input.teamKind === null && input.tier === "admin") return "admin";
  return "mobile";
}

export function defaultRouteForMembership(input: LandingMembership): "/admin" | "/mobile" {
  return defaultModeForMembership(input) === "admin" ? "/admin" : "/mobile";
}

export type MembershipLandingInput = {
  /** 고른 활성 회사 멤버십(`resolveActiveMembership`)의 단계 · 팀 종류 — 없으면 null. */
  activeMembership: LandingMembership | null;
  /** 활성 플랫폼 운영자(`platform_admins.is_active`)인가. */
  isPlatformOperator: boolean;
  hasSuspendedMembership: boolean;
  hasRemovedMembership: boolean;
};

export type MembershipLanding =
  | { kind: "membership"; redirectTo: string }
  | { kind: "operator_only"; redirectTo: typeof OPS_HOME_PATH }
  | { kind: "suspended" }
  | { kind: "removed" }
  | { kind: "needs_membership" };

export function decideMembershipLanding(input: MembershipLandingInput): MembershipLanding {
  // 0-G G-D1: 운영자도 회사 멤버면 **그 멤버십**으로 들어간다(운영자 모자는 회사 안에서 힘이 없다).
  if (input.activeMembership) {
    return { kind: "membership", redirectTo: defaultRouteForMembership(input.activeMembership) };
  }
  // 회사 멤버십이 없는 운영자 — 가짜 회사("platform")로 들이지 않고 `/ops` 빈 자리로만 보낸다.
  if (input.isPlatformOperator) return { kind: "operator_only", redirectTo: OPS_HOME_PATH };
  if (input.hasSuspendedMembership) return { kind: "suspended" };
  if (input.hasRemovedMembership) return { kind: "removed" };
  return { kind: "needs_membership" };
}
