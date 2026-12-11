// 긴급 신고 → 급한 알림은 첫 저장에서만(N2 검사 3). 같은 id 로 다시 보냄(이미 저장된 내 줄)에서는 다시 넣지 않는다.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  insertResult: { data: null as unknown, error: null as unknown },
  resent: false,
  scheduled: [] as unknown[],
}));

vi.mock("@/lib/rooms", () => ({
  getActiveRoomCatalogServer: async () => [{ propertyName: "건물A", displayRoomLabel: "201" }],
}));
vi.mock("@/lib/request-resend", () => ({ isOwnResentRequest: async () => state.resent }));
vi.mock("@/lib/notifications/maintenance-urgent", () => ({
  scheduleMaintenanceUrgentNotification: (input: unknown) => void state.scheduled.push(input),
}));
vi.mock("@/lib/supabase/server", () => ({
  getSessionSupabaseClient: async () => ({
    from: () => ({ insert: () => ({ select: () => ({ single: async () => state.insertResult }) }) }),
  }),
}));

import { createMaintenanceRecord } from "@/lib/maintenance-create";

const ID = "44444444-4444-4444-8444-444444444444";
const session = { organization: { id: "org-1" }, user: { id: "u-1" } } as never;
const input = {
  id: ID,
  propertyName: "건물A",
  roomLabel: "201",
  isBuildingOnly: false,
  issueTitle: "물 샘",
  description: "",
  category: "plumbing",
  priority: "urgent",
  imageUrls: [],
};

beforeEach(() => {
  state.insertResult = { data: null, error: null };
  state.resent = false;
  state.scheduled = [];
});

describe("긴급 신고 → 급한 알림", () => {
  it("첫 저장이면 알림을 넣는다", async () => {
    state.insertResult = { data: { id: ID }, error: null };
    expect(await createMaintenanceRecord(session, input)).toEqual({ ok: true, id: ID });
    expect(state.scheduled).toHaveLength(1);
  });

  it("같은 id 다시 보냄(내 줄이 이미 있음)이면 성공이지만 알림은 다시 넣지 않는다", async () => {
    state.insertResult = { data: null, error: { code: "23505" } };
    state.resent = true;
    expect(await createMaintenanceRecord(session, input)).toEqual({ ok: true, id: ID });
    expect(state.scheduled).toEqual([]);
  });

  it("보통 우선순위면 알림 없음", async () => {
    state.insertResult = { data: { id: ID }, error: null };
    await createMaintenanceRecord(session, { ...input, priority: "normal" });
    expect(state.scheduled).toEqual([]);
  });
});
