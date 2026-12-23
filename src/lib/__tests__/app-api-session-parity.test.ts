// R2-1 — 세션 조립 나누기: 웹(쿠키) `getCurrentAppSession()` 과 앱(Bearer) `buildAppSessionForUser()` 가 같은 사람에게 같은 AppSession 을 만든다.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { User } from "@supabase/supabase-js";

import type { IdentityRows } from "@/lib/identity-rows";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));

const state = vi.hoisted(() => ({
  claims: null as null | { sub: string; email?: string },
  supportCookie: "",
  identities: new Map<string, unknown>(),
  features: new Map<string, readonly string[]>(),
  identityThrows: false,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (name === "foldy-support" && state.supportCookie ? { name, value: state.supportCookie } : undefined),
    delete: () => {},
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: {
      getClaims: async () => (state.claims ? { data: { claims: state.claims }, error: null } : { data: null, error: { message: "no session" } }),
    },
    rpc: async () => ({ data: [], error: null }),
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => {
    if (state.identityThrows) throw new Error("identity rows unavailable");
    return state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] };
  },
}));
vi.mock("@/lib/features", async (orig) => ({
  ...(await orig<typeof import("@/lib/features")>()),
  getOrganizationFeatures: async (organizationId: string) => state.features.get(organizationId) ?? [],
}));

import { buildAppSessionForUser } from "@/lib/app-api/session-core";
import { buildAppMe } from "@/lib/app-api/me";
import { onboardingStateForUser } from "@/lib/onboarding";
import { getCurrentAppSession } from "@/lib/session";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function profile(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `이름-${id}`,
    birth_date: "1990-01-01",
    gender: null,
    phone_number: "+81-90-0000-0000",
    preferred_language: "ja",
    last_used_organization_id: null,
    bottom_nav_tabs: null,
    can_generate_report: false,
    nationality: "KR",
    name_ko: "김",
    name_ja: "",
    name_en: "Kim",
    name_katakana: "キム",
    ...extra,
  };
}
function membership(orgId: string, tier: string | null, extra: Record<string, unknown> = {}) {
  return {
    organization_id: orgId,
    tier,
    status: "active",
    joined_at: "2026-01-01T00:00:00Z",
    organizations: { id: orgId, name: `회사-${orgId.slice(0, 4)}`, status: "active" },
    teams: null,
    ...extra,
  };
}
function person(id: string, rows: Partial<IdentityRows> & { memberships: unknown[] }, profileExtra: Record<string, unknown> = {}) {
  state.identities.set(id, { profile: profile(id, profileExtra), platformAdminRole: null, ...rows });
}

const PEOPLE = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  staff: "a0000000-0000-4000-8000-000000000003",
  operator: "a0000000-0000-4000-8000-000000000004",
  multi: "a0000000-0000-4000-8000-000000000005",
} as const;

beforeEach(() => {
  state.claims = null;
  state.supportCookie = "";
  state.identityThrows = false;
  state.identities.clear();
  state.features.clear();
  state.features.set(ORG_A, ["tasks"]);
  person(PEOPLE.admin, { memberships: [membership(ORG_A, "admin")] });
  person(PEOPLE.manager, { memberships: [membership(ORG_A, "manager", { teams: { kind: "office" } })] });
  person(PEOPLE.staff, { memberships: [membership(ORG_A, "staff", { teams: { kind: "field" } })] }, { bottom_nav_tabs: ["home", "cleaning"] });
  person(PEOPLE.operator, { platformAdminRole: "admin", memberships: [membership(ORG_A, "staff")] });
  person(
    PEOPLE.multi,
    { memberships: [membership(ORG_A, "admin"), membership(ORG_B, "staff", { joined_at: "2026-02-01T00:00:00Z" })] },
    { last_used_organization_id: ORG_B },
  );
});

async function both(userId: string, email = "person@example.com") {
  state.claims = { sub: userId, email };
  const web = await getCurrentAppSession();
  const app = await buildAppSessionForUser({ userId, email });
  return { web, app };
}

