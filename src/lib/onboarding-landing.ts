// 로그인 뒤 「어디로 들어가나」 순수 판정 — 쿠키 · redirect · DB 없음. 웹 온보딩(`getOnboardingState`)이 I/O 를 하고 이 함수를
// 부른다. 앱 Bearer API 도 같은 판정을 다시 쓴다(설계 규칙 docs/planning/23 §6-1).

import type { Role } from "@/config/roles";
import { defaultsToAdminSurface } from "@/config/roles";

/** 회사 멤버십이 없는 플랫폼 운영자의 빈 자리(0-G G1). */
export const OPS_HOME_PATH = "/ops";

export function getDefaultRouteForRole(role: Role) {
  // 기본 도착 화면(현장 역할 → /mobile, /admin 에도 접근 가능하더라도).
  return defaultsToAdminSurface(role) ? "/admin" : "/mobile";
}

export type MembershipLandingInput = {
  /** 고른 활성 회사 멤버십의 역할(`resolveActiveMembership`) — 없으면 null. */
  activeMembershipRole: Role | null;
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
  // 0-G G-D1: 운영자도 회사 멤버면 **그 멤버십 역할**로 들어간다(운영자 모자는 회사 안에서 힘이 없다).
  if (input.activeMembershipRole) {
    return { kind: "membership", redirectTo: getDefaultRouteForRole(input.activeMembershipRole) };
  }
  // 회사 멤버십이 없는 운영자 — 가짜 회사("platform")로 들이지 않고 `/ops` 빈 자리로만 보낸다.
  if (input.isPlatformOperator) return { kind: "operator_only", redirectTo: OPS_HOME_PATH };
  if (input.hasSuspendedMembership) return { kind: "suspended" };
  if (input.hasRemovedMembership) return { kind: "removed" };
  return { kind: "needs_membership" };
}
