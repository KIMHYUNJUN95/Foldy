import { describe, expect, it } from "vitest";
import {
  authBanAction,
  canChangeTarget,
  deleteScope,
  removesLastOwner,
  targetLock,
} from "@/lib/user-management-guard";

// 0-J J3c(2026-12-10 「대표 역할 없음 · 맨 위 = 어드민 단계」) — 대상 잠금은 단계만 본다: 어드민 · 매니저 단계(또는 단계를 모름)는
// 「단계」 잠금이라 어드민 단계만 바꾼다. 매니저는 스태프 단계만 바꾼다(J-D3).
describe("targetLock", () => {
  it("어드민 · 매니저 단계는 단계 잠금, 스태프 단계는 잠금 없음", () => {
    expect(targetLock({ tier: "admin" })).toBe("tier");
    expect(targetLock({ tier: "manager" })).toBe("tier");
    expect(targetLock({ tier: "staff" })).toBeNull();
  });
  it("단계를 모르면(값 없음 · 모르는 값) 잠근다 — 닫힌 쪽으로", () => {
    expect(targetLock({})).toBe("tier");
    expect(targetLock({ tier: null })).toBe("tier");
    expect(targetLock({ tier: "owner" })).toBe("tier");
  });
});

describe("canChangeTarget", () => {
  it("매니저 단계는 스태프 단계만 바꾼다(J-D3)", () => {
    expect(canChangeTarget("manager", "tier")).toBe(false);
    expect(canChangeTarget("manager", null)).toBe(true);
  });
  it("어드민 단계는 다른 어드민 · 매니저 단계까지 모두 바꾼다", () => {
    expect(canChangeTarget("admin", "tier")).toBe(true);
    expect(canChangeTarget("admin", null)).toBe(true);
  });
  it("스태프 단계 · 멤버십 없음은 잠긴 대상을 못 바꾼다(잠금 없는 대상은 user.manage 가 따로 막는다)", () => {
    expect(canChangeTarget("staff", "tier")).toBe(false);
    expect(canChangeTarget(null, "tier")).toBe(false);
    expect(canChangeTarget(null, null)).toBe(true);
  });
});

describe("removesLastOwner — 마지막 실제 어드민(어드민 단계 · 활성 운영자 빼고) 기준(0-J J3c)", () => {
  const admin = { tier: "admin", status: "active", platformOperator: false };
  const operatorAdmin = { tier: "admin", status: "active", platformOperator: true };
  it("마지막 실제 어드민의 단계 내리기 · 정지 · 내보내기 · 삭제를 잡는다", () => {
    expect(removesLastOwner({ target: admin, change: { tier: "manager" }, activeNonOperatorAdminCount: 1 })).toBe(true);
    expect(removesLastOwner({ target: admin, change: { tier: "staff" }, activeNonOperatorAdminCount: 1 })).toBe(true);
    expect(removesLastOwner({ target: admin, change: { status: "suspended" }, activeNonOperatorAdminCount: 1 })).toBe(true);
    expect(removesLastOwner({ target: admin, change: { status: "removed" }, activeNonOperatorAdminCount: 1 })).toBe(true);
    expect(removesLastOwner({ target: admin, change: { delete: true }, activeNonOperatorAdminCount: 1 })).toBe(true);
  });
  it("어드민으로 남는 변경이나 다른 실제 어드민이 있으면 통과", () => {
    expect(removesLastOwner({ target: admin, change: { tier: "admin" }, activeNonOperatorAdminCount: 1 })).toBe(false);
    expect(removesLastOwner({ target: admin, change: { status: "active" }, activeNonOperatorAdminCount: 1 })).toBe(false);
    expect(removesLastOwner({ target: admin, change: { delete: true }, activeNonOperatorAdminCount: 2 })).toBe(false);
    expect(removesLastOwner({ target: admin, change: { tier: "manager" }, activeNonOperatorAdminCount: 2 })).toBe(false);
  });
  it("운영자 어드민만 남으면 막는다(운영자는 세지 않음)", () => {
    expect(removesLastOwner({ target: admin, change: { tier: "manager" }, activeNonOperatorAdminCount: 1 })).toBe(true);
  });
  it("운영자 어드민을 빼는 건 실제 어드민이 남으면 통과, 없으면 막힘", () => {
    expect(removesLastOwner({ target: operatorAdmin, change: { delete: true }, activeNonOperatorAdminCount: 1 })).toBe(false);
    expect(removesLastOwner({ target: operatorAdmin, change: { delete: true }, activeNonOperatorAdminCount: 0 })).toBe(true);
  });
  it("어드민 단계가 아니거나 이미 비활성인 대상은 해당 없음", () => {
    expect(removesLastOwner({ target: { tier: "manager", status: "active", platformOperator: false }, change: { delete: true }, activeNonOperatorAdminCount: 0 })).toBe(false);
    expect(removesLastOwner({ target: { tier: "admin", status: "suspended", platformOperator: false }, change: { delete: true }, activeNonOperatorAdminCount: 0 })).toBe(false);
  });
});

describe("deleteScope", () => {
  it("다른 조직 멤버십이 있으면 이 조직 멤버십만, 없으면 계정 전체", () => {
    expect(deleteScope(1)).toBe("membership");
    expect(deleteScope(0)).toBe("account");
  });
});

describe("authBanAction", () => {
  it("다른 조직에 활성 멤버십이 있으면 비활성으로 바꿔도 로그인을 막지 않는다", () => {
    expect(authBanAction("suspended", 1)).toBe("keep");
    expect(authBanAction("removed", 2)).toBe("keep");
  });
  it("다른 조직에 활성 멤버십이 없으면 차단", () => {
    expect(authBanAction("suspended", 0)).toBe("ban");
    expect(authBanAction("invited", 0)).toBe("ban");
  });
  it("활성으로 바꾸면 항상 해제 — 바뀐 뒤 활성 멤버십이 생긴다", () => {
    expect(authBanAction("active", 0)).toBe("unban");
    expect(authBanAction("active", 3)).toBe("unban");
  });
});