describe("웹 세션 = Bearer 세션", () => {
  it.each(Object.entries(PEOPLE))("%s — 회사 · 단계 · 권한 키 · 켜진 기능 · 바꿀 수 있는 회사까지 같다", async (_name, userId) => {
    const { web, app } = await both(userId);
    expect(app).not.toBeNull();
    expect(app).toEqual(web);
    expect(app?.supportMode).toBeNull();
  });

  it("단계마다 권한 키가 다르다(같은 값끼리 비교한 게 아니다)", async () => {
    const admin = (await both(PEOPLE.admin)).app!;
    const manager = (await both(PEOPLE.manager)).app!;
    const staff = (await both(PEOPLE.staff)).app!;
    expect(admin.user.orgTier).toBe("admin");
    expect(staff.user.orgTier).toBe("staff");
    expect(admin.capabilities.length).toBeGreaterThan(manager.capabilities.length);
    expect(manager.capabilities.length).toBeGreaterThan(staff.capabilities.length);
    expect(admin.enabledFeatures).toEqual(["tasks"]);
  });

  it("운영자 — 회사 멤버이면 모든 키, 세션의 회사는 멤버십의 회사", async () => {
    const { app } = await both(PEOPLE.operator);
    expect(app?.user.platformOperator).toBe(true);
    expect(app?.organization.id).toBe(ORG_A);
    expect(app!.capabilities.length).toBeGreaterThan((await both(PEOPLE.admin)).app!.capabilities.length - 1);
  });

  it("두 회사 — 마지막에 쓴 회사를 고르고 바꿀 수 있는 회사 2곳", async () => {
    const { app } = await both(PEOPLE.multi);
    expect(app?.organization.id).toBe(ORG_B);
    expect(app?.user.orgTier).toBe("staff");
    expect(app?.switchableOrganizations?.map((o) => o.id).sort()).toEqual([ORG_A, ORG_B]);
  });

  it.each([
    ["프로필 없음", () => state.identities.delete(PEOPLE.staff)],
    ["소속 정지", () => person(PEOPLE.staff, { memberships: [membership(ORG_A, "staff", { status: "suspended" })] })],
    ["회사 정지", () => person(PEOPLE.staff, { memberships: [membership(ORG_A, "staff", { organizations: { id: ORG_A, name: "x", status: "suspended" } })] })],
    ["회사 없는 운영자", () => person(PEOPLE.staff, { platformAdminRole: "admin", memberships: [] })],
  ])("%s — 둘 다 세션 없음", async (_name, arrange) => {
    arrange();
    const { web, app } = await both(PEOPLE.staff);
    expect(web).toBeNull();
    expect(app).toBeNull();
  });

  it("모르는 단계 값 — 둘 다 권한 키 없음", async () => {
    person(PEOPLE.staff, { memberships: [membership(ORG_A, "owner")] });
    const { web, app } = await both(PEOPLE.staff);
    expect(app?.capabilities).toEqual([]);
    expect(app).toEqual(web);
  });
});

describe("지원 보기는 쿠키 쪽에만", () => {
  it("지원 보기 쿠키가 있어도 Bearer 세션은 토큰 사용자의 회사 · supportMode 없음", async () => {
    state.supportCookie = `v1.${ORG_B}.33333333-3333-4333-8333-333333333333.${Math.floor(Date.now() / 1000) + 3600}`;
    const app = await buildAppSessionForUser({ userId: PEOPLE.operator, email: "op@example.com" });
    expect(app?.organization.id).toBe(ORG_A);
    expect(app?.supportMode).toBeNull();
  });
});

describe("권한 표를 못 읽으면", () => {
  it("Bearer 쪽은 던진다(부르는 쪽이 503)", async () => {
    state.identityThrows = true;
    await expect(buildAppSessionForUser({ userId: PEOPLE.admin })).rejects.toThrow();
  });
});

