// 재류카드 만료 알림 크론 — 알림 쓰기 실패 수를 응답에 넣는다(조용히 빠지지 않게, 2026-12-11).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications/recipients-server", () => ({
  notificationRecipientIdsWithCapability: async () => ["admin-1"],
}));
vi.mock("@/lib/notifications/create", () => ({
  createNotification: async (_s: unknown, input: { recipientUserId: string }) =>
    input.recipientUserId === "admin-1"
      ? { created: false, id: null, failed: true }
      : { created: true, id: "n-1", failed: false },
}));

import { runIdDocumentExpiryReminders } from "@/lib/notifications/id-document-reminders";

const tables: Record<string, unknown[]> = {
  staff_id_documents: [{ id: "d-1", organization_id: "org-1", user_id: "u-1", expires_on: "2026-12-20" }],
  memberships: [{ id: "m-1", user_id: "u-1", status: "active" }],
  profiles: [{ id: "u-1", name: "A" }],
};

let errorTable: string | null = null;
beforeEach(() => {
  errorTable = null;
});

function fakeService() {
  return {
    from(table: string) {
      const result =
        errorTable === table ? { data: null, error: { code: "XX000", message: "boom" } } : { data: tables[table] ?? [], error: null };
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "not", "lte", "order", "range"]) chain[m] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return chain;
    },
  } as never;
}

describe("runIdDocumentExpiryReminders — 실패 수", () => {
  it("알림 쓰기 실패는 failed 로 센다", async () => {
    const res = await runIdDocumentExpiryReminders(fakeService(), { organizationId: "org-1", today: "2026-12-11" });
    expect(res).toMatchObject({ due: 1, created: 1, failed: 1 });
  });

  it.each(["memberships", "profiles"])("%s 읽기 실패는 던진다(크론이 끝남 표시를 하지 않게)", async (table) => {
    errorTable = table;
    await expect(
      runIdDocumentExpiryReminders(fakeService(), { organizationId: "org-1", today: "2026-12-11" }),
    ).rejects.toThrow(table);
  });
});
