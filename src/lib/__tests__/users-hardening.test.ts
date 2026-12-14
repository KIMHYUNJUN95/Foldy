// 사용자 관리 점검 수정(2026-11-11) — 서버 쪽. 역할 경합(expectedRole · stale) · 권한 회수 먼저 · DB 마지막 대표 오류 ·
// 대상 조직 역할 · 'invited' 수동 지정 금지 · 회수 대상 확인 · 삭제 이력 조회 실패 · 초대 켜기 역할 확인 · 0행 기록 금지 ·
// 직접 넣는 코드 형식 · 도쿄 만료 · 권한 읽기 실패 시 닫기 · 탈퇴(마지막 대표 · deleteUser 결과 · 개발자 해제) ·
// 첫 개발자 등록 RPC · 초대 미리보기 일반 오류. 실제 DB 를 부르지 않는다(마이그레이션은 PGlite 로 따로 확인).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";
import { defaultTierForRole } from "@/config/capabilities";
import type { OrganizationRole } from "@/config/roles";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
class RedirectError extends Error {
  constructor(public url: string) {
    super(`REDIRECT ${url}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
}));

const audit = vi.hoisted(() => ({ calls: [] as Array<{ action: string }> }));
// 초대 코드 시도 제한은 DB 함수(take_rate_limit)라 여기선 사용자별 창 없는 계수기로 흉내 낸다 — 판정 자체는
// auth-attempt-limit-pglite.test.ts 가 실제 SQL 로 확인한다.
const inviteAttempts = vi.hoisted(() => new Map<string, number>());
vi.mock("@/lib/invite-attempt-limiter", () => ({
  takeInviteAttempt: async (userId: string) => {
    const n = (inviteAttempts.get(userId) ?? 0) + 1;
    inviteAttempts.set(userId, n);
    return n <= 10;
  },
}));
const locks = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  result: { ok: true, unlocked: true },
}));
vi.mock("@/lib/auth-attempt-limit", () => ({
  unlockAccount: async (input: Record<string, unknown>) => {
    locks.calls.push(input);
    return locks.result;
  },
  findLockedEmails: async () => new Set<string>(),
}));
vi.mock("@/lib/user-audit", () => ({
  USER_AUDIT_TARGET: "membership",
  INVITE_AUDIT_TARGET: "invite_code",
  logUserAudit: async (entry: { action: string }) => {
    audit.calls.push(entry);
  },
}));

type FailFn = (table: string, op: string, payload: unknown) => { code: string; message: string } | null;
const state = vi.hoisted(() => ({
  actor: "actor" as string | null,
  failWrite: null as null | FailFn,
  failSelect: null as null | ((table: string, columns: string) => { code: string; message: string } | null),
  authCalls: [] as Array<{ fn: string; args: unknown[] }>,
  authError: null as null | { message: string },
  rpcCalls: [] as Array<{ name: string; args: unknown }>,
  rpcResult: { data: null as unknown, error: null as null | { message: string } },
  /** 호출 순서(rpc:이름 · auth:함수) — 「DB 거래 먼저, 로그인 잠금 나중」 같은 순서를 확인한다. */
  order: [] as string[],
  /** 이 RPC 를 DB 오류로 실패시킨다(아무것도 바꾸지 않음 = 거래 롤백 흉내). */
  rpcFail: null as null | string,
  /** RPC 직전에 부른다 — 앱이 읽은 뒤 · 거래 전에 남이 바꾼 경합을 흉내 낸다. */
  beforeRpc: null as null | (() => void),
  /** 세션 조직(PMS 0-F) — 행위자의 활성 소속 중 이 조직을 세션으로 본다(없으면 첫 활성 소속). */
  sessionOrg: "org-1" as string | null,
}));

let db: ReturnType<typeof createComplaintsFakeDb>;

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.actor ? { id: state.actor } : null } }) },
  }),
}));
// 사용자 관리 액션은 세션(`getCurrentAppSession`)의 조직 · 역할로 행위자를 정한다(PMS 0-F). 진짜 세션은 인증 토큰 · 프로필
// 배치를 읽어 여기선 가짜 표에서 같은 규칙(플랫폼 역할 먼저 → 세션 조직 소속 역할)으로 만든다.
vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  getCurrentAppSession: async () => {
    if (!state.actor) return null;
    fillTiers();
    const platform = db.tables.platform_admins.find((row) => row.user_id === state.actor && row.is_active);
    const active = db.tables.memberships.filter((row) => row.user_id === state.actor && row.status === "active");
    const current = active.find((row) => row.organization_id === state.sessionOrg) ?? active[0];
    // 0-G G1: 세션은 늘 멤버십 회사 하나 — 멤버십 없는 운영자는 /ops 로 간다(세션 없음). 역할은 멤버십 역할, 운영자는 따로.
    if (!current) return null;
    return {
      organization: { id: current.organization_id as string, name: "" },
      user: { id: state.actor, role: current.role as string, platformOperator: Boolean(platform) },
      capabilities: [],
    };
  },
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => {
      if (table === "memberships") fillTiers();
      return db.client.from(table);
    },
    rpc: async (name: string, args: unknown) => {
      state.rpcCalls.push({ name, args });
      state.order.push(`rpc:${name}`);
      state.beforeRpc?.();
      if (state.rpcFail === name) return { data: null, error: { message: "db down" } };
      const simulated = simulateRpc(name, args as Record<string, unknown>);
      return simulated ?? state.rpcResult;
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { id, email: `${id}@example.com` } }, error: null }),
        updateUserById: async (...args: unknown[]) => {
          state.authCalls.push({ fn: "updateUserById", args });
          state.order.push("auth:updateUserById");
          return { error: state.authError };
        },
        deleteUser: async (...args: unknown[]) => {
          state.authCalls.push({ fn: "deleteUser", args });
          state.order.push("auth:deleteUser");
          return { error: state.authError };
        },
      },
    },
  }),
}));

/** DB 트리거(memberships_fill_tier) 흉내 — 단계가 비어 있는 줄은 역할 규칙으로 채운다(테스트가 단계 없이 줄을 넣어도 된다). */
function fillTiers() {
  for (const row of db.tables.memberships) {
    if (row.tier == null) row.tier = defaultTierForRole(row.role as OrganizationRole);
  }
}

/**
 * 202611110003 의 원자 함수 흉내(한 거래 — 실패면 아무것도 안 바뀐다). SQL 자체는 PGlite 스크립트로 따로 확인했다.
 * 여기서는 앱이 그 결과를 어떻게 다루는지(순서 · 오류 키)만 본다.
 */
function simulateRpc(name: string, args: Record<string, unknown>) {
  const memberships = db.tables.memberships;
  const overrides = db.tables.membership_permission_overrides;
  const target = memberships.find((row) => row.id === args.p_membership_id);
  const removesLastOwner = (next: { role?: unknown; status?: unknown; deleted?: boolean }) =>
    target!.role === "owner" &&
    target!.status === "active" &&
    (next.deleted || (next.role ?? "owner") !== "owner" || (next.status ?? "active") !== "active") &&
    !memberships.some((row) => row !== target && row.organization_id === target!.organization_id && row.role === "owner" && row.status === "active");
  const revokeAll = () => {
    const hit = overrides.filter((row) => row.organization_id === target!.organization_id && row.user_id === target!.user_id && row.revoked_at === null);
    for (const row of hit) row.revoked_at = "now";
    return hit.map((row) => row.permission_key);
  };
  if (name === "apply_membership_change") {
    if (!target) return { data: { result: "not_found" }, error: null };
    if (args.p_expected_role && target.role !== args.p_expected_role) return { data: { result: "stale" }, error: null };
    if (removesLastOwner({ role: args.p_role ?? undefined, status: args.p_status ?? undefined })) return { data: { result: "last_owner" }, error: null };
    // 0-J J3: tier = p_tier ?? (역할이 바뀌면 새 역할 규칙) ?? 그대로 — 다시 활성으로 바꿔도 tier 유지(R-J10). 개인 부여 · 차단은 회수하지 않는다.
    const roleChanged = args.p_role != null && args.p_role !== target.role;
    const nextTier = (args.p_tier as string | null | undefined) ?? (roleChanged ? defaultTierForRole(args.p_role as OrganizationRole) : target.tier);
    // 새 줄 객체로 바꾼다(실제 DB 처럼 — 앱이 먼저 읽어 둔 줄은 바뀌지 않는다).
    memberships[memberships.indexOf(target)] = {
      ...target,
      role: args.p_role ?? target.role,
      status: args.p_status ?? target.status,
      tier: nextTier,
    };
    return { data: { result: "ok", revoked: [], tier: nextTier }, error: null };
  }
  if (name === "set_invite_code_active") {
    // 202612220103 의 흉내 — 판정(단계 · 고용 형태)은 앱이 먼저 했고, DB 는 같은 조직의 그 줄만 바꾼다.
    const row = db.tables.invite_codes.find((item) => item.id === args.p_invite_code_id && item.organization_id === args.p_organization_id);
    if (!row) return { data: { result: "not_found" }, error: null };
    row.is_active = args.p_active;
    return { data: { result: "ok" }, error: null };
  }
  if (name === "delete_membership_atomic") {
    if (!target) return { data: { result: "not_found" }, error: null };
    if (removesLastOwner({ deleted: true })) return { data: { result: "last_owner" }, error: null };
    const revoked = revokeAll();
    db.tables.memberships = memberships.filter((row) => row !== target);
    let profileDeleted = false;
    if (args.p_delete_profile && !db.tables.memberships.some((row) => row.user_id === target.user_id)) {
      db.tables.profiles = db.tables.profiles.filter((row) => row.id !== target.user_id);
      profileDeleted = true;
    }
    return { data: { result: "ok", revoked, profile_deleted: profileDeleted }, error: null };
  }
  return null;
}

const ORG = "org-1";
const ORG_B = "org-2";

function seed(extra: Record<string, Array<Record<string, unknown>>> = {}) {
  db = createComplaintsFakeDb({
    tables: {
      platform_admins: [],
      memberships: [
        { id: "m-actor", organization_id: ORG, user_id: "actor", role: "owner", status: "active", tier: "admin" },
        { id: "m-owner2", organization_id: ORG, user_id: "owner2", role: "owner", status: "active", tier: "admin" },
        { id: "m-staff", organization_id: ORG, user_id: "staff1", role: "staff", status: "active", tier: "staff" },
        { id: "m-staff2", organization_id: ORG, user_id: "staff2", role: "staff", status: "active", tier: "staff" },
      ],
      membership_permission_overrides: [
        { id: "ov-staff", organization_id: ORG, user_id: "staff1", permission_key: "payroll.view", effect: "grant", revoked_at: null, expires_at: null },
        { id: "ov-staff2", organization_id: ORG, user_id: "staff2", permission_key: "payroll.view", effect: "grant", revoked_at: null, expires_at: null },
      ],
      profiles: [],
      invite_codes: [],
      organizations: [{ id: ORG, name: "Haru", slug: "haru", status: "active" }],
      attendance_sessions: [],
      cleaning_sessions: [],
      annual_leave_requests: [],
      staff_id_documents: [],
      ...extra,
    },
    failWrite: (table, op, payload) => state.failWrite?.(table, op, payload) ?? null,
    failSelect: (table, columns) => state.failSelect?.(table, columns) ?? null,
  });
}

beforeEach(() => {
  state.actor = "actor";
  state.failWrite = null;
  state.failSelect = null;
  state.authCalls = [];
  state.authError = null;
  state.rpcCalls = [];
  state.rpcResult = { data: null, error: null };
  state.order = [];
  state.rpcFail = null;
  state.beforeRpc = null;
  state.sessionOrg = ORG;
  audit.calls = [];
  locks.calls = [];
  locks.result = { ok: true, unlocked: true };
  seed();
});

const membership = (id: string) => db.tables.memberships.find((row) => row.id === id)!;
const activeOverride = (id: string) => db.tables.membership_permission_overrides.find((row) => row.id === id)!.revoked_at === null;

describe("setMemberRole", () => {
  it("expectedRole 이 지금 역할과 다르면 stale 을 돌려주고 아무것도 바꾸지 않는다", async () => {
    const { setMemberRole } = await import("@/actions/users");
    expect(await setMemberRole("m-staff", "field_manager", "part_time_staff")).toEqual({ ok: false, error: "stale" });
    expect(membership("m-staff").role).toBe("staff");
    expect(activeOverride("ov-staff")).toBe(true);
  });

  it("0-J J3: 활동 기록 member.role 에 역할 전 · 뒤와 단계 전 · 뒤(tier_from · tier_to)를 남긴다 — tier_to 는 DB 가 돌려준 값", async () => {
    const { setMemberRole } = await import("@/actions/users");
    expect(membership("m-staff").tier).toBe("staff");
    expect(await setMemberRole("m-staff", "office_admin", "staff")).toEqual({ ok: true });
    const entry = audit.calls.find((c) => c.action === "member.role") as unknown as { metadata: Record<string, unknown> } | undefined;
    expect(entry?.metadata).toEqual({ from: "staff", to: "office_admin", tier_from: "staff", tier_to: "admin" });
    expect(membership("m-staff").tier).toBe("admin");
  });

  it("expectedRole 이 맞으면 바꾼다", async () => {
    const { setMemberRole } = await import("@/actions/users");
    expect(await setMemberRole("m-staff", "field_manager", "staff")).toEqual({ ok: true });
    expect(membership("m-staff").role).toBe("field_manager");
  });

  it("역할 변경 + 권한 회수는 한 거래 RPC 로 — 실패하면 역할도 차단(deny)도 그대로, save_failed", async () => {
    const { setMemberRole } = await import("@/actions/users");
    db.tables.membership_permission_overrides.push({ id: "ov-deny", organization_id: ORG, user_id: "staff1", permission_key: "payroll.view", effect: "deny", revoked_at: null });
    state.rpcFail = "apply_membership_change";
    expect(await setMemberRole("m-staff", "field_manager")).toEqual({ ok: false, error: "save_failed" });
    expect(membership("m-staff").role).toBe("staff");
    expect(activeOverride("ov-deny")).toBe(true);
    expect(db.writes.filter((w) => w.table === "membership_permission_overrides")).toHaveLength(0);
  });

  it("읽은 뒤 거래 전에 남이 역할을 바꿨으면 stale — 아무것도 회수하지 않는다", async () => {
    const { setMemberRole } = await import("@/actions/users");
    state.beforeRpc = () => {
      membership("m-staff").role = "part_time_staff";
    };
    expect(await setMemberRole("m-staff", "field_manager")).toEqual({ ok: false, error: "stale" });
    expect(membership("m-staff").role).toBe("part_time_staff");
    expect(activeOverride("ov-staff")).toBe(true);
  });

  it("거래가 last_owner 를 돌려주면 같은 오류 키(앱 확인 뒤 다른 대표가 정지된 경합)", async () => {
    const { setMemberRole } = await import("@/actions/users");
    state.beforeRpc = () => {
      membership("m-actor").status = "suspended";
    };
    expect(await setMemberRole("m-owner2", "office_admin")).toEqual({ ok: false, error: "last_owner" });
    expect(membership("m-owner2").role).toBe("owner");
  });

  it("대표 여부는 대상 조직의 역할로 본다 — 다른 조직 첫 멤버십 역할이 낮아도 막지 않는다", async () => {
    const { setMemberRole } = await import("@/actions/users");
    // 행위자: ORG_B 에서는 staff(먼저 나오는 줄), ORG 에서는 owner. 세션은 ORG.
    db.tables.memberships.unshift({ id: "m-actor-b", organization_id: ORG_B, user_id: "actor", role: "staff", status: "active" });
    expect(await setMemberRole("m-staff", "senior_managing_director")).toEqual({ ok: true });
  });

  it("세션 조직이 아닌 회사의 멤버는 그 회사 대표여도 이 세션에서 바꾸지 않는다(invalid_member, PMS 0-F)", async () => {
    const { setMemberRole } = await import("@/actions/users");
    db.tables.memberships.push(
      { id: "m-actor-b", organization_id: ORG_B, user_id: "actor", role: "owner", status: "active" },
      { id: "m-b-staff", organization_id: ORG_B, user_id: "bstaff", role: "staff", status: "active" },
    );
    expect(await setMemberRole("m-b-staff", "office_admin")).toEqual({ ok: false, error: "invalid_member" });
    expect(membership("m-b-staff").role).toBe("staff");
    // 회사를 B 로 바꾸면 된다.
    state.sessionOrg = ORG_B;
    expect(await setMemberRole("m-b-staff", "office_admin")).toEqual({ ok: true });
  });
});

describe("setMemberStatus", () => {
  it("'invited' 는 수동으로 지정할 수 없다(로그인이 잠긴 채 남는다)", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-staff", "invited")).toEqual({ ok: false, error: "invalid_member" });
    expect(state.authCalls).toHaveLength(0);
  });

  it("정지: DB 거래(상태)를 먼저, 로그인 잠금은 그 뒤 — 개인 부여 · 차단 줄은 건드리지 않는다(0-J J3: 판정에 안 듦)", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: true });
    expect(state.order).toEqual(["rpc:apply_membership_change", "auth:updateUserById"]);
    expect(membership("m-staff").status).toBe("suspended");
    expect(activeOverride("ov-staff")).toBe(true);
  });

  it("다시 활성으로 바꿔도 단계는 그대로(R-J10) — 기록에 단계가 남는다", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    membership("m-staff").status = "suspended";
    membership("m-staff").tier = "manager";
    expect(await setMemberStatus("m-staff", "active")).toEqual({ ok: true });
    expect(membership("m-staff").tier).toBe("manager");
  });

  it("정지: 거래가 실패하면 잠금도 하지 않고 차단(deny)도 그대로", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    db.tables.membership_permission_overrides.push({ id: "ov-deny", organization_id: ORG, user_id: "staff1", permission_key: "payroll.view", effect: "deny", revoked_at: null });
    state.rpcFail = "apply_membership_change";
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: false, error: "save_failed" });
    expect(state.authCalls).toHaveLength(0);
    expect(membership("m-staff").status).toBe("active");
    expect(activeOverride("ov-deny")).toBe(true);
  });

  it("정지: 거래 뒤 로그인 잠금이 실패하면 save_failed — DB 는 정지로 맞게 남는다(세션 문이 정지 멤버를 막는다)", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    state.authError = { message: "auth down" };
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: false, error: "save_failed" });
    expect(membership("m-staff").status).toBe("suspended");
  });

  it("정지: 거래가 last_owner 면 잠금을 하지 않는다", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    state.beforeRpc = () => {
      membership("m-actor").status = "suspended";
    };
    expect(await setMemberStatus("m-owner2", "suspended")).toEqual({ ok: false, error: "last_owner" });
    expect(state.authCalls).toHaveLength(0);
    expect(membership("m-owner2").status).toBe("active");
  });

  it("활성화: 잠금 풀기 먼저, 거래가 실패하면 잠금을 되돌린다", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    membership("m-staff").status = "suspended";
    state.rpcFail = "apply_membership_change";
    expect(await setMemberStatus("m-staff", "active")).toEqual({ ok: false, error: "save_failed" });
    expect(state.order).toEqual(["auth:updateUserById", "rpc:apply_membership_change", "auth:updateUserById"]);
    expect(state.authCalls.map((call) => (call.args[1] as { ban_duration: string }).ban_duration)).toEqual(["none", "876000h"]);
  });
});

describe("unlockMemberLogin", () => {
  it("관리자가 풀면 그 사람 로그인 이메일 잠금을 admin 으로 풀고 기록한다", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: true });
    expect(locks.calls).toEqual([{ email: "staff1@example.com", method: "admin", userId: "staff1", actorUserId: "actor" }]);
    expect(audit.calls.map((c) => c.action)).toEqual(["member.login_unlock"]);
  });

  it("사용자 관리 권한이 없으면 forbidden — 풀지도 기록하지도 않는다", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    state.actor = "staff2";
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: false, error: "forbidden" });
    expect(locks.calls).toHaveLength(0);
    expect(audit.calls).toHaveLength(0);
  });

  it("다른 조직 멤버는 풀 수 없다", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    db.tables.memberships.push({ id: "m-other", organization_id: ORG_B, user_id: "other1", role: "staff", status: "active" });
    const result = await unlockMemberLogin("m-other");
    expect(result.ok).toBe(false);
    expect(locks.calls).toHaveLength(0);
  });

  it("제외된 멤버는 풀지 않는다(invalid_member), 정지 멤버는 푼다", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    const staff = db.tables.memberships.find((row) => row.id === "m-staff")!;
    staff.status = "removed";
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: false, error: "invalid_member" });
    expect(locks.calls).toHaveLength(0);
    staff.status = "suspended";
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: true });
    expect(locks.calls).toHaveLength(1);
  });

  it("다른 조직에도 속한 사람은 이 조직 어드민 단계만 — 매니저 단계(user.manage 있음)는 protected_member (0-J J3c)", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    db.tables.memberships.push({ id: "m-staff-b", organization_id: ORG_B, user_id: "staff1", role: "staff", status: "suspended" });
    db.tables.memberships.push({ id: "m-fm", organization_id: ORG, user_id: "fm", role: "field_manager", tier: "manager", status: "active" });
    state.actor = "fm";
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: false, error: "protected_member" });
    expect(locks.calls).toHaveLength(0);
    // 같은 매니저도 이 조직에만 속한 사람은 푼다.
    expect(await unlockMemberLogin("m-staff2")).toEqual({ ok: true });
    // 어드민 단계(직책이 오피스 관리자여도 같다 — 같은 단계면 권한 같음)는 다른 조직에도 속한 사람을 푼다.
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", tier: "admin", status: "active" });
    state.actor = "oa";
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: true });
    expect(locks.calls.map((c) => c.email)).toEqual(["staff2@example.com", "staff1@example.com"]);
  });

  it("이미 풀려 있으면 not_locked, 기록 없음", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    locks.result = { ok: true, unlocked: false };
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: false, error: "not_locked" });
    expect(audit.calls).toHaveLength(0);
  });
});

// 0-J J3(J-D10): 권한은 단계 3개로만 — 사람별 개인 부여 · 차단 화면은 읽기 전용, 두 액션은 누가 불러도 forbidden 이고 아무것도 쓰지 않는다.
describe("사람별 권한은 읽기 전용(0-J J3)", () => {
  const overrideWrites = () => db.writes.filter((w) => w.table === "membership_permission_overrides");

  it("대표가 불러도 부여는 forbidden — 줄 · 기록 없음", async () => {
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    expect(await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" })).toEqual({ ok: false, error: "forbidden" });
    expect(await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "user.manage", reason: "x" })).toEqual({ ok: false, error: "forbidden" });
    expect(overrideWrites()).toHaveLength(0);
    expect(audit.calls).toHaveLength(0);
  });

  it("대표가 불러도 회수는 forbidden — 예전 줄은 그대로", async () => {
    const { revokePermissionOverrideAction } = await import("@/actions/users");
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff", overrideId: "ov-staff" })).toEqual({ ok: false, error: "forbidden" });
    expect(activeOverride("ov-staff")).toBe(true);
    expect(overrideWrites()).toHaveLength(0);
    expect(audit.calls).toHaveLength(0);
  });

  it("운영자 + 그 회사 활성 멤버여도 forbidden", async () => {
    db.tables.memberships.push({ id: "m-op", organization_id: ORG, user_id: "op", role: "senior_managing_director", status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: true });
    state.actor = "op";
    const { grantPermissionOverrideAction, revokePermissionOverrideAction } = await import("@/actions/users");
    expect(await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" })).toEqual({ ok: false, error: "forbidden" });
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff", overrideId: "ov-staff" })).toEqual({ ok: false, error: "forbidden" });
    expect(overrideWrites()).toHaveLength(0);
  });
});

describe("사용자 관리 — 운영자 + 그 회사 활성 멤버(0-G G1 항목 9, 안 C)", () => {
  it("운영자 + office_admin 멤버는 사용자 관리 액션(역할 바꾸기)이 열린다", async () => {
    db.tables.memberships.push({ id: "m-op", organization_id: ORG, user_id: "op", role: "office_admin", status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: true });
    state.actor = "op";
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: true });
  });
});

describe("G2 — 권한 표 · 보호 대상 변경: 운영자 + 그 회사 활성 멤버는 최상위 어드민처럼", () => {
  const addOperator = (role: string, active = true) => {
    db.tables.memberships.push({ id: "m-op", organization_id: ORG, user_id: "op", role, status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: active });
    state.actor = "op";
  };


  it("운영자 + office_admin 멤버는 보호 대상(대표)의 상태를 바꾼다", async () => {
    addOperator("office_admin");
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-owner2", "suspended")).toEqual({ ok: true });
  });

  it("운영자라도 대상 회사 멤버가 아니면 권한 표를 못 바꾼다", async () => {
    db.tables.memberships.push({ id: "m-op-b", organization_id: ORG_B, user_id: "op", role: "owner", status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: true });
    state.actor = "op";
    state.sessionOrg = ORG_B;
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    const result = await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" });
    expect(result.ok).toBe(false);
    expect(db.tables.membership_permission_overrides.some((row) => row.permission_key === "leave.approve")).toBe(false);
  });

  it("운영자가 꺼진(is_active=false) office_admin 은 그대로 막힌다", async () => {
    addOperator("office_admin", false);
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    expect(
      await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" }),
    ).toEqual({ ok: false, error: "forbidden" });
  });

  it("운영자가 아닌 office_admin(어드민 단계) — 권한 표 forbidden · 다른 어드민 단계는 바꾼다(0-J J3c, 대표 역할 없음)", async () => {
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", tier: "admin", status: "active" });
    state.actor = "oa";
    const { grantPermissionOverrideAction, setMemberStatus } = await import("@/actions/users");
    expect(
      await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" }),
    ).toEqual({ ok: false, error: "forbidden" });
    // 직책 owner 인 사람도 단계가 어드민이면 같은 어드민 단계가 바꾼다 — 다른 실제 어드민이 남아 마지막 어드민 막기에도 안 걸린다.
    expect(await setMemberStatus("m-owner2", "suspended")).toEqual({ ok: true });
  });

  it("개인 차단 줄은 더 판정에 들지 않는다 — 단계가 판정(0-J J3, J-D10)", async () => {
    // 매니저 단계(user.manage 있음)는 남아 있는 user.manage 차단 줄과 상관없이 스태프 단계를 바꾼다.
    db.tables.memberships.push({ id: "m-fm", organization_id: ORG, user_id: "fm", role: "field_manager", tier: "manager", status: "active" });
    db.tables.membership_permission_overrides.push({ id: "ov-um-deny", organization_id: ORG, user_id: "fm", permission_key: "user.manage", effect: "deny", revoked_at: null, expires_at: null });
    state.actor = "fm";
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: true });
    // 스태프 단계는 개인 부여 줄이 있어도 사용자 관리가 막힌다.
    membership("m-staff").status = "active";
    db.tables.membership_permission_overrides.push({ id: "ov-um-grant", organization_id: ORG, user_id: "staff1", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    state.actor = "staff1";
    expect(await setMemberStatus("m-staff2", "suspended")).toEqual({ ok: false, error: "forbidden" });
    expect(membership("m-staff2").status).toBe("active");
  });

  it("매니저 단계는 어드민 · 매니저 단계를 못 바꾼다(J-D3 임시 문)", async () => {
    db.tables.memberships.push(
      { id: "m-fm", organization_id: ORG, user_id: "fm", role: "field_manager", tier: "manager", status: "active" },
      { id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", tier: "admin", status: "active" },
      { id: "m-fm2", organization_id: ORG, user_id: "fm2", role: "field_manager", tier: "manager", status: "active" },
    );
    state.actor = "fm";
    const { setMemberStatus, setMemberRole } = await import("@/actions/users");
    expect((await setMemberStatus("m-oa", "suspended")).ok).toBe(false);
    expect((await setMemberStatus("m-fm2", "suspended")).ok).toBe(false);
    expect(membership("m-oa").status).toBe("active");
    expect(membership("m-fm2").status).toBe("active");
    // 스태프를 매니저 역할로 올리지도 못한다 — 스태프 기본 역할만 줄 수 있다.
    expect((await setMemberRole("m-staff", "field_manager")).ok).toBe(false);
    expect(membership("m-staff").role).toBe("staff");
    expect(await setMemberRole("m-staff", "part_time_staff")).toEqual({ ok: true });
  });
});

describe("deleteMember", () => {
  it("이력 개수 조회가 실패하면 0 으로 보지 않고 delete_failed", async () => {
    const { deleteMember } = await import("@/actions/users");
    state.failSelect = (table) => (table === "attendance_sessions" ? { code: "XX", message: "timeout" } : null);
    expect(await deleteMember("m-staff")).toEqual({ ok: false, error: "delete_failed" });
    expect(membership("m-staff")).toBeDefined();
    expect(activeOverride("ov-staff")).toBe(true);
    expect(state.authCalls).toHaveLength(0);
  });

  it("DB 거래(회수 + 멤버십 + 프로필)가 실패하면 로그인 계정도 지우지 않는다", async () => {
    const { deleteMember } = await import("@/actions/users");
    state.rpcFail = "delete_membership_atomic";
    expect(await deleteMember("m-staff")).toEqual({ ok: false, error: "delete_failed" });
    expect(membership("m-staff")).toBeDefined();
    expect(activeOverride("ov-staff")).toBe(true);
    expect(state.authCalls).toHaveLength(0);
  });

  it("DB 거래를 먼저, 로그인 계정 삭제는 그 뒤 — 실패하면 로그인을 잠가 빈 계정이 쓰이지 않게", async () => {
    const { deleteMember } = await import("@/actions/users");
    db.tables.profiles.push({ id: "staff1", name: "Lee", phone_number: "+81" });
    state.authError = { message: "auth down" };
    expect(await deleteMember("m-staff")).toEqual({ ok: true });
    expect(state.order).toEqual(["rpc:delete_membership_atomic", "auth:deleteUser", "auth:updateUserById"]);
    expect(db.tables.memberships.find((row) => row.id === "m-staff")).toBeUndefined();
    expect(db.tables.profiles.find((row) => row.id === "staff1")).toBeUndefined();
  });

  it("이 조직 이력이 있으면 has_activity(그대로 막는다)", async () => {
    const { deleteMember } = await import("@/actions/users");
    db.tables.attendance_sessions.push({ id: "att-1", organization_id: ORG, user_id: "staff1" });
    expect(await deleteMember("m-staff")).toEqual({ ok: false, error: "has_activity" });
    expect(membership("m-staff")).toBeDefined();
  });

  it("다른 조직 이력은 세지 않는다 — 다른 회사가 있다는 것이 드러나지 않고, 그 회사 소속이 남으니 멤버십만 지운다(PMS 0-F)", async () => {
    const { deleteMember } = await import("@/actions/users");
    db.tables.memberships.push({ id: "m-staff-b", organization_id: ORG_B, user_id: "staff1", role: "staff", status: "active" });
    db.tables.attendance_sessions.push({ id: "att-b", organization_id: ORG_B, user_id: "staff1" });
    db.tables.cleaning_sessions.push({ id: "cs-b", organization_id: ORG_B, staff_user_id: "staff1" });
    db.tables.annual_leave_requests.push({ id: "lv-b", organization_id: ORG_B, user_id: "staff1" });
    expect(await deleteMember("m-staff")).toEqual({ ok: true });
    expect(db.tables.memberships.find((row) => row.id === "m-staff")).toBeUndefined();
    expect(state.rpcCalls.at(-1)?.args).toMatchObject({ p_delete_profile: false });
    expect(state.authCalls).toHaveLength(0);
  });

  it("다른 조직 소속은 없지만 그 조직 이력이 남아 있으면 멤버십만 지우고 프로필 · 로그인은 남긴다(연쇄 삭제 막기)", async () => {
    const { deleteMember } = await import("@/actions/users");
    db.tables.profiles.push({ id: "staff1", name: "Lee", phone_number: "+81" });
    db.tables.attendance_sessions.push({ id: "att-b", organization_id: ORG_B, user_id: "staff1" });
    expect(await deleteMember("m-staff")).toEqual({ ok: true });
    expect(state.rpcCalls.at(-1)?.args).toMatchObject({ p_delete_profile: false });
    expect(db.tables.profiles.find((row) => row.id === "staff1")).toBeDefined();
    expect(state.authCalls).toHaveLength(0);
  });

  it("다른 조직 멤버십이 남으면 멤버십만 지우고 로그인 계정은 건드리지 않는다", async () => {
    const { deleteMember } = await import("@/actions/users");
    db.tables.memberships.push({ id: "m-staff-b", organization_id: ORG_B, user_id: "staff1", role: "staff", status: "active" });
    expect(await deleteMember("m-staff")).toEqual({ ok: true });
    expect(state.authCalls).toHaveLength(0);
    expect(state.rpcCalls.at(-1)?.args).toMatchObject({ p_delete_profile: false });
  });
});

describe("invite codes", () => {
  const actor = { userId: "actor", role: "owner" as const, sessionOrganizationId: ORG };

  it("매니저 단계는 어드민 단계 기본 역할 초대를 다시 켤 수 없다 — 어드민 단계(오피스 관리자 포함)는 켠다(0-J J3c)", async () => {
    const { setInviteCodeActiveAs } = await import("@/lib/invite-codes-server");
    db.tables.memberships.push({ id: "m-fm", organization_id: ORG, user_id: "fm", role: "field_manager", tier: "manager", status: "active" });
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", tier: "admin", status: "active" });
    db.tables.invite_codes.push({ id: "inv-1", organization_id: ORG, default_role: "office_admin", is_active: false });
    const fm = { userId: "fm", role: "field_manager" as const, sessionOrganizationId: ORG };
    expect(await setInviteCodeActiveAs(fm, { inviteCodeId: "inv-1", organizationId: ORG, active: true })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes[0].is_active).toBe(false);
    const oa = { userId: "oa", role: "office_admin" as const, sessionOrganizationId: ORG };
    expect(await setInviteCodeActiveAs(oa, { inviteCodeId: "inv-1", organizationId: ORG, active: true })).toEqual({ ok: true });
    // J5 ⑦ 고치기 1 A — 끄기도 줄 수 있는 단계의 코드만. 매니저는 어드민 단계 코드를 끄지도 못한다.
    expect(await setInviteCodeActiveAs(fm, { inviteCodeId: "inv-1", organizationId: ORG, active: false })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes[0].is_active).toBe(true);
  });

  it("다른 조직 · 없는 코드면 바뀐 줄이 없어 기록하지 않는다", async () => {
    const { setInviteCodeActiveAs, deleteInviteCodeAs } = await import("@/lib/invite-codes-server");
    db.tables.invite_codes.push({ id: "inv-x", organization_id: ORG_B, default_role: "staff", is_active: true });
    expect(await setInviteCodeActiveAs(actor, { inviteCodeId: "inv-x", organizationId: ORG, active: false })).toEqual({ ok: false, error: "invalid_invite" });
    expect(await deleteInviteCodeAs(actor, { inviteCodeId: "inv-x", organizationId: ORG })).toEqual({ ok: false, error: "invalid_invite" });
    expect(audit.calls).toHaveLength(0);
    expect(db.tables.invite_codes).toHaveLength(1);
  });

  it("직접 넣는 코드는 6자 이상 · 영문 대문자 · 숫자 · 하이픈만", async () => {
    const { createInviteCodeAs } = await import("@/lib/invite-codes-server");
    for (const code of ["AB1", "한글코드입니다", "HARU_2026", "HARU<script>"]) {
      expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "staff", code })).toEqual({ ok: false, error: "invalid_code" });
    }
    expect(db.tables.invite_codes).toHaveLength(0);
    expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "staff", code: "haru 2026" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[0].code).toBe("HARU-2026");
  });

  it("세션 조직 밖의 조직으로는 만들기 · 켜기/끄기 · 삭제 모두 거절(관리 권한이 있어도)", async () => {
    const { createInviteCodeAs, setInviteCodeActiveAs, deleteInviteCodeAs } = await import("@/lib/invite-codes-server");
    // actor 는 ORG_B 에서도 대표 — 그래도 지금 세션 조직(ORG)이 아니면 안 된다.
    db.tables.memberships.push({ id: "m-actor-b", organization_id: ORG_B, user_id: "actor", role: "owner", status: "active" });
    db.tables.invite_codes.push({ id: "inv-b", organization_id: ORG_B, default_role: "staff", is_active: true });
    expect(await createInviteCodeAs(actor, { organizationId: ORG_B, tier: "staff" })).toEqual({ ok: false, error: "forbidden" });
    expect(await setInviteCodeActiveAs(actor, { inviteCodeId: "inv-b", organizationId: ORG_B, active: false })).toEqual({ ok: false, error: "forbidden" });
    expect(await deleteInviteCodeAs(actor, { inviteCodeId: "inv-b", organizationId: ORG_B })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes).toHaveLength(1);
    expect(db.tables.invite_codes[0].is_active).toBe(true);
    // 조직 없는 세션(대표)도 거절.
    expect(await createInviteCodeAs({ ...actor, sessionOrganizationId: null }, { organizationId: ORG, tier: "staff" })).toEqual({ ok: false, error: "forbidden" });
  });

  it("조직 없는 플랫폼(개발자) 세션은 만들기 · 켜기/끄기 · 삭제 모두 거절 — 회사를 고른 뒤 관리", async () => {
    const { createInviteCodeAs, setInviteCodeActiveAs, deleteInviteCodeAs } = await import("@/lib/invite-codes-server");
    const dev = { userId: "dev", role: "developer_super_admin" as typeof actor.role, sessionOrganizationId: null };
    db.tables.platform_admins.push({ id: "pa-dev", user_id: "dev", role: "developer_super_admin", is_active: true });
    db.tables.invite_codes.push({ id: "inv-a", organization_id: ORG, default_role: "staff", is_active: true });
    expect(await createInviteCodeAs(dev, { organizationId: ORG, tier: "staff" })).toEqual({ ok: false, error: "forbidden" });
    expect(await setInviteCodeActiveAs(dev, { inviteCodeId: "inv-a", organizationId: ORG, active: false })).toEqual({ ok: false, error: "forbidden" });
    expect(await deleteInviteCodeAs(dev, { inviteCodeId: "inv-a", organizationId: ORG })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes).toHaveLength(1);
    expect(db.tables.invite_codes[0].is_active).toBe(true);
  });

  it("0-J J5 ⑦ — 매니저는 스태프 단계만, 고용 형태는 어드민만 정한다", async () => {
    const { createInviteCodeAs } = await import("@/lib/invite-codes-server");
    db.tables.memberships.push({ id: "m-fm", organization_id: ORG, user_id: "fm", role: "field_manager", tier: "manager", status: "active" });
    const fm = { userId: "fm", role: "field_manager" as const, sessionOrganizationId: ORG };
    expect(await createInviteCodeAs(fm, { organizationId: ORG, tier: "manager" })).toEqual({ ok: false, error: "invalid_invite" });
    expect(await createInviteCodeAs(fm, { organizationId: ORG, tier: "admin" })).toEqual({ ok: false, error: "invalid_invite" });
    expect(await createInviteCodeAs(fm, { organizationId: ORG, tier: "staff", employmentType: "hourly" })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes).toHaveLength(0);
    expect(await createInviteCodeAs(fm, { organizationId: ORG, tier: "staff", employmentType: "" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[0]).toMatchObject({ tier: "staff", employment_type: null, default_role: "staff" });
    // 어드민: 고용 형태까지 — 시급이면 표시 역할은 알바.
    expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "staff", employmentType: "hourly" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[1]).toMatchObject({ tier: "staff", employment_type: "hourly", default_role: "part_time_staff" });
    expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "admin" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[2]).toMatchObject({ tier: "admin", default_role: "office_admin" });
    // 모르는 값은 거절.
    expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "owner" })).toEqual({ ok: false, error: "invalid_invite" });
    expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "staff", employmentType: "contract" })).toEqual({ ok: false, error: "invalid_invite" });
  });

  it("0-J J5 ⑦ 결정 B — 다시 켜기는 오늘 규칙: 고용 형태가 붙은 코드는 매니저가 못 켠다 · 끄기는 된다", async () => {
    const { setInviteCodeActiveAs } = await import("@/lib/invite-codes-server");
    db.tables.memberships.push({ id: "m-fm", organization_id: ORG, user_id: "fm", role: "field_manager", tier: "manager", status: "active" });
    db.tables.invite_codes.push({ id: "inv-e", organization_id: ORG, default_role: "part_time_staff", tier: "staff", employment_type: "hourly", is_active: false });
    db.tables.invite_codes.push({ id: "inv-old", organization_id: ORG, default_role: "staff", tier: null, employment_type: null, is_active: false });
    const fm = { userId: "fm", role: "field_manager" as const, sessionOrganizationId: ORG };
    expect(await setInviteCodeActiveAs(fm, { inviteCodeId: "inv-e", organizationId: ORG, active: true })).toEqual({ ok: false, error: "employment_admin_only" });
    // 예전 코드(단계 비어 있음)는 역할의 기본 단계(스태프)로 판정 — 매니저도 켠다.
    expect(await setInviteCodeActiveAs(fm, { inviteCodeId: "inv-old", organizationId: ORG, active: true })).toEqual({ ok: true });
    expect(await setInviteCodeActiveAs(actor, { inviteCodeId: "inv-e", organizationId: ORG, active: true })).toEqual({ ok: true });
    expect(await setInviteCodeActiveAs(fm, { inviteCodeId: "inv-e", organizationId: ORG, active: false })).toEqual({ ok: true });
    // 감사 기록: 켜기는 새 책임자(하는 사람)를 남기고, 끄기는 남기지 않는다(고치기 4).
    const metas = (audit.calls as unknown as Array<{ action: string; targetId: string; metadata: Record<string, unknown> }>)
      .filter((c) => c.action === "invite.active" && c.targetId === "inv-e")
      .map((c) => c.metadata);
    expect(metas).toEqual([{ to: true, issuer: actor.userId }, { to: false }]);
  });

  it("만료일은 도쿄 그날 끝(23:59:59 JST)이다", async () => {
    const { createInviteCodeAs } = await import("@/lib/invite-codes-server");
    expect(await createInviteCodeAs(actor, { organizationId: ORG, tier: "staff", expiresAt: "2026-12-01" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[0].expires_at).toBe("2026-12-01T14:59:59.000Z");
  });
});

describe("capabilities fail closed", () => {
  it("멤버십(단계)을 못 읽으면 권한을 주지 않는다", async () => {
    const { memberCapabilities } = await import("@/lib/capabilities-server");
    state.failSelect = (table) => (table === "memberships" ? { code: "XX", message: "timeout" } : null);
    expect(await memberCapabilities(ORG, "actor")).toEqual([]);
  });

  it("권한은 단계에서 나온다 — 개인 권한 표를 못 읽어도 판정은 그대로(0-J J3)", async () => {
    const { memberCapabilities } = await import("@/lib/capabilities-server");
    state.failSelect = (table) => (table === "membership_permission_overrides" ? { code: "XX", message: "timeout" } : null);
    expect(await memberCapabilities(ORG, "staff1")).toEqual(["cleaning.work"]);
    const { getIdentityRows } = await import("@/lib/identity-rows");
    await expect(getIdentityRows("actor")).resolves.toBeDefined();
  });
});

describe("identity rows / onboarding fail closed", () => {
  it.each(["memberships", "platform_admins"])("%s 를 못 읽으면 예외(「멤버십 없음」 온보딩으로 보내지 않는다)", async (table) => {
    const { getIdentityRows } = await import("@/lib/identity-rows");
    state.failSelect = (t) => (t === table ? { code: "XX", message: "timeout" } : null);
    await expect(getIdentityRows("actor")).rejects.toThrow();
  });

  // 0-G G1: 「첫 개발자 가져가기」는 없앴다 — 온보딩은 운영자 자리를 주지 않는다(운영자는 운영 SQL 로만).
  it("온보딩 상태에 첫 운영자 가져가기 칸이 없다", async () => {
    const { getOnboardingState } = await import("@/lib/onboarding");
    const result = (await getOnboardingState()) as { status: string; canClaimPlatformAdmin?: boolean };
    expect(result.status).toBe("needs_profile");
    expect(result.canClaimPlatformAdmin).toBeUndefined();
  });
});

describe("deleteAccount", () => {
  it("어느 조직의 마지막 활성 대표면 { error: 'last_owner' } 를 돌려주고 아무것도 바꾸지 않는다", async () => {
    const { deleteAccount } = await import("@/app/account/actions");
    membership("m-owner2").status = "suspended";
    db.tables.profiles.push({ id: "actor", name: "Kim", phone_number: "+81-90-1111-2222" });
    expect(await deleteAccount()).toEqual({ error: "last_owner" });
    expect(db.tables.profiles[0].name).toBe("Kim");
    expect(membership("m-actor").status).toBe("active");
    expect(state.authCalls).toHaveLength(0);
  });

  it("deleteUser 가 실패하면 delete_failed 를 돌려준다(성공 화면으로 넘기지 않는다)", async () => {
    const { deleteAccount } = await import("@/app/account/actions");
    state.actor = "staff1";
    db.tables.profiles.push({ id: "staff1", name: "Lee", phone_number: "+81-90-1111-3333" });
    state.authError = { message: "auth down" };
    expect(await deleteAccount()).toEqual({ error: "delete_failed" });
  });

  it("플랫폼 개발자가 탈퇴하면 platform_admins 를 끈다", async () => {
    const { deleteAccount } = await import("@/app/account/actions");
    state.actor = "staff1";
    db.tables.profiles.push({ id: "staff1", name: "Lee", phone_number: "+81-90-1111-3333" });
    db.tables.platform_admins.push({ id: "pa-1", user_id: "staff1", role: "developer_super_admin", is_active: true });
    await expect(deleteAccount()).rejects.toThrow("REDIRECT /auth/login");
    expect(db.tables.platform_admins[0].is_active).toBe(false);
    expect(state.authCalls.map((call) => call.fn)).toEqual(["deleteUser"]);
  });
});

describe("updateAccountProfile", () => {
  it("언어만 바꾸면 예전 형식 전화 · 비어 있는 성별을 다시 검사하지 않는다", async () => {
    const { updateAccountProfile } = await import("@/app/account/actions");
    db.tables.profiles.push({ id: "actor", name: "Kim", phone_number: "090 1111", gender: null, birth_date: null, preferred_language: "ko" });
    const form = new FormData();
    form.set("mode", "mobile");
    form.set("name", "Kim");
    form.set("phoneNumber", "090 1111");
    form.set("gender", "");
    form.set("birthDate", "");
    form.set("preferredLanguage", "ja");
    await expect(updateAccountProfile(form)).rejects.toThrow("saved=1");
    expect(db.tables.profiles[0].preferred_language).toBe("ja");
    expect(db.tables.profiles[0].phone_number).toBe("090 1111");
  });

  it("전화를 바꾸면 그 칸은 검사한다", async () => {
    const { updateAccountProfile } = await import("@/app/account/actions");
    db.tables.profiles.push({ id: "actor", name: "Kim", phone_number: "090 1111", gender: "male", birth_date: null, preferred_language: "ko" });
    const form = new FormData();
    form.set("mode", "mobile");
    form.set("name", "Kim");
    form.set("phoneNumber", "12");
    form.set("gender", "male");
    form.set("preferredLanguage", "ko");
    await expect(updateAccountProfile(form)).rejects.toThrow("error=phone_invalid");
    expect(db.tables.profiles[0].phone_number).toBe("090 1111");
  });
});

describe("updateAccountLanguage", () => {
  it("언어만 저장하고 결과를 돌려준다(주소의 ?error= 와 상관없이)", async () => {
    const { updateAccountLanguage } = await import("@/app/account/actions");
    db.tables.profiles.push({ id: "actor", name: "Kim", phone_number: "090 1111", gender: null, preferred_language: "ko" });
    expect(await updateAccountLanguage("en")).toEqual({ ok: true });
    expect(db.tables.profiles[0]).toMatchObject({ preferred_language: "en", phone_number: "090 1111" });
  });

  it("모르는 언어 · 저장 실패 · 로그인 없음은 ok:false", async () => {
    const { updateAccountLanguage } = await import("@/app/account/actions");
    db.tables.profiles.push({ id: "actor", name: "Kim", phone_number: "+81", preferred_language: "ko" });
    expect(await updateAccountLanguage("fr")).toEqual({ ok: false, error: "invalid_language" });
    state.failWrite = (table) => (table === "profiles" ? { code: "XX", message: "boom" } : null);
    expect(await updateAccountLanguage("ja")).toEqual({ ok: false, error: "profile_failed" });
    expect(db.tables.profiles[0].preferred_language).toBe("ko");
    state.actor = null;
    expect(await updateAccountLanguage("ja")).toEqual({ ok: false, error: "unauthenticated" });
  });
});

describe("createInviteCode (대시보드 폼 액션)", () => {
  it("결과를 돌려준다 — 실패는 error, 성공은 ok", async () => {
    vi.doMock("@/lib/session", () => ({ getCurrentAppSession: async () => ({ user: { id: "actor", role: "owner" }, organization: { id: ORG } }) }));
    const { createInviteCode } = await import("@/app/admin/settings/actions");
    const form = new FormData();
    form.set("organizationId", ORG);
    form.set("tier", "staff");
    form.set("code", "AB");
    expect(await createInviteCode(form)).toEqual({ ok: false, error: "invalid_code" });
    form.set("code", "HARU-2026");
    expect(await createInviteCode(form)).toEqual({ ok: true });
    vi.doUnmock("@/lib/session");
  });
});

describe("onboarding", () => {
  it("앱에서 첫 운영자를 만드는 길은 없다(0-G G1)", async () => {
    const actions = await import("@/app/onboarding/actions");
    expect("claimFirstPlatformAdmin" in actions).toBe(false);
  });

  it("초대 미리보기는 없음 · 만료 · 꺼짐 · 다 씀 · 정지 조직을 같은 오류로 돌려준다", async () => {
    const { previewInviteCode } = await import("@/app/onboarding/actions");
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    db.tables.organizations.push({ id: ORG_B, name: "Stopped", status: "suspended" });
    db.tables.invite_codes.push(
      { code: "EXP-111", organization_id: ORG, default_role: "staff", expires_at: past, max_uses: 5, used_count: 0, is_active: true },
      { code: "OFF-111", organization_id: ORG, default_role: "staff", expires_at: future, max_uses: 5, used_count: 0, is_active: false },
      { code: "MAX-111", organization_id: ORG, default_role: "staff", expires_at: future, max_uses: 1, used_count: 1, is_active: true },
      { code: "SUS-111", organization_id: ORG_B, default_role: "staff", expires_at: future, max_uses: 5, used_count: 0, is_active: true },
      { code: "OK-1111", organization_id: ORG, default_role: "staff", expires_at: future, max_uses: 5, used_count: 0, is_active: true, issued_by_user_id: "iss" },
      // J5 ⑦ i35 ② — 책임자가 없거나(지워짐) 더는 그 단계를 줄 수 없으면 멈춘 코드. 밖에는 같은 오류로.
      { code: "ISS-111", organization_id: ORG, default_role: "staff", expires_at: future, max_uses: 5, used_count: 0, is_active: true, issued_by_user_id: null },
      { code: "DEM-111", organization_id: ORG, default_role: "office_admin", tier: "admin", expires_at: future, max_uses: 5, used_count: 0, is_active: true, issued_by_user_id: "iss-m" },
    );
    db.tables.memberships.push(
      { id: "m-iss", organization_id: ORG, user_id: "iss", role: "office_admin", tier: "admin", status: "active" },
      { id: "m-iss-m", organization_id: ORG, user_id: "iss-m", role: "field_manager", tier: "manager", status: "active" },
    );
    for (const code of ["NOPE-111", "EXP-111", "OFF-111", "MAX-111", "SUS-111", "ISS-111", "DEM-111"]) {
      expect(await previewInviteCode(code)).toEqual({ ok: false, errorKey: "invalid_invite" });
    }
    expect(await previewInviteCode("ok-1111")).toMatchObject({ ok: true, organizationName: "Haru" });
    // 배포 창(J5 앱 + 0103 전 DB) — 책임자 칸이 없는 줄은 책임자 확인 없이 예전처럼 합류(07 「J5 ⑦」 창 표).
    db.tables.invite_codes.push({ code: "PRE-0103", organization_id: ORG, default_role: "staff", expires_at: future, max_uses: 5, used_count: 0, is_active: true });
    expect(await previewInviteCode("PRE-0103")).toMatchObject({ ok: true, organizationName: "Haru" });
    // 판정 순서 = 가입 RPC(회사 → 꺼짐 → 책임자 → 기한 → 횟수, 고치기 4): 기한 지났고 책임자도 멈춘 코드는 「멈춤」이 먼저.
    const { validateInviteCode } = await import("@/lib/auth-invite");
    db.tables.invite_codes.push({ code: "ORD-111", organization_id: ORG, default_role: "staff", expires_at: past, max_uses: 1, used_count: 1, is_active: true, issued_by_user_id: null });
    expect(await validateInviteCode("ORD-111")).toEqual({ ok: false, error: "inactive" });
  });

  it("초대 미리보기 — 6자 미만은 바로 invalid, 한 사용자가 10분에 10번 넘게 시도하면 막는다", async () => {
    const { previewInviteCode } = await import("@/app/onboarding/actions");
    inviteAttempts.clear();
    expect(await previewInviteCode("AB12")).toEqual({ ok: false, errorKey: "invalid_invite" });
    for (let i = 0; i < 10; i += 1) await previewInviteCode(`NOPE-${i}00`);
    expect(await previewInviteCode("NOPE-999")).toEqual({ ok: false, errorKey: "invite_rate_limited" });
    inviteAttempts.clear();
  });
});