describe("/me — 메뉴는 웹과 같은 함수가 고른다", () => {
  it("이름표 · 아이콘 없이 id · 주소만, 단계에 따라 목록이 다르다", async () => {
    const admin = buildAppMe((await both(PEOPLE.admin)).app!);
    const staff = buildAppMe((await both(PEOPLE.staff)).app!);
    expect(staff.user).toMatchObject({ id: PEOPLE.staff, language: "ja", tier: "staff", platformOperator: false });
    expect(staff.organization.id).toBe(ORG_A);
    // 저장해 둔 탭이라도 지금 볼 수 없는 것은 빠진다(웹 하단 탭과 같은 거르기).
    const candidates = new Set(staff.menu.tabCandidates.map((t) => t.id));
    expect(staff.bottomTabs.map((t) => t.id)).toContain("home");
    expect(staff.bottomTabs.every((t) => candidates.has(t.id))).toBe(true);
    expect(staff.menu.ops).toEqual([]);
    expect(admin.menu.ops.length).toBeGreaterThan(0);
    expect(admin.menu.tabCandidates.length).toBeGreaterThan(staff.menu.tabCandidates.length);
    for (const item of [...admin.menu.main, ...admin.menu.ops, ...admin.menu.pinned, ...admin.bottomTabs]) {
      expect(Object.keys(item).every((key) => ["id", "href", "glyph", "tabs"].includes(key))).toBe(true);
      expect(item.href.startsWith("/mobile")).toBe(true);
    }
    expect(JSON.stringify(admin)).not.toMatch(/"label"|"icon"/);
    expect(admin.capabilities).toEqual([...(await both(PEOPLE.admin)).app!.capabilities]);
  });

  it("빈 회사(데이터 · 켠 기능 없음)에서도 만들어진다", async () => {
    state.features.clear();
    const me = buildAppMe((await both(PEOPLE.admin)).app!);
    expect(me.enabledFeatures).toEqual([]);
    expect(me.switchableOrganizations).toEqual([]);
    expect(me.menu.main.length).toBeGreaterThan(0);
  });
});

// 위 비교는 양쪽이 같은 함수를 부르므로 그 함수가 틀려도 통과한다. 여기는 **고정한 기대값**이다 — 공용 조립이 달라지면 깨진다.
// 권한 키는 단계 표(17f §3-1)에서 손으로 옮겨 적었다(`TIER_CAPABILITIES` 를 가져와 비교하지 않는다).
const MANAGER_KEYS = [
  "admin_web.access",
  "announcement.create",
  "announcement.manage",
  "board.manage",
  "board.moderate",
  "bug.review",
  "can_generate_report",
  "checkin.call",
  "checkin.view",
  "cleaning.assign",
  "cleaning.assign_swap",
  "cleaning.force_complete",
  "cleaning.read_all",
  "cleaning.work",
  "complaint.comment",
  "complaint.manage",
  "complaint.write",
  "guest_messages.reply",
  "guest_messages.view",
  "job_application.read",
  "job_application.triage",
  "linen.manage",
  "lost_found.handle",
  "maintenance_status_change",
  "ops_calendar.view",
  "ops_calendar.write",
  "order_processor",
  "property_info.edit",
  "request.delete_any",
  "room_links.access",
  "user.manage",
  "work_conditions.manage",
];
/** 어드민만 갖는 키 몇 개 — 매니저 · 스태프 세션에 있으면 안 된다. */
const ADMIN_ONLY_KEYS = ["payroll.view", "payroll.manage", "payroll.approve", "integrations.manage", "activity_log.view", "attendance.manage", "automation.manage"];

const EXPECTED = {
  admin: { organizationId: ORG_A, tier: "admin", platformOperator: false, mode: "admin", landing: "/admin", capabilityCount: 56, switchable: 0 },
  manager: { organizationId: ORG_A, tier: "manager", platformOperator: false, mode: "admin", landing: "/admin", capabilityCount: 32, switchable: 0 },
  staff: { organizationId: ORG_A, tier: "staff", platformOperator: false, mode: "mobile", landing: "/mobile", capabilityCount: 1, switchable: 0 },
  // 운영자가 회사 멤버이면 단계는 멤버십 그대로(스태프), 권한 키는 전부(DB `has_capability` 와 같은 규칙), 도착은 멤버십 기준.
  operator: { organizationId: ORG_A, tier: "staff", platformOperator: true, mode: "mobile", landing: "/mobile", capabilityCount: 56, switchable: 0 },
  // 마지막에 쓴 회사(B)에서는 스태프다 — A 회사의 어드민 권한이 따라오지 않는다.
  multi: { organizationId: ORG_B, tier: "staff", platformOperator: false, mode: "mobile", landing: "/mobile", capabilityCount: 1, switchable: 2 },
} as const;

