import { describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 마지막 수정 작은 7 — 웹훅 뒤 이모지 복구는 회사마다 그 회사 손님 메시지 자격 범위 안에서 돈다
 * (범위 없이 부르면 env 토큰 문이 거절하거나, 다른 회사 예약을 기본 회사 토큰으로 읽는다). 범위를 못 고른 회사는 건너뛴다.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
const seen = vi.hoisted(() => ({ scoped: [] as string[], healed: [] as Array<{ scope: string | null; orgs: string[] }> }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  withGuestMessagesOrganizationCredential: async (organizationId: string, fn: () => Promise<unknown>) => {
    seen.scoped.push(organizationId);
    if (organizationId === "org-none") return { ok: false, reason: "needs_reconnect" };
    const { withBeds24Credential } = await import("@/lib/beds24/credential-context");
    const value = await withBeds24Credential(
      { organizationId, integrationId: `conn-${organizationId}`, baseUrl: "https://beds24.test", resolveToken: async () => ({ ok: true, token: "t" }) },
      fn,
    );
    return { ok: true, value };
  },
}));
vi.mock("@/lib/guest-messages/emoji-repair", async () => {
  const { currentBeds24Credential } = await import("@/lib/beds24/credential-context");
  return {
    healEmojiAfterWebhook: async (_db: unknown, suspects: Array<{ organizationId: string }>) => {
      seen.healed.push({ scope: currentBeds24Credential()?.integrationId ?? null, orgs: suspects.map((s) => s.organizationId) });
      return { healed: suspects.length };
    },
  };
});

import { healWebhookEmojiInOrganizationScope } from "@/lib/beds24/webhook-handler";

const suspect = (organizationId: string, id: string) => ({ organizationId, conversationId: `c${id}`, providerBookingId: id, insertedAt: "2026-12-03T00:00:00Z" });

describe("웹훅 뒤 이모지 복구 — 회사 범위", () => {
  it("회사마다 나눠 그 회사 자격 범위 안에서만 · 범위 없는 회사는 건너뜀", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await healWebhookEmojiInOrganizationScope({} as never, [suspect("org-a", "1"), suspect("org-b", "2"), suspect("org-a", "3"), suspect("org-none", "4")]);
    expect(seen.scoped).toEqual(["org-a", "org-b", "org-none"]);
    expect(seen.healed).toEqual([
      { scope: "conn-org-a", orgs: ["org-a", "org-a"] },
      { scope: "conn-org-b", orgs: ["org-b"] },
    ]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
