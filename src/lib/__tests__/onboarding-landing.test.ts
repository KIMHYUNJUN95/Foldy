import { describe, expect, it } from "vitest";
import { decideMembershipLanding, OPS_HOME_PATH } from "@/lib/onboarding-landing";

// 순수 판정(쿠키 · redirect · DB 없음) — 웹 온보딩과 앱 Bearer API 가 같이 쓴다(planning/23 §6-1).
const base = { activeMembershipRole: null, isPlatformOperator: false, hasSuspendedMembership: false, hasRemovedMembership: false };

describe("decideMembershipLanding", () => {
  it("활성 회사 멤버십이 있으면 운영자여도 그 멤버십 역할의 기본 화면으로 간다(0-G G-D1)", () => {
    expect(decideMembershipLanding({ ...base, activeMembershipRole: "owner", isPlatformOperator: true })).toEqual({
      kind: "membership",
      redirectTo: "/admin",
    });
    expect(decideMembershipLanding({ ...base, activeMembershipRole: "part_time_staff" })).toEqual({
      kind: "membership",
      redirectTo: "/mobile",
    });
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
