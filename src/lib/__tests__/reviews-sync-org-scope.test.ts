import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ target: null as string | null, scopedOrgs: [] as string[] }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  withBeds24OrganizationCredential: async (_db: unknown, organizationId: string) => {
    state.scopedOrgs.push(organizationId);
    return { ok: false, reason: state.target ?? "no_connection" };
  },
}));

import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { syncOrganizationReviews } from "@/lib/beds24/reviews-sync";

describe("0-C-2b-2 ⑨ 리뷰 수집은 그 회사 Beds24 자격으로만", () => {
  it("연결이 없는 회사는 env 토큰으로 부르지 않고 건너뛴 이유만 남긴다", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    state.target = "needs_reconnect";
    const result = await syncOrganizationReviews({ organizationId: "org-b", sinceDays: 45 });
    expect(state.scopedOrgs).toEqual(["org-b"]);
    expect(result.skipped).toEqual(["reviews-sync:no-connection:needs_reconnect"]);
    expect(result.requests).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("이미 다른 회사 연결 범위 안이면 그 자격으로 부르지 않고 멈춘다(수정 작은 1)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(
      withBeds24Credential(
        { organizationId: "org-a", integrationId: "int-a", baseUrl: "https://beds24.test", resolveToken: async () => ({ ok: true as const, token: "t" }) },
        () => syncOrganizationReviews({ organizationId: "org-b" }),
      ),
    ).rejects.toThrow(/reviews_sync_scope_mismatch/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
