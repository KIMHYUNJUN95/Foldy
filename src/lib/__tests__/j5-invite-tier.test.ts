import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const fake = vi.hoisted(() => {
  const state = {
    db: { invite_codes: [], memberships: [], platform_admins: [], profiles: [] } as Record<string, Row[]>,
    ranks: {} as Record<string, "admin" | "manager" | "staff">,
    rpcCalls: [] as { name: string; args: Row }[],
    rpcResult: { result: "ok" } as Row,
  };
  const from = (table: string) => {
    let rows = [...(state.db[table] ?? [])];
    const api = {
      select: () => api,
      eq: (key: string, value: unknown) => ((rows = rows.filter((row) => row[key] === value)), api),
      in: (key: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[key]))), api),
      order: () => api,
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
    };
    return api;
  };
  const client = {
    from,
    rpc: (name: string, args: Row) => {
      state.rpcCalls.push({ name, args });
      return Promise.resolve({ data: state.rpcResult, error: null });
    },
  };
  return { state, client };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fake.client }));
vi.mock("@/lib/user-audit", () => ({ INVITE_AUDIT_TARGET: "invite_code", logUserAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/user-management-access", () => ({
  actorCanManageUsersInOrg: vi.fn(async () => true),
  readActorRankInOrg: vi.fn(async (userId: string) => fake.state.ranks[userId] ?? null),
}));
import {
  canSetInviteEmployment,
  deleteInviteCodeAs,
  effectiveInviteTier,
  listInvitesForActor,
  selectableInviteTiers,
  setInviteCodeActiveAs,
} from "@/lib/invite-codes-server";
import { inviteState, issuerCanStillIssue } from "@/lib/invite-list";

/**
 * 0-J J5 ⑦ — 초대는 단계를 고른다. 순수 규칙 + 마이그레이션(202612220103) 글자 지킴이.
 * 실제 역할 시험은 scripts/dev/0j-j5-role-sim.sql 「I」(로컬 · rollback).
 */
describe("invite tier rules", () => {
  it("고를 수 있는 단계 — 어드민 셋 · 매니저는 스태프만 · 스태프는 없음", () => {
    expect(selectableInviteTiers("admin")).toEqual(["admin", "manager", "staff"]);
    expect(selectableInviteTiers("manager")).toEqual(["staff"]);
    expect(selectableInviteTiers("staff")).toEqual([]);
    expect(selectableInviteTiers(null)).toEqual([]);
  });

  it("고용 형태는 어드민 단계만", () => {
    expect(canSetInviteEmployment("admin")).toBe(true);
    expect(canSetInviteEmployment("manager")).toBe(false);
    expect(canSetInviteEmployment("staff")).toBe(false);
    expect(canSetInviteEmployment(null)).toBe(false);
  });

  // 0-J J6c — 역할 칸은 앱이 쓰지 않는다(DB 트리거가 단계 + 고용 형태로 채움).
  it("단계 → 표시 역할 함수는 없어졌다", async () => {
    const mod = await import("@/lib/invite-codes-server");
    expect("inviteRoleForTier" in mod).toBe(false);
  });

  it("단계가 비어 있는 예전 코드는 어떤 단계로도 짐작하지 않는다 — 「옛 코드」(null)(0-J J6c · 빈 값이 어드민이 되면 안 됨)", () => {
    expect(effectiveInviteTier({ tier: null })).toBeNull();
    expect(effectiveInviteTier({ tier: "manager" })).toBe("manager");
    expect(effectiveInviteTier({ tier: "staff" })).toBe("staff");
  });
});

