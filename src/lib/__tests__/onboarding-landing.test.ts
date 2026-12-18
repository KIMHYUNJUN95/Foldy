import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import {
  decideMembershipLanding,
  defaultModeForMembership,
  defaultRouteForMembership,
  OPS_HOME_PATH,
} from "@/lib/onboarding-landing";
import { landingOfMembership } from "@/lib/active-organization";

// 순수 판정(쿠키 · redirect · DB 없음) — 웹 온보딩과 앱 Bearer API 가 같이 쓴다(planning/23 §6-1).
const base = { activeMembership: null, isPlatformOperator: false, hasSuspendedMembership: false, hasRemovedMembership: false };

describe("defaultRouteForMembership — 단계 표에 대시보드 권한이 있을 때만, 그다음 팀 종류 · 팀 없으면 어드민(0-J J6c · 17g §2, 2026-12-18 바로잡음)", () => {
  it.each([
    // 사무 팀 — 단계 표에 admin_web.access 가 있는 단계만 대시보드(스태프는 들어갈 수도 없으니 모바일)
    { tier: "admin", teamKind: "office", route: "/admin" },
    { tier: "manager", teamKind: "office", route: "/admin" },
    { tier: "staff", teamKind: "office", route: "/mobile" },
    { tier: "admin", teamKind: "field", route: "/mobile" },
    { tier: "manager", teamKind: "field", route: "/mobile" },
    { tier: "staff", teamKind: "field", route: "/mobile" },
    // 팀 없음 → 단계: 어드민만 대시보드
    { tier: "admin", teamKind: null, route: "/admin" },
    { tier: "manager", teamKind: null, route: "/mobile" },
    { tier: "staff", teamKind: null, route: "/mobile" },
    // 단계도 모름 → 모바일(어드민 화면을 잘못 열지 않는 쪽)
    { tier: null, teamKind: null, route: "/mobile" },
    { tier: null, teamKind: "office", route: "/mobile" },
  ] as const)("$tier · $teamKind → $route", ({ tier, teamKind, route }) => {
    expect(defaultRouteForMembership({ tier, teamKind })).toBe(route);
    expect(defaultModeForMembership({ tier, teamKind })).toBe(route === "/admin" ? "admin" : "mobile");
  });

  it("빈 회사(팀 · 이력 없음)의 첫 어드민은 대시보드, 첫 스태프는 모바일", () => {
    expect(defaultRouteForMembership(landingOfMembership({ tier: "admin", teams: null }))).toBe("/admin");
    expect(defaultRouteForMembership(landingOfMembership({ tier: "staff", teams: null }))).toBe("/mobile");
  });

  it("멤버십 줄 → 판정 입력: 모르는 팀 종류 · 단계는 null", () => {
    expect(landingOfMembership({ tier: "manager", teams: { kind: "office" } })).toEqual({ tier: "manager", teamKind: "office" });
    expect(landingOfMembership({ tier: "boss", teams: { kind: "warehouse" } })).toEqual({ tier: null, teamKind: null });
    expect(landingOfMembership({ tier: null, teams: null })).toEqual({ tier: null, teamKind: null });
  });
});

describe("decideMembershipLanding", () => {
  it("활성 회사 멤버십이 있으면 운영자여도 그 멤버십의 기본 화면으로 간다(0-G G-D1)", () => {
    expect(
      decideMembershipLanding({ ...base, activeMembership: { tier: "admin", teamKind: "office" }, isPlatformOperator: true }),
    ).toEqual({ kind: "membership", redirectTo: "/admin" });
    expect(decideMembershipLanding({ ...base, activeMembership: { tier: "staff", teamKind: "field" } })).toEqual({
      kind: "membership",
      redirectTo: "/mobile",
    });
    // 현장 팀 어드민은 모바일(Haru 현장 관리자 → 어드민 단계가 된 사람 — 예전 역할 판정과 같은 도착)
    expect(decideMembershipLanding({ ...base, activeMembership: { tier: "admin", teamKind: "field" } }).kind).toBe("membership");
  });

  it("활성 멤버십 없는 활성 운영자 → /ops 만(operatorOnly)", () => {
    expect(decideMembershipLanding({ ...base, isPlatformOperator: true })).toEqual({
      kind: "operator_only",
      redirectTo: OPS_HOME_PATH,
    });
  });

  it("운영자가 아니면 정지 → 제외 → 소속 없음 순서", () => {
    expect(decideMembershipLanding({ ...base, hasSuspendedMembership: true, hasRemovedMembership: true })).toEqual({ kind: "suspended" });
    expect(decideMembershipLanding({ ...base, hasRemovedMembership: true })).toEqual({ kind: "removed" });
    expect(decideMembershipLanding(base)).toEqual({ kind: "needs_membership" });
  });

  it("정지된 소속이 있어도 운영자면 /ops (회사 화면으로는 못 감)", () => {
    expect(decideMembershipLanding({ ...base, isPlatformOperator: true, hasSuspendedMembership: true }).kind).toBe("operator_only");
  });
});
