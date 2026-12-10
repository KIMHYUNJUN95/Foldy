import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { defaultTierForRole, type OrgTier } from "@/config/capabilities";
import { organizationRoles, type OrganizationRole } from "@/config/roles";

// J3 임시 문이 쓰던 「오피스 관리자가 줄 수 있는 역할」 — J3c 에서 roles.ts 에서 지웠다. 차이 시험용으로만 여기 적는다.
const J3_OFFICE_ADMIN_ASSIGNABLE: readonly OrganizationRole[] = ["cs_staff", "field_manager", "staff", "part_time_staff"];
import { actorRankInOrg, isOrgAdminTier, rankOutranksTier, rolesAssignableBy } from "@/lib/user-management-gate";
import { canChangeTarget, removesLastOwner, targetLock } from "@/lib/user-management-guard";

// 0-J J3c — 「대표 역할 없음 · 맨 위 = 어드민 단계」(2026-12-10 사용자 결정). 순서는 단계 그대로: 어드민 > 매니저 > 스태프.
// 그 회사 활성 멤버인 운영자 = 어드민(J3 와 같은 규칙). 역할 이름은 보지 않는다.

type Actor = { orgRole: OrganizationRole; orgTier: OrgTier; platformOperator: boolean };
const actors: (Actor & { rank: OrgTier })[] = [
  { orgRole: "owner", orgTier: "admin", platformOperator: false, rank: "admin" },
  { orgRole: "senior_managing_director", orgTier: "admin", platformOperator: false, rank: "admin" },
  { orgRole: "office_admin", orgTier: "admin", platformOperator: false, rank: "admin" },
  { orgRole: "staff", orgTier: "admin", platformOperator: false, rank: "admin" }, // 고객 예외 — 역할은 스태프, 단계만 어드민
  { orgRole: "field_manager", orgTier: "manager", platformOperator: false, rank: "manager" },
  { orgRole: "cs_staff", orgTier: "manager", platformOperator: false, rank: "manager" },
  { orgRole: "staff", orgTier: "staff", platformOperator: false, rank: "staff" },
  { orgRole: "part_time_staff", orgTier: "staff", platformOperator: false, rank: "staff" },
  { orgRole: "office_admin", orgTier: "admin", platformOperator: true, rank: "admin" },
  { orgRole: "staff", orgTier: "staff", platformOperator: true, rank: "admin" },
];

describe("actorRankInOrg — 단계 그대로(역할 이름은 보지 않는다)", () => {
  it.each(actors)("$orgRole · $orgTier · 운영자 $platformOperator → $rank", (a) => {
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

describe("rolesAssignableBy — 어드민은 모든 역할, 매니저는 스태프 단계 역할만(J-D3)", () => {
  it("어드민 단계 = 모든 역할(다른 사람을 어드민으로 만들 수 있다)", () => {
    expect([...rolesAssignableBy("admin")]).toEqual([...organizationRoles]);
  });
  it("매니저 단계 = 기본 단계가 스태프인 역할만", () => {
    expect([...rolesAssignableBy("manager")]).toEqual(organizationRoles.filter((r) => defaultTierForRole(r) === "staff"));
  });
  it("스태프 단계 · 순서 없음 = 없음", () => {
    expect(rolesAssignableBy("staff")).toEqual([]);
    expect(rolesAssignableBy(null)).toEqual([]);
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

// J3 임시 문(바꾸기 전, 「맨 위」 = 대표 · 전무 · 운영자) 과의 차이 — 보고서 「전 → 후」 표와 같은 내용.
describe("J3 임시 문 → J3c 차이(대표 · 전무가 아닌 어드민 단계가 맨 위가 됨)", () => {
  const j3Top = (a: Actor) => a.orgRole === "owner" || a.orgRole === "senior_managing_director" || a.platformOperator;
  const j3Assignable = (a: Actor): readonly OrganizationRole[] =>
    j3Top(a) ? organizationRoles : a.orgTier === "admin" ? J3_OFFICE_ADMIN_ASSIGNABLE : organizationRoles.filter((r) => defaultTierForRole(r) === "staff");

  it("대표 · 전무 · 운영자 · 매니저는 줄 수 있는 역할이 같다", () => {
    for (const a of actors.filter((x) => j3Top(x) || x.orgTier === "manager")) {
      expect([...rolesAssignableBy(actorRankInOrg(a))], a.orgRole).toEqual([...j3Assignable(a)]);
    }
  });
  it("오피스 관리자 등 맨 위가 아니던 어드민 단계는 이제 대표 · 전무 · 오피스 관리자 역할도 준다", () => {
    const officeAdmin = actors.find((a) => a.orgRole === "office_admin" && !a.platformOperator)!;
    const gained = organizationRoles.filter((r) => !j3Assignable(officeAdmin).includes(r));
    expect(gained).toEqual(["owner", "senior_managing_director", "office_admin"]);
    expect(rolesAssignableBy(actorRankInOrg(officeAdmin))).toEqual(organizationRoles);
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