describe("202612220103_j5_invite_tier.sql", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202612220103_j5_invite_tier.sql"), "utf8");

  it("칸 두 개 · 고용 형태 값 제한", () => {
    expect(sql).toMatch(/add column if not exists tier public\.org_tier/);
    expect(sql).toMatch(/add column if not exists employment_type text/);
    expect(sql).toMatch(/employment_type is null or employment_type in \('hourly', 'salaried'\)/);
  });

  it("쓰기 판정 트리거 — 만들기 · 다시 켜기 · 단계/고용/역할 바꾸기를 모두 본다", () => {
    expect(sql).toMatch(/before insert or update or delete\s+on public\.invite_codes/);
    for (const key of ["invite_tier_forbidden", "invite_employment_admin_only", "invite_actor_required"]) expect(sql).toContain(key);
    expect(sql).toMatch(/revoke all on function public\.invite_codes_tier_guard\(\) from public, anon, authenticated/);
  });

  it("켜기/끄기 RPC 는 service_role 만 · search_path 고정", () => {
    expect(sql).toMatch(/revoke all on function public\.set_invite_code_active\(uuid, uuid, uuid, boolean\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.set_invite_code_active\(uuid, uuid, uuid, boolean\) to service_role/);
    const def = sql.slice(sql.indexOf("create or replace function public.set_invite_code_active("));
    expect(def.slice(0, 600)).toMatch(/security definer\s+set search_path = ''/);
    expect(sql).not.toMatch(/grant execute on function public\.set_invite_code_active[^;]*authenticated/);
  });
});

const ORG = "org-x";
const FUTURE = "2099-01-01T00:00:00Z";
function invite(code: string, extra: Row): Row {
  return {
    id: `id-${code}`,
    code,
    name: code.toLowerCase(),
    organization_id: ORG,
    default_role: "staff",
    tier: "staff",
    employment_type: null,
    expires_at: FUTURE,
    max_uses: 5,
    used_count: 0,
    is_active: true,
    created_by_user_id: "adm",
    issued_by_user_id: "adm",
    created_at: "2026-12-01T00:00:00Z",
    ...extra,
  };
}
function seed() {
  fake.state.ranks = { adm: "admin", mgr: "manager", st: "staff" };
  fake.state.rpcCalls = [];
  fake.state.rpcResult = { result: "ok" };
  fake.state.db = {
    invite_codes: [
      invite("ADM-CODE-1", { tier: "admin", default_role: "office_admin" }),
      invite("MGR-CODE-1", { tier: "manager", default_role: "field_manager" }),
      invite("OLD-ADMIN-ROLE", { tier: null, default_role: "office_admin" }),
      invite("STAFF-OK-1", { issued_by_user_id: "mgr", created_by_user_id: "mgr" }),
      invite("STAFF-HOURLY-MGR", { employment_type: "hourly", default_role: "part_time_staff", issued_by_user_id: "mgr" }),
      invite("STAFF-GONE", { issued_by_user_id: "gone" }),
      invite("STAFF-NULL", { issued_by_user_id: null }),
      invite("STAFF-HOURLY-ADM", { employment_type: "hourly", default_role: "part_time_staff" }),
    ],
    memberships: [
      { organization_id: ORG, user_id: "adm", tier: "admin", status: "active" },
      { organization_id: ORG, user_id: "mgr", tier: "manager", status: "active" },
      { organization_id: ORG, user_id: "gone", tier: "admin", status: "suspended" },
    ],
    platform_admins: [],
    profiles: [
      { id: "adm", name: "Admin A" },
      { id: "mgr", name: "Manager M" },
    ],
  };
}
const actor = (userId: string) => ({ userId, sessionOrganizationId: ORG });

describe("책임자 판정(i35 ②) · 상태", () => {
  it("issuerCanStillIssue — 순위 · 단계 · 고용 형태", () => {
    expect(issuerCanStillIssue(null, "staff", null)).toBe(false);
    expect(issuerCanStillIssue("admin", "admin", "hourly")).toBe(true);
    expect(issuerCanStillIssue("manager", "staff", null)).toBe(true);
    expect(issuerCanStillIssue("manager", "staff", "hourly")).toBe(false);
    expect(issuerCanStillIssue("manager", "admin", null)).toBe(false);
    expect(issuerCanStillIssue("staff", "staff", null)).toBe(false);
  });

  it("상태 순서 — 꺼 둠 > 멈춤 > 다 씀", () => {
    const row = { is_active: true, used_count: 5, max_uses: 5, expires_at: FUTURE };
    expect(inviteState(row, 0, false)).toBe("stopped");
    expect(inviteState({ ...row, is_active: false }, 0, false)).toBe("off");
    expect(inviteState(row, 0, true)).toBe("used");
  });
});

