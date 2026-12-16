import { beforeEach, describe, expect, it, vi } from "vitest";

// 단계 바꾸기 공용 액션(0-J J5 ③) — 로그인 사용자 클라이언트만 쓰는지 · redirect 없이 코드로 돌려주는지 · 언제 다시 그리는지.

const gate = vi.fn();
const rpc = vi.fn();
const serverClient = vi.fn(async () => ({ rpc }));
const serviceClient = vi.fn();
const revalidatePath = vi.fn();
const redirect = vi.fn();
const scheduleTierNotice = vi.fn();

vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: () => gate() }));
vi.mock("@/lib/org-scope/organization-id", () => ({ sessionOrganizationId: () => "11111111-1111-4111-8111-111111111111" }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: serverClient }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: serviceClient, getSupabaseServiceClient: serviceClient }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/notifications/sources/member-tier", () => ({ scheduleMemberTierChanged: scheduleTierNotice }));

const { changeMemberTier } = await import("@/actions/member-tier");
const MID = "f2d9111c-5c8b-4279-a917-54df90538c35";

beforeEach(() => {
  vi.clearAllMocks();
  gate.mockResolvedValue({ ok: true, session: { user: { id: "actor" } } });
});

describe("changeMemberTier", () => {
  it("로그인 사용자 클라이언트로 RPC 를 부르고 서비스 키는 쓰지 않는다", async () => {
    rpc.mockResolvedValue({ data: { result: "ok", tier: "staff", previous_tier: "manager" }, error: null });
    await expect(changeMemberTier(MID, "staff", "manager")).resolves.toEqual({ ok: true, tier: "staff", changed: true });
    expect(serverClient).toHaveBeenCalledTimes(1);
    expect(serviceClient).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("change_member_tier", {
      p_organization_id: "11111111-1111-4111-8111-111111111111",
      p_membership_id: MID,
      p_new_tier: "staff",
      p_expected_tier: "manager",
    });
    expect(revalidatePath).toHaveBeenCalled();
    // 알림(연결 묶음 3-c) — 당사자에게 이전 · 새 단계, 바꾼 사람은 세션에서.
    expect(scheduleTierNotice).toHaveBeenCalledTimes(1);
    expect(scheduleTierNotice.mock.calls[0]![0]).toMatchObject({
      organizationId: "11111111-1111-4111-8111-111111111111",
      membershipId: MID,
      actorUserId: "actor",
      tierFrom: "manager",
      tierTo: "staff",
    });
  });
  it("stale 이면 지금 값과 함께 돌려주고 다시 그린다", async () => {
    rpc.mockResolvedValue({ data: { result: "stale", tier: "staff" }, error: null });
    await expect(changeMemberTier(MID, "admin", "manager")).resolves.toEqual({ ok: false, error: "stale", tier: "staff" });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/users");
    expect(revalidatePath).toHaveBeenCalledWith("/mobile/users");
  });
  it("no_change · forbidden 은 다시 그리지 않는다", async () => {
    rpc.mockResolvedValueOnce({ data: { result: "no_change", tier: "staff" }, error: null });
    await changeMemberTier(MID, "staff", "staff");
    rpc.mockResolvedValueOnce({ data: { result: "forbidden" }, error: null });
    await expect(changeMemberTier(MID, "staff", "admin")).resolves.toEqual({ ok: false, error: "forbidden" });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(scheduleTierNotice).not.toHaveBeenCalled();
  });
  it("문 밖이면 redirect 없이 코드로", async () => {
    gate.mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(changeMemberTier(MID, "staff", "manager")).resolves.toEqual({ ok: false, error: "unauthenticated" });
    gate.mockResolvedValueOnce({ ok: false, status: 403 });
    await expect(changeMemberTier(MID, "staff", "manager")).resolves.toEqual({ ok: false, error: "forbidden" });
    expect(redirect).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("UUID 가 아니거나 모르는 단계면 DB 에 가지 않고 invalid", async () => {
    await expect(changeMemberTier("not-a-uuid", "staff", "manager")).resolves.toEqual({ ok: false, error: "invalid" });
    await expect(changeMemberTier(MID, "owner", "manager")).resolves.toEqual({ ok: false, error: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
