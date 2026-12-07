import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 수정 작은 5 — 과거 가져오기 「실행」은 뒤에서 돌기 전에 그 회사 Beds24 자격을 먼저 본다.
 * 자격이 없으면 `after()` 를 걸지 않고 바로 `failed` — 화면이 「시작됨」 으로 남지 않게.
 */
const state = vi.hoisted(() => ({
  target: { kind: "none", reason: "no_connection" } as { kind: string; reason?: string },
  afterCalls: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: vi.fn(async () => undefined) }));
vi.mock("next/server", () => ({
  after: () => {
    state.afterCalls += 1;
  },
}));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    organization: { id: "org-1" },
    user: { id: "u-1", email: null, displayName: "A" },
    capabilities: ["guest_messages.manage"],
  }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveGuestMessagesSendTarget: async () => state.target,
  withGuestMessagesOrganizationCredential: async () => ({ ok: false, reason: "no_connection" }),
}));
vi.mock("@/lib/guest-messages/backfill", () => ({
  backfillGuestMessageHistory: async () => ({}),
  readGuestMessageBackfillState: async () => null,
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import { startGuestMessageBackfill } from "@/actions/guest-messages-backfill";

describe("손님 메시지 과거 가져오기 — 시작 전 연결 확인(수정 작은 5)", () => {
  beforeEach(() => {
    state.afterCalls = 0;
  });

  it("연결이 없으면 뒤에서 돌리지 않고 failed", async () => {
    state.target = { kind: "none", reason: "no_connection" };
    expect(await startGuestMessageBackfill({ mode: "run" })).toEqual({ ok: false, errorKey: "failed" });
    expect(state.afterCalls).toBe(0);
  });

  it("연결이 있으면 뒤에서 돌린다", async () => {
    state.target = { kind: "integration" };
    expect(await startGuestMessageBackfill({ mode: "run" })).toMatchObject({ ok: true });
    expect(state.afterCalls).toBe(1);
  });
});