describe("고정 기대값 — 단계 → 권한 키 · 고른 회사 · 도착", () => {
  it.each(Object.entries(EXPECTED))("%s", async (name, expected) => {
    const userId = PEOPLE[name as keyof typeof PEOPLE];
    for (const session of Object.values(await both(userId))) {
      expect(session).not.toBeNull();
      expect({
        organizationId: session!.organization.id,
        tier: session!.user.orgTier,
        platformOperator: session!.user.platformOperator,
        mode: session!.user.preferredMode,
        capabilityCount: session!.capabilities.length,
        switchable: session!.switchableOrganizations?.length ?? 0,
      }).toEqual({
        organizationId: expected.organizationId,
        tier: expected.tier,
        platformOperator: expected.platformOperator,
        mode: expected.mode,
        capabilityCount: expected.capabilityCount,
        switchable: expected.switchable,
      });
      expect(new Set(session!.capabilities).size).toBe(expected.capabilityCount);
      expect(session!.supportMode).toBeNull();
    }
    const state = await onboardingStateForUser({ id: userId, email: "person@example.com" } as User);
    expect(state).toMatchObject({ status: "ready", redirectTo: expected.landing });
  });

  it("매니저 — 정확히 이 32개", async () => {
    const { web, app } = await both(PEOPLE.manager);
    expect([...app!.capabilities].sort()).toEqual(MANAGER_KEYS);
    expect([...web!.capabilities].sort()).toEqual(MANAGER_KEYS);
  });

  it("스태프 — cleaning.work 하나", async () => {
    const { web, app } = await both(PEOPLE.staff);
    expect(app!.capabilities).toEqual(["cleaning.work"]);
    expect(web!.capabilities).toEqual(["cleaning.work"]);
  });

  it("어드민 전용 키는 어드민(과 회사 멤버인 운영자)에게만", async () => {
    const has = async (id: string) => {
      const keys: readonly string[] = (await both(id)).app!.capabilities;
      return ADMIN_ONLY_KEYS.filter((key) => keys.includes(key));
    };
    expect(await has(PEOPLE.admin)).toEqual(ADMIN_ONLY_KEYS);
    expect(await has(PEOPLE.operator)).toEqual(ADMIN_ONLY_KEYS);
    expect(await has(PEOPLE.manager)).toEqual([]);
    expect(await has(PEOPLE.staff)).toEqual([]);
    expect(await has(PEOPLE.multi)).toEqual([]);
  });

  it("어드민은 매니저의 키를 모두 포함한다", async () => {
    const admin = new Set<string>((await both(PEOPLE.admin)).app!.capabilities);
    expect(MANAGER_KEYS.filter((key) => !admin.has(key))).toEqual([]);
  });

  it("현장 팀 매니저는 모바일로, 팀 없는 매니저도 모바일로 간다(대시보드는 사무 팀 · 팀 없는 어드민)", async () => {
    person(PEOPLE.manager, { memberships: [membership(ORG_A, "manager", { teams: { kind: "field" } })] });
    expect((await both(PEOPLE.manager)).app!.user.preferredMode).toBe("mobile");
    person(PEOPLE.manager, { memberships: [membership(ORG_A, "manager")] });
    expect((await both(PEOPLE.manager)).app!.user.preferredMode).toBe("mobile");
    expect(await onboardingStateForUser({ id: PEOPLE.manager, email: "m@example.com" } as User)).toMatchObject({ redirectTo: "/mobile" });
  });
});
