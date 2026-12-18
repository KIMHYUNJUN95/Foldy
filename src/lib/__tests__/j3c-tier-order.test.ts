import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { OrgTier } from "@/config/capabilities";
import * as gate from "@/lib/user-management-gate";
import { actorRankInOrg, isOrgAdminTier, rankOutranksTier } from "@/lib/user-management-gate";
import { canChangeTarget, removesLastOwner, targetLock } from "@/lib/user-management-guard";

// 0-J J3c — 「대표 역할 없음 · 맨 위 = 어드민 단계」(2026-12-10 사용자 결정). 순서는 단계 그대로: 어드민 > 매니저 > 스태프.
// 그 회사 활성 멤버인 운영자 = 어드민(J3 와 같은 규칙). 역할 이름은 보지 않는다.

type Actor = { orgTier: OrgTier; platformOperator: boolean };
const actors: (Actor & { rank: OrgTier })[] = [
  { orgTier: "admin", platformOperator: false, rank: "admin" },
  { orgTier: "manager", platformOperator: false, rank: "manager" },
  { orgTier: "staff", platformOperator: false, rank: "staff" },
  { orgTier: "admin", platformOperator: true, rank: "admin" },
  { orgTier: "staff", platformOperator: true, rank: "admin" },
];

describe("actorRankInOrg — 단계 그대로", () => {
  it.each(actors)("$orgTier · 운영자 $platformOperator → $rank", (a) => {
    expect(actorRankInOrg(a)).toBe(a.rank);
    // 순서 ≠ 권한: 운영자 멤버는 어드민 순서지만 어드민 전용 권한은 없다(수정 1차).
    expect(isOrgAdminTier(a)).toBe(a.orgTier === "admin" && !a.platformOperator);
  });
  it("멤버십이 없으면(지원 보기 세션 포함) 운영자여도 순서 없음 — 어드민 전용 판정은 모두 false(R-J23)", () => {
    expect(actorRankInOrg({ orgTier: null, platformOperator: true })).toBeNull();
    expect(actorRankInOrg({ orgTier: null, platformOperator: false })).toBeNull();
    expect(isOrgAdminTier({ orgTier: null, platformOperator: true })).toBe(false);
  });
});

describe("rankOutranksTier", () => {
  it("엄격히 높을 때만, 순서 없음은 아무것도", () => {
    const tiers: OrgTier[] = ["admin", "manager", "staff"];
    expect(tiers.map((t) => rankOutranksTier("admin", t))).toEqual([false, true, true]);
    expect(tiers.map((t) => rankOutranksTier("manager", t))).toEqual([false, false, true]);
    expect(tiers.map((t) => rankOutranksTier("staff", t))).toEqual([false, false, false]);
    expect(tiers.map((t) => rankOutranksTier(null, t))).toEqual([false, false, false]);
  });
});

describe("역할 고르기 없음(0-J J6c) — 단계 바꾸기 순서는 rankOutranksTier 하나", () => {
  it("rolesAssignableBy 는 지웠다", () => {
    expect("rolesAssignableBy" in gate).toBe(false);
  });
});

describe("targetLock · canChangeTarget — 어드민 · 매니저 단계 대상은 어드민만", () => {
  it("대상 잠금은 단계만 본다 — 스태프만 열림, 단계를 못 읽으면 닫힘", () => {
    expect(targetLock({ tier: "admin" })).toBe("tier");
    expect(targetLock({ tier: "manager" })).toBe("tier");
    expect(targetLock({ tier: "staff" })).toBeNull();
    expect(targetLock({ tier: null })).toBe("tier");
    expect(targetLock({ tier: "unknown" })).toBe("tier");
  });
  it("어드민은 어드민 · 매니저 대상도, 매니저 · 스태프 · 순서 없음은 못 바꾼다", () => {
    expect(canChangeTarget("admin", "tier")).toBe(true);
    expect(canChangeTarget("manager", "tier")).toBe(false);
    expect(canChangeTarget("staff", "tier")).toBe(false);
    expect(canChangeTarget(null, "tier")).toBe(false);
    expect(canChangeTarget("manager", null)).toBe(true);
  });
});

describe("removesLastOwner — 마지막 실제 어드민(어드민 단계, 활성 운영자 빼고)", () => {
  const cases = [
    // 대상이 운영자 · 실제 어드민 수(대상 포함) · 바뀜 · 기대
    { op: false, real: 1, change: { delete: true as const }, last: true },
    { op: false, real: 2, change: { delete: true as const }, last: false },
    { op: false, real: 1, change: { tier: "manager" as const }, last: true },
    { op: false, real: 1, change: { tier: "admin" as const }, last: false },
    { op: false, real: 1, change: { status: "suspended" }, last: true },
    { op: false, real: 1, change: { status: "removed" }, last: true },
    { op: false, real: 2, change: { status: "suspended" }, last: false },
    { op: true, real: 1, change: { delete: true as const }, last: false },
    { op: true, real: 0, change: { delete: true as const }, last: true },
    { op: true, real: 0, change: { tier: "admin" as const }, last: false },
  ];
  it.each(cases)("운영자 $op · 실제 어드민 $real → $last", (c) => {
    expect(
      removesLastOwner({ target: { tier: "admin", status: "active", platformOperator: c.op }, change: c.change, activeNonOperatorAdminCount: c.real }),
    ).toBe(c.last);
  });
  it("대상이 어드민 단계가 아니거나 활성이 아니면 막지 않는다", () => {
    const change = { delete: true };
    expect(removesLastOwner({ target: { tier: "manager", status: "active", platformOperator: false }, change, activeNonOperatorAdminCount: 0 })).toBe(false);
    expect(removesLastOwner({ target: { tier: "admin", status: "suspended", platformOperator: false }, change, activeNonOperatorAdminCount: 0 })).toBe(false);
  });
});

describe("마이그레이션 202612150101 — DB 의 「맨 위」 판정도 어드민 단계", () => {
  const sql = readFileSync("supabase/migrations/202612150101_j3c_last_owner_excludes_operators.sql", "utf8");
  const body = (name: string) => {
    const start = sql.indexOf(`create or replace function public.${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    return sql.slice(start, sql.indexOf("\n$", sql.indexOf("\nas $", start) + 5));
  };

  it("마지막 어드민 막기 — 단계로 세고 활성 운영자는 빼며, 트리거가 tier 열도 본다", () => {
    const fn = body("enforce_last_active_owner");
    expect(fn).toMatch(/m\.tier = 'admin'::public\.org_tier/);
    expect(fn).toMatch(/platform_admins pa\s+where pa\.user_id = m\.user_id and pa\.is_active = true/);
    expect(fn).not.toMatch(/role = 'owner'/);
    expect(fn).toMatch(/raise exception 'last_owner'/);
    expect(sql).toMatch(/after update of role, status, tier, organization_id or delete on public\.memberships/);
  });

  it("비상 접근 승인자 · 이름 가리기 실행자 — owner 역할이 아니라 활성 어드민 단계", () => {
    for (const name of ["is_organization_owner", "redact_activity_log_subject"]) {
      const fn = body(name);
      expect(fn, name).toMatch(/m\.tier = 'admin'::public\.org_tier/);
      expect(fn, name).not.toMatch(/role = 'owner'/);
    }
    expect(sql).toMatch(/revoke all on function public\.redact_activity_log_subject\(uuid, text, uuid\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.redact_activity_log_subject\(uuid, text, uuid\) to service_role;/);
  });
});
