import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * PMS 0-F 3단계 — 청소 · 캘린더 · 메시지 영역: service-role 쿼리에 조직 조건이 실제로 걸리는지.
 * 같은 id · 같은 예약 번호가 다른 조직에 있어도 섞이지 않아야 한다.
 */
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => state.db }));
vi.mock("@/lib/cleaning-assign/live", () => ({ signalCleaningAssignChange: async () => undefined }));

import { readPriceJobStatus } from "@/app/api/ops/calendar/reads";
import { completeSessionCore } from "@/lib/cleaning-session-ops";
import { EMPTY_SEED, ensureConversationForBooking, recordChannelState } from "@/lib/guest-messages/store";
import type { AppSession } from "@/lib/session";

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const sessionOf = (orgId: string) =>
  ({ organization: { id: orgId }, user: { id: "staff-1", role: "staff", platformOperator: false }, capabilities: ["cleaning.work"] }) as unknown as AppSession;

describe("청소 — completeSessionCore", () => {
  it("끝내기 update 는 세션 조직 줄만 고친다(같은 id 가 다른 조직에 있어도)", async () => {
    const row = (orgId: string) => ({
      id: "sess-1",
      organization_id: orgId,
      staff_user_id: "staff-1",
      status: "in_progress",
      cleaning_date: "2026-12-07",
      started_at: new Date(Date.now() - 60_000).toISOString(),
      duration_seconds: 60,
    });
    const tables = { cleaning_sessions: [row(ORG_A), row(ORG_B)] as Array<Record<string, unknown>> };
    const fake = createFakeSupabase(tables);
    state.db = fake.client;
    const out = await completeSessionCore(sessionOf(ORG_A), fake.client as never, "sess-1", "");
    expect(out.ok).toBe(true);
    const update = fake.writes.find((w) => w.table === "cleaning_sessions" && w.op === "update");
    expect(update?.matched?.map((r) => r.organization_id)).toEqual([ORG_A]);
    expect(tables.cleaning_sessions.find((r) => r.organization_id === ORG_B)?.status).toBe("in_progress");
  });
});

describe("캘린더 — readPriceJobStatus", () => {
  it("다른 조직의 가격 작업 id 는 null, 같은 조직은 상태를 돌려준다", async () => {
    const fake = createFakeSupabase({
      beds24_price_jobs: [
        { id: "job-1", organization_id: ORG_B, status: "running", processed_count: 1, total_count: 3, failed_room_ids: [], error: null },
      ],
    });
    state.db = fake.client;
    expect(await readPriceJobStatus(sessionOf(ORG_A), "job-1")).toBeNull();
    expect(await readPriceJobStatus(sessionOf(ORG_B), "job-1")).toMatchObject({ status: "running", processedCount: 1, totalCount: 3 });
  });
});

describe("메시지 — store", () => {
  it("같은 예약 번호의 다른 조직 대화를 쓰지 않고, 새 대화는 세션 조직으로 만든다", async () => {
    const tables = {
      guest_conversations: [
        { id: "conv-b", organization_id: ORG_B, provider: "beds24", provider_booking_id: "BK1", status: "open" },
      ] as Array<Record<string, unknown>>,
    };
    const fake = createFakeSupabase(tables);
    const out = await ensureConversationForBooking(fake.client as never, {
      organizationId: ORG_A,
      provider: "beds24",
      providerBookingId: "BK1",
      seed: EMPTY_SEED,
    });
    expect(out.created).toBe(true);
    expect(out.id).not.toBe("conv-b");
    const mine = tables.guest_conversations.find((row) => row.id === out.id);
    expect(mine?.organization_id).toBe(ORG_A);
  });

  it("연결 상태 기록은 patch 에 다른 조직 id 가 섞여도 인자 조직으로 쓴다", async () => {
    const tables: Record<string, Array<Record<string, unknown>>> = { guest_message_channel_state: [] };
    const fake = createFakeSupabase(tables);
    await recordChannelState(fake.client as never, ORG_A, { organization_id: ORG_B } as never);
    expect(tables.guest_message_channel_state[0]?.organization_id).toBe(ORG_A);
  });
});
