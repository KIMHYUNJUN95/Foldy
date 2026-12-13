// N3 고치기 — 예전 직접 알림(createNotification)이 부른 종류를 그대로 저장한다.
// task_completed 는 카탈로그 키가 task.updated 라도 task_completed 로 남아야 화면이 「완료」로 그린다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Constants, type Database } from "@/types/database";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/notifications/engine-server", () => ({
  loadRecipientContext: async () => ({
    members: [{ userId: "u-1", tier: "admin" }],
    duty: { clockedIn: new Set(["u-1"]), scheduled: new Set(["u-1"]) },
    nowMinutes: 12 * 60,
  }),
  loadPushChannels: async () => new Map(),
}));

import { createNotification } from "@/lib/notifications/create";

type Row = Record<string, unknown>;
type NotificationType = Database["public"]["Enums"]["notification_type"];

const inserted: Row[] = [];

function fakeService() {
  return {
    from(table: string) {
      if (table === "notification_acks") {
        return {
          insert: () => ({ select: () => ({ single: async () => ({ data: { id: "inc-1" }, error: null }) }) }),
          select() {
            const chain = { eq: () => chain, is: () => chain, maybeSingle: async () => ({ data: null, error: null }) };
            return chain;
          },
          update() {
            const chain = { eq: () => chain, is: () => chain, then: (r: (v: unknown) => void) => r({ error: null }) };
            return chain;
          },
        };
      }
      return {
        insert(row: Row) {
          if (table === "notifications") inserted.push(row);
          const result = { data: { id: `n-${inserted.length}` }, error: null };
          return { select: () => ({ single: async () => result }), then: (r: (v: unknown) => void) => r({ error: null }) };
        },
      };
    },
    rpc: async () => ({ data: null, error: null }),
  } as never;
}

beforeEach(() => {
  inserted.length = 0;
});

describe("예전 종류 그대로 저장", () => {
  it.each(Constants.public.Enums.notification_type.map((t) => [t]))("%s → 저장 type 이 같다", async (type) => {
    const result = await createNotification(fakeService(), {
      organizationId: "org-1",
      recipientUserId: "u-1",
      type: type as NotificationType,
      href: "/mobile/notifications",
      sourceType: "test",
      sourceId: "src-1",
      dedupeKey: `test:${type}`,
      payload: {},
    });
    expect(result.failed).toBe(false);
    expect(inserted.map((row) => row.type)).toContain(type);
    for (const row of inserted) expect(row.type).toBe(type);
  });
});
