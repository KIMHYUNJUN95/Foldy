import { describe, expect, it } from "vitest";
import {
  authBanAction,
  canChangeTarget,
  deleteScope,
  removesLastOwner,
  targetLock,
} from "@/lib/user-management-guard";

// 0-G G1(17e §5-1 G-D1 · G-D4) — 대표 · 전무는 대표급 잠금. 0-J J-D3(J3 임시 문): 어드민 · 매니저 단계(또는 단계를 모름)는 「단계」 잠금 —
// 매니저는 스태프 단계만 바꾼다.
describe("targetLock", () => {
  it("owner · 전무는 대표급", () => {
    expect(targetLock({ role: "owner", tier: "admin" })).toBe("top");
    expect(targetLock({ role: "senior_managing_director", tier: "admin" })).toBe("top");
  });
  it("어드민 · 매니저 단계는 단계 잠금, 스태프 단계는 잠금 없음", () => {
    expect(targetLock({ role: "office_admin", tier: "admin" })).toBe("tier");
    expect(targetLock({ role: "field_manager", tier: "manager" })).toBe("tier");
    expect(targetLock({ role: "staff", tier: "staff" })).toBeNull();
    expect(targetLock({ role: "part_time_staff", tier: "staff" })).toBeNull();
  });
  it("단계를 모르면(값 없음) 잠근다 — 닫힌 쪽으로", () => {
    expect(targetLock({ role: "staff" })).toBe("tier");
    expect(targetLock({ role: "staff", tier: null })).toBe("tier");
  });
});

describe("canChangeTarget", () => {
  const manager = { topAdminInOrg: false, adminTier: false };
  const admin = { topAdminInOrg: false, adminTier: true };
  const topAdmin = { topAdminInOrg: true, adminTier: true };
  it("매니저 단계는 스태프 단계만 바꾼다(J-D3)", () => {
    expect(canChangeTarget(manager, "top")).toBe(false);
    expect(canChangeTarget(manager, "tier")).toBe(false);
    expect(canChangeTarget(manager, null)).toBe(true);
  });
  it("어드민 단계는 어드민 · 매니저 단계까지, 대표급은 못 바꾼다", () => {
    expect(canChangeTarget(admin, "top")).toBe(false);
    expect(canChangeTarget(admin, "tier")).toBe(true);
    expect(canChangeTarget(admin, null)).toBe(true);
  });
  it("그 회사 대표급은 모두 바꿀 수 있다", () => {
    expect(canChangeTarget(topAdmin, "top")).toBe(true);
    expect(canChangeTarget(topAdmin, "tier")).toBe(true);
    expect(canChangeTarget(topAdmin, null)).toBe(true);
  });
});

describe("removesLastOwner", () => {
  const owner = { role: "owner", status: "active" };
  it("마지막 활성 owner 의 강등 · 비활성 · 삭제를 잡는다", () => {
    expect(removesLastOwner({ target: owner, change: { role: "office_admin" }, activeOwnerCount: 1 })).toBe(true);
    expect(removesLastOwner({ target: owner, change: { status: "suspended" }, activeOwnerCount: 1 })).toBe(true);
    expect(removesLastOwner({ target: owner, change: { delete: true }, activeOwnerCount: 1 })).toBe(true);
  });
  it("owner 로 남는 변경이나 다른 owner 가 있으면 통과", () => {
    expect(removesLastOwner({ target: owner, change: { role: "owner" }, activeOwnerCount: 1 })).toBe(false);
    expect(removesLastOwner({ target: owner, change: { status: "active" }, activeOwnerCount: 1 })).toBe(false);
    expect(removesLastOwner({ target: owner, change: { delete: true }, activeOwnerCount: 2 })).toBe(false);
  });
  it("owner 가 아니거나 이미 비활성인 대상은 해당 없음", () => {
    expect(removesLastOwner({ target: { role: "senior_managing_director", status: "active" }, change: { delete: true }, activeOwnerCount: 0 })).toBe(false);
    expect(removesLastOwner({ target: { role: "owner", status: "suspended" }, change: { delete: true }, activeOwnerCount: 0 })).toBe(false);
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