describe("목록은 서버가 단계로 거른다(고치기 1 A)", () => {
  it("매니저 — 어드민 · 매니저 · 예전 어드민 역할 코드는 코드 글자까지 안 내려간다", async () => {
    seed();
    const rows = await listInvitesForActor("mgr", ORG, 0);
    const codes = rows.map((row) => row.invite.code);
    expect(codes).not.toContain("ADM-CODE-1");
    expect(codes).not.toContain("MGR-CODE-1");
    expect(codes).not.toContain("OLD-ADMIN-ROLE");
    expect(JSON.stringify(rows)).not.toMatch(/ADM-CODE-1|MGR-CODE-1|OLD-ADMIN-ROLE/);
    expect(codes).toContain("STAFF-OK-1");
  });

  it("스태프 · 멤버 아님 — 빈 목록", async () => {
    seed();
    expect(await listInvitesForActor("st", ORG, 0)).toEqual([]);
    expect(await listInvitesForActor("nobody", ORG, 0)).toEqual([]);
  });

  it("어드민 — 모두 보이고 멈춤 · 책임자 이름 · 켜기 가능을 서버가 정한다", async () => {
    seed();
    const rows = await listInvitesForActor("adm", ORG, 0);
    const by = Object.fromEntries(rows.map((row) => [row.invite.code, row]));
    expect(rows).toHaveLength(8);
    expect(by["STAFF-OK-1"].state).toBe("live");
    expect(by["STAFF-OK-1"].issuerName).toBe("Manager M");
    expect(by["STAFF-HOURLY-MGR"].state).toBe("stopped");
    expect(by["STAFF-GONE"].state).toBe("stopped");
    expect(by["STAFF-NULL"].state).toBe("stopped");
    expect(by["STAFF-NULL"].issuerName).toBeNull();
    expect(by["STAFF-HOURLY-ADM"].state).toBe("live");
    expect(by["STAFF-HOURLY-ADM"].canActivate).toBe(true);
  });

  it("매니저 — 고용 형태 코드는 켜기 불가로 표시", async () => {
    seed();
    const rows = await listInvitesForActor("mgr", ORG, 0);
    const hourly = rows.find((row) => row.invite.code === "STAFF-HOURLY-MGR");
    expect(hourly?.state).toBe("stopped");
    expect(hourly?.canActivate).toBe(false);
  });
});

describe("단계 없는 옛 코드 — 사용 불가(0-J J6c 2단계)", () => {
  it("어드민 목록에만 보이고, 켜져 있어도 「멈춤」 · 켜기 없음 · 단계 칸 비움", async () => {
    seed();
    const rows = await listInvitesForActor("adm", ORG, 0);
    const legacy = rows.find((row) => row.invite.code === "OLD-ADMIN-ROLE");
    expect(legacy).toBeDefined();
    expect(legacy?.tier).toBeNull();
    expect(legacy?.canActivate).toBe(false);
    expect(["stopped", "off", "used", "expired"]).toContain(legacy?.state);
    expect(legacy?.state).not.toBe("live");
  });

  it("어드민도 켤 수 없다(RPC 안 감) · 끄기는 어드민만", async () => {
    seed();
    const on = await setInviteCodeActiveAs(actor("adm"), { inviteCodeId: "id-OLD-ADMIN-ROLE", organizationId: ORG, active: true });
    expect(on).toEqual({ ok: false, error: "forbidden" });
    expect(fake.state.rpcCalls).toEqual([]);
    const off = await setInviteCodeActiveAs(actor("adm"), { inviteCodeId: "id-OLD-ADMIN-ROLE", organizationId: ORG, active: false });
    expect(off).toEqual({ ok: true });
  });

  it("지우기도 어드민만 — 매니저는 id 로 지워도 forbidden(RPC 안 감)", async () => {
    seed();
    const denied = await deleteInviteCodeAs(actor("mgr"), { inviteCodeId: "id-OLD-ADMIN-ROLE", organizationId: ORG });
    expect(denied).toEqual({ ok: false, error: "forbidden" });
    expect(fake.state.rpcCalls).toEqual([]);
    expect(await deleteInviteCodeAs(actor("adm"), { inviteCodeId: "id-OLD-ADMIN-ROLE", organizationId: ORG })).toEqual({ ok: true });
    expect(fake.state.rpcCalls).toHaveLength(1);
  });
});

