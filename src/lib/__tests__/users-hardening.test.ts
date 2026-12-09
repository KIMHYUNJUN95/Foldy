// 사용자 관리 점검 수정(2026-11-11) — 서버 쪽. 역할 경합(expectedRole · stale) · 권한 회수 먼저 · DB 마지막 대표 오류 ·
// 대상 조직 역할 · 'invited' 수동 지정 금지 · 회수 대상 확인 · 삭제 이력 조회 실패 · 초대 켜기 역할 확인 · 0행 기록 금지 ·
// 직접 넣는 코드 형식 · 도쿄 만료 · 권한 읽기 실패 시 닫기 · 탈퇴(마지막 대표 · deleteUser 결과 · 개발자 해제) ·
// 첫 개발자 등록 RPC · 초대 미리보기 일반 오류. 실제 DB 를 부르지 않는다(마이그레이션은 PGlite 로 따로 확인).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";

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
    from: (table: string) => db.client.from(table),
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
    const roleChanged = args.p_role != null && args.p_role !== target.role;
    const revoke = roleChanged || (args.p_status != null && args.p_status !== "active");
    if (args.p_role != null) target.role = args.p_role;
    if (args.p_status != null) target.status = args.p_status;
    return { data: { result: "ok", revoked: revoke ? revokeAll() : [] }, error: null };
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
        { id: "m-actor", organization_id: ORG, user_id: "actor", role: "owner", status: "active" },
        { id: "m-owner2", organization_id: ORG, user_id: "owner2", role: "owner", status: "active" },
        { id: "m-staff", organization_id: ORG, user_id: "staff1", role: "staff", status: "active" },
        { id: "m-staff2", organization_id: ORG, user_id: "staff2", role: "staff", status: "active" },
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

  it("정지: DB 거래(상태 + 회수)를 먼저, 로그인 잠금은 그 뒤", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: true });
    expect(state.order).toEqual(["rpc:apply_membership_change", "auth:updateUserById"]);
    expect(membership("m-staff").status).toBe("suspended");
    expect(activeOverride("ov-staff")).toBe(false);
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

  it("정지: 거래 뒤 로그인 잠금이 실패하면 save_failed — DB 는 정지 + 회수로 맞게 남는다(세션 문이 정지 멤버를 막는다)", async () => {
    const { setMemberStatus } = await import("@/actions/users");
    state.authError = { message: "auth down" };
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: false, error: "save_failed" });
    expect(membership("m-staff").status).toBe("suspended");
    expect(activeOverride("ov-staff")).toBe(false);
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

  it("다른 조직에도 속한 사람은 이 조직 대표급만 — 사용자 관리 권한만 있는 사무 관리자는 protected_member", async () => {
    const { unlockMemberLogin } = await import("@/actions/users");
    db.tables.memberships.push({ id: "m-staff-b", organization_id: ORG_B, user_id: "staff1", role: "staff", status: "suspended" });
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", status: "active" });
    db.tables.membership_permission_overrides.push({ id: "ov-um", organization_id: ORG, user_id: "oa", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    state.actor = "oa";
    expect(await unlockMemberLogin("m-staff")).toEqual({ ok: false, error: "protected_member" });
    expect(locks.calls).toHaveLength(0);
    // 같은 사무 관리자도 이 조직에만 속한 사람은 푼다.
    expect(await unlockMemberLogin("m-staff2")).toEqual({ ok: true });
    // 대표(owner)는 다른 조직에도 속한 사람을 푼다.
    state.actor = "actor";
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

describe("revokePermissionOverrideAction", () => {
  it("다른 사람의 지정 id 로는 회수하지 않고 기록도 남기지 않는다", async () => {
    const { revokePermissionOverrideAction } = await import("@/actions/users");
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff", overrideId: "ov-staff2" })).toEqual({
      ok: false,
      error: "invalid_override",
    });
    expect(activeOverride("ov-staff2")).toBe(true);
    expect(audit.calls).toHaveLength(0);
  });

  it("그 사람의 지정이면 회수하고 기록한다", async () => {
    const { revokePermissionOverrideAction } = await import("@/actions/users");
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff", overrideId: "ov-staff" })).toEqual({ ok: true });
    expect(activeOverride("ov-staff")).toBe(false);
    expect(audit.calls.map((call) => call.action)).toEqual(["member.permission_revoke"]);
  });
});

describe("user.manage 개인 위임은 대표만(Q4 2026-12-08)", () => {
  const grantUserManage = async (membershipId = "m-staff") => {
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    return grantPermissionOverrideAction({ membershipId, permissionKey: "user.manage", reason: "위임" });
  };

  it("그 회사 대표(owner)는 user.manage 를 위임한다", async () => {
    const result = await grantUserManage();
    expect(result.ok).toBe(true);
    expect(audit.calls.map((call) => call.action)).toEqual(["member.permission_grant"]);
  });

  it("전무는 대표급이어도 user.manage 를 위임하지 못한다(forbidden)", async () => {
    db.tables.memberships.push({ id: "m-smd", organization_id: ORG, user_id: "smd", role: "senior_managing_director", status: "active" });
    state.actor = "smd";
    expect(await grantUserManage()).toEqual({ ok: false, error: "forbidden" });
    // 다른 키는 전무도 그대로 준다 — 막는 것은 위임 키뿐이다.
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    expect((await grantPermissionOverrideAction({ membershipId: "m-staff2", permissionKey: "leave.approve", reason: "x" })).ok).toBe(true);
  });

  it("user.manage 를 위임받은 직원은 다시 위임하지 못한다(번짐 막기, 2026-07-13)", async () => {
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", status: "active" });
    db.tables.membership_permission_overrides.push({ id: "ov-um", organization_id: ORG, user_id: "oa", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    state.actor = "oa";
    expect(await grantUserManage()).toEqual({ ok: false, error: "forbidden" });
  });

  it("B 회사 대표는 세션 회사(B) 밖 A 회사 멤버에게 위임하지 못한다", async () => {
    db.tables.memberships.push({ id: "m-owner-b", organization_id: ORG_B, user_id: "ownerB", role: "owner", status: "active" });
    state.actor = "ownerB";
    state.sessionOrg = ORG_B;
    const result = await grantUserManage("m-staff");
    expect(result.ok).toBe(false);
    expect(db.tables.membership_permission_overrides.some((row) => row.permission_key === "user.manage")).toBe(false);
  });

  it("회수도 대표만 — 전무는 user.manage 위임을 거둘 수 없다", async () => {
    db.tables.membership_permission_overrides.push({ id: "ov-um2", organization_id: ORG, user_id: "staff1", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    db.tables.memberships.push({ id: "m-smd", organization_id: ORG, user_id: "smd", role: "senior_managing_director", status: "active" });
    const { revokePermissionOverrideAction } = await import("@/actions/users");
    state.actor = "smd";
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff", overrideId: "ov-um2" })).toEqual({ ok: false, error: "forbidden" });
    state.actor = "actor";
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff", overrideId: "ov-um2" })).toEqual({ ok: true });
  });
});

describe("user.manage 위임 — 운영자 + 그 회사 활성 멤버(0-G G1 항목 9, 안 C)", () => {
  const grantUserManage = async (membershipId = "m-staff") => {
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    return grantPermissionOverrideAction({ membershipId, permissionKey: "user.manage", reason: "위임" });
  };

  it("운영자이면서 그 회사 활성 멤버(전무)는 user.manage 를 위임 · 회수한다", async () => {
    db.tables.memberships.push({ id: "m-op", organization_id: ORG, user_id: "op", role: "senior_managing_director", status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: true });
    state.actor = "op";
    expect((await grantUserManage()).ok).toBe(true);
    db.tables.membership_permission_overrides.push({ id: "ov-um-op", organization_id: ORG, user_id: "staff2", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    const { revokePermissionOverrideAction } = await import("@/actions/users");
    expect(await revokePermissionOverrideAction({ membershipId: "m-staff2", overrideId: "ov-um-op" })).toEqual({ ok: true });
  });

  it("운영자가 꺼져 있으면(is_active=false) 전무는 다시 위임하지 못한다", async () => {
    db.tables.memberships.push({ id: "m-op", organization_id: ORG, user_id: "op", role: "senior_managing_director", status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: false });
    state.actor = "op";
    expect(await grantUserManage()).toEqual({ ok: false, error: "forbidden" });
  });

  it("운영자라도 대상 회사(A)의 멤버가 아니면 위임하지 못한다 — 세션 회사(B) 밖", async () => {
    db.tables.memberships.push({ id: "m-op-b", organization_id: ORG_B, user_id: "op", role: "owner", status: "active" });
    db.tables.platform_admins.push({ id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: true });
    state.actor = "op";
    state.sessionOrg = ORG_B;
    expect((await grantUserManage("m-staff")).ok).toBe(false);
    expect(db.tables.membership_permission_overrides.some((row) => row.permission_key === "user.manage")).toBe(false);
  });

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

  it("운영자 + office_admin 멤버는 권한 표(개인 부여)를 바꾼다", async () => {
    addOperator("office_admin");
    const { grantPermissionOverrideAction } = await import("@/actions/users");
    const result = await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" });
    expect(result.ok).toBe(true);
  });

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

  it("운영자가 아닌 office_admin(user.manage 부여) — 권한 표 forbidden · 대표 변경 protected_member (변화 없음)", async () => {
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", status: "active" });
    db.tables.membership_permission_overrides.push({ id: "ov-um", organization_id: ORG, user_id: "oa", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    state.actor = "oa";
    const { grantPermissionOverrideAction, setMemberStatus } = await import("@/actions/users");
    expect(
      await grantPermissionOverrideAction({ membershipId: "m-staff", permissionKey: "leave.approve", reason: "x" }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await setMemberStatus("m-owner2", "suspended")).toEqual({ ok: false, error: "protected_member" });
  });

  it("user.manage 개인 차단은 부여보다 앞선다 — office_admin 은 사용자 관리 액션이 막힌다", async () => {
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", status: "active" });
    db.tables.membership_permission_overrides.push(
      { id: "ov-um", organization_id: ORG, user_id: "oa", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null },
      { id: "ov-um-deny", organization_id: ORG, user_id: "oa", permission_key: "user.manage", effect: "deny", revoked_at: null, expires_at: null },
    );
    state.actor = "oa";
    const { setMemberStatus } = await import("@/actions/users");
    expect(await setMemberStatus("m-staff", "suspended")).toEqual({ ok: false, error: "forbidden" });
    expect(membership("m-staff").status).toBe("active");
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

  it("오피스 관리자는 대표급 기본 역할 초대를 다시 켤 수 없다", async () => {
    const { setInviteCodeActiveAs } = await import("@/lib/invite-codes-server");
    db.tables.memberships.push({ id: "m-oa", organization_id: ORG, user_id: "oa", role: "office_admin", status: "active" });
    db.tables.membership_permission_overrides.push({ id: "ov-um", organization_id: ORG, user_id: "oa", permission_key: "user.manage", effect: "grant", revoked_at: null, expires_at: null });
    db.tables.invite_codes.push({ id: "inv-1", organization_id: ORG, default_role: "office_admin", is_active: false });
    const result = await setInviteCodeActiveAs({ userId: "oa", role: "office_admin", sessionOrganizationId: ORG }, { inviteCodeId: "inv-1", organizationId: ORG, active: true });
    expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes[0].is_active).toBe(false);
    // 끄기는 된다(권한을 줄이는 쪽).
    db.tables.invite_codes[0].is_active = true;
    expect(await setInviteCodeActiveAs({ userId: "oa", role: "office_admin", sessionOrganizationId: ORG }, { inviteCodeId: "inv-1", organizationId: ORG, active: false })).toEqual({ ok: true });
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
      expect(await createInviteCodeAs(actor, { organizationId: ORG, defaultRole: "staff", code })).toEqual({ ok: false, error: "invalid_code" });
    }
    expect(db.tables.invite_codes).toHaveLength(0);
    expect(await createInviteCodeAs(actor, { organizationId: ORG, defaultRole: "staff", code: "haru 2026" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[0].code).toBe("HARU-2026");
  });

  it("세션 조직 밖의 조직으로는 만들기 · 켜기/끄기 · 삭제 모두 거절(관리 권한이 있어도)", async () => {
    const { createInviteCodeAs, setInviteCodeActiveAs, deleteInviteCodeAs } = await import("@/lib/invite-codes-server");
    // actor 는 ORG_B 에서도 대표 — 그래도 지금 세션 조직(ORG)이 아니면 안 된다.
    db.tables.memberships.push({ id: "m-actor-b", organization_id: ORG_B, user_id: "actor", role: "owner", status: "active" });
    db.tables.invite_codes.push({ id: "inv-b", organization_id: ORG_B, default_role: "staff", is_active: true });
    expect(await createInviteCodeAs(actor, { organizationId: ORG_B, defaultRole: "staff" })).toEqual({ ok: false, error: "forbidden" });
    expect(await setInviteCodeActiveAs(actor, { inviteCodeId: "inv-b", organizationId: ORG_B, active: false })).toEqual({ ok: false, error: "forbidden" });
    expect(await deleteInviteCodeAs(actor, { inviteCodeId: "inv-b", organizationId: ORG_B })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes).toHaveLength(1);
    expect(db.tables.invite_codes[0].is_active).toBe(true);
    // 조직 없는 세션(대표)도 거절.
    expect(await createInviteCodeAs({ ...actor, sessionOrganizationId: null }, { organizationId: ORG, defaultRole: "staff" })).toEqual({ ok: false, error: "forbidden" });
  });

  it("조직 없는 플랫폼(개발자) 세션은 만들기 · 켜기/끄기 · 삭제 모두 거절 — 회사를 고른 뒤 관리", async () => {
    const { createInviteCodeAs, setInviteCodeActiveAs, deleteInviteCodeAs } = await import("@/lib/invite-codes-server");
    const dev = { userId: "dev", role: "developer_super_admin" as typeof actor.role, sessionOrganizationId: null };
    db.tables.platform_admins.push({ id: "pa-dev", user_id: "dev", role: "developer_super_admin", is_active: true });
    db.tables.invite_codes.push({ id: "inv-a", organization_id: ORG, default_role: "staff", is_active: true });
    expect(await createInviteCodeAs(dev, { organizationId: ORG, defaultRole: "staff" })).toEqual({ ok: false, error: "forbidden" });
    expect(await setInviteCodeActiveAs(dev, { inviteCodeId: "inv-a", organizationId: ORG, active: false })).toEqual({ ok: false, error: "forbidden" });
    expect(await deleteInviteCodeAs(dev, { inviteCodeId: "inv-a", organizationId: ORG })).toEqual({ ok: false, error: "forbidden" });
    expect(db.tables.invite_codes).toHaveLength(1);
    expect(db.tables.invite_codes[0].is_active).toBe(true);
  });

  it("만료일은 도쿄 그날 끝(23:59:59 JST)이다", async () => {
    const { createInviteCodeAs } = await import("@/lib/invite-codes-server");
    expect(await createInviteCodeAs(actor, { organizationId: ORG, defaultRole: "staff", expiresAt: "2026-12-01" })).toEqual({ ok: true });
    expect(db.tables.invite_codes[0].expires_at).toBe("2026-12-01T14:59:59.000Z");
  });
});

describe("capabilities fail closed", () => {
  it("개인 부여 · 차단을 못 읽으면 역할 기본 권한도 주지 않는다", async () => {
    const { memberCapabilities } = await import("@/lib/capabilities-server");
    state.failSelect = (table) => (table === "membership_permission_overrides" ? { code: "XX", message: "timeout" } : null);
    expect(await memberCapabilities(ORG, "actor")).toEqual([]);
  });

  it("세션 행 읽기에서 개인 권한을 못 읽으면 예외(차단이 사라진 세션을 만들지 않는다)", async () => {
    const { getIdentityRows } = await import("@/lib/identity-rows");
    state.failSelect = (table) => (table === "membership_permission_overrides" ? { code: "XX", message: "timeout" } : null);
    await expect(getIdentityRows("actor")).rejects.toThrow();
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

  it("알림 받는 사람 고르기는 읽기 실패면 빈 목록 + 오류 로그", async () => {
    const { memberIdsWithCapability } = await import("@/lib/capabilities-server");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    state.failSelect = (t) => (t === "membership_permission_overrides" ? { code: "XX", message: "timeout" } : null);
    expect(await memberIdsWithCapability(ORG, "payroll.view")).toEqual([]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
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
    form.set("defaultRole", "staff");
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
      { code: "OK-1111", organization_id: ORG, default_role: "staff", expires_at: future, max_uses: 5, used_count: 0, is_active: true },
    );
    for (const code of ["NOPE-111", "EXP-111", "OFF-111", "MAX-111", "SUS-111"]) {
      expect(await previewInviteCode(code)).toEqual({ ok: false, errorKey: "invalid_invite" });
    }
    expect(await previewInviteCode("ok-1111")).toMatchObject({ ok: true, organizationName: "Haru" });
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