describe("켜기 · 끄기 · 지우기 — 줄 수 있는 단계만(고치기 1 A) · 응답에 코드 글자 없음", () => {
  it("매니저가 어드민 코드를 끄기 · 켜기 → forbidden, RPC 까지 안 감", async () => {
    seed();
    for (const active of [false, true]) {
      const result = await setInviteCodeActiveAs(actor("mgr"), { inviteCodeId: "id-ADM-CODE-1", organizationId: ORG, active });
      expect(result).toEqual({ ok: false, error: "forbidden" });
    }
    const legacy = await setInviteCodeActiveAs(actor("mgr"), { inviteCodeId: "id-OLD-ADMIN-ROLE", organizationId: ORG, active: false });
    expect(legacy).toEqual({ ok: false, error: "forbidden" });
    expect(fake.state.rpcCalls).toEqual([]);
  });

  it("매니저가 고용 형태 코드 다시 켜기 → employment_admin_only(따로 오류), 끄기는 됨", async () => {
    seed();
    const on = await setInviteCodeActiveAs(actor("mgr"), { inviteCodeId: "id-STAFF-HOURLY-MGR", organizationId: ORG, active: true });
    expect(on).toEqual({ ok: false, error: "employment_admin_only" });
    expect(fake.state.rpcCalls).toEqual([]);
    const off = await setInviteCodeActiveAs(actor("mgr"), { inviteCodeId: "id-STAFF-HOURLY-MGR", organizationId: ORG, active: false });
    expect(off).toEqual({ ok: true });
    expect(fake.state.rpcCalls[0]).toMatchObject({ name: "set_invite_code_active", args: { p_actor_user_id: "mgr", p_active: false } });
  });

  it("DB 가 employment_admin_only · forbidden 을 돌려주면 그대로 옮긴다", async () => {
    seed();
    fake.state.rpcResult = { result: "employment_admin_only" };
    expect(await setInviteCodeActiveAs(actor("adm"), { inviteCodeId: "id-STAFF-HOURLY-ADM", organizationId: ORG, active: true })).toEqual({
      ok: false,
      error: "employment_admin_only",
    });
    fake.state.rpcResult = { result: "forbidden" };
    expect(await setInviteCodeActiveAs(actor("adm"), { inviteCodeId: "id-ADM-CODE-1", organizationId: ORG, active: false })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });

  it("지우기는 하는 사람을 넘기는 RPC 로 — DB 판정을 그대로", async () => {
    seed();
    fake.state.rpcResult = { result: "forbidden" };
    const denied = await deleteInviteCodeAs(actor("mgr"), { inviteCodeId: "id-ADM-CODE-1", organizationId: ORG });
    expect(denied).toEqual({ ok: false, error: "forbidden" });
    expect(fake.state.rpcCalls[0]).toEqual({
      name: "delete_invite_code",
      args: { p_actor_user_id: "mgr", p_invite_code_id: "id-ADM-CODE-1", p_organization_id: ORG },
    });
    fake.state.rpcResult = { result: "not_found" };
    expect(await deleteInviteCodeAs(actor("adm"), { inviteCodeId: "nope", organizationId: ORG })).toEqual({ ok: false, error: "invalid_invite" });
    fake.state.rpcResult = { result: "ok" };
    expect(await deleteInviteCodeAs(actor("adm"), { inviteCodeId: "id-STAFF-OK-1", organizationId: ORG })).toEqual({ ok: true });
  });
});

describe("202612220103 — 책임자 칸 · 합류 ②", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202612220103_j5_invite_tier.sql"), "utf8");
  it("책임자 칸(issued_by_user_id) · FK set null · 지우기 RPC", () => {
    expect(sql).toMatch(/add column if not exists issued_by_user_id uuid/);
    expect(sql).toMatch(/on delete set null/);
    expect(sql).toMatch(/grant execute on function public\.delete_invite_code\(uuid, uuid, uuid\) to service_role/);
  });
  it("합류는 책임자를 다시 확인하고 고용 이력은 좁은 길(foldy.employment_join)로만", () => {
    const join = sql.slice(sql.indexOf("create or replace function public.join_organization_with_invite_code("));
    expect(join).toMatch(/tier_change_allowed\(/);
    expect(join).toMatch(/for share/);
    expect(join).toMatch(/foldy\.employment_join/);
    expect(join).toContain("invite_inactive");
  });
});
