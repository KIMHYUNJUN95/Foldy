import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * 2026-12-07 점검 #6 — 쓰기 전 「이전 값」 읽기가 실패하면 **보내지 않는다.**
 * 예전에는 오류를 로그만 남기고 그대로 보내서, 칸 이력의 이전 값이 비고 그 작업의 「되돌리기」가 0칸이 되었다.
 * 아직 아무것도 안 보낸 시점이라 작업(흡수한 형제 포함)을 대기로 되돌리는 것이 가장 안전하다 — 방 목록 읽기 실패와 같은 처리.
 */
vi.mock("server-only", () => ({}));
const beds24 = vi.hoisted(() => ({ post: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/beds24/calendar-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/calendar-client")>()),
  fetchBeds24Calendar: beds24.fetch,
  postBeds24Calendar: beds24.post,
}));
vi.mock("@/lib/beds24/sync-locks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/sync-locks")>()),
  getBeds24Cooldown: async () => ({ active: false, remainingSec: 0 }),
  acquireBeds24Lock: async () => ({ acquired: true, lockId: "lock-1" }),
  releaseBeds24Lock: async () => undefined,
  touchWorkerLock: async () => undefined,
}));
vi.mock("@/lib/beds24/live-signal", () => ({ signalBeds24Change: async () => undefined }));

import { MAX_BEFORE_READ_ATTEMPTS, runNextPriceJob } from "@/lib/beds24/price-job-worker";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";

function job(id: string, over: Record<string, unknown> = {}) {
  const at = new Date(Date.now() - 1000).toISOString();
  return {
    id,
    organization_id: ORG,
    status: "queued",
    created_at: at,
    updated_at: at,
    started_at: null,
    completed_at: null,
    error: null,
    attempt_count: 0,
    job_type: "price",
    adjust_mode: null,
    percent_value: null,
    requested_by: "user-1",
    requested_by_name: "Tester",
    property_id: "prop-1",
    results: [],
    failed_room_ids: [],
    processed_count: 0,
    total_count: 1,
    room_updates: [{ externalRoomId: "501", roomLabel: null, dates: { "2030-01-10": { p1: 9000 } } }],
    ...over,
  };
}

/** `room_daily_rates` 읽기만 실패하는 가짜 DB. */
function failingRatesClient(fake: ReturnType<typeof createFakeSupabase>) {
  const failing = () => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in", "order", "range", "limit", "gte", "lte", "not", "is"]) {
      chain[name] = () => chain;
    }
    chain.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve(resolve({ data: null, error: { message: "statement timeout" } }));
    return chain;
  };
  return {
    ...fake.client,
    from: (table: string) => (table === "room_daily_rates" ? failing() : fake.client.from(table)),
  };
}

beforeEach(() => {
  beds24.post.mockReset();
  beds24.fetch.mockReset();
});

describe("이전 값 읽기 실패", () => {
  it("Beds24 에 보내지 않고, 작업과 흡수한 형제를 대기(queued)로 되돌린다", async () => {
    const fake = createFakeSupabase({
      beds24_price_jobs: [
        job("primary"),
        job("sibling", {
          created_at: new Date(Date.now() - 500).toISOString(),
          room_updates: [{ externalRoomId: "502", roomLabel: null, dates: { "2030-01-11": { p1: 9500 } } }],
        }),
      ],
      beds24_rate_change_logs: [],
      rooms: [
        { id: "r1", organization_id: ORG, external_provider: "beds24", external_room_id: "501" },
        { id: "r2", organization_id: ORG, external_provider: "beds24", external_room_id: "502" },
      ],
    });
    const client = failingRatesClient(fake);

    await expect(runNextPriceJob(client as never, { organizationId: ORG })).rejects.toThrow(/previous values/);

    expect(beds24.post).not.toHaveBeenCalled();
    const byId = Object.fromEntries(fake.tables.beds24_price_jobs.map((row) => [row.id, row]));
    expect(byId.primary).toMatchObject({ status: "queued", started_at: null });
    expect(byId.sibling).toMatchObject({ status: "queued", started_at: null });
    // 형제가 정말 흡수됐었다(processing) — 그래서 「되돌리기」가 형제까지 덮어야 한다.
    const absorbed = fake.writes.some(
      (write) =>
        write.table === "beds24_price_jobs" &&
        write.op === "update" &&
        (write.payload as { status?: string }).status === "processing" &&
        (write.matched ?? []).some((row) => row.id === "sibling"),
    );
    expect(absorbed).toBe(true);
  });

  it(`${MAX_BEFORE_READ_ATTEMPTS}번째 시도에서도 실패하면 작업과 형제를 failed(before_read_failed)로 끝내고 보내지 않는다`, async () => {
    const fake = createFakeSupabase({
      beds24_price_jobs: [
        job("primary", { attempt_count: MAX_BEFORE_READ_ATTEMPTS - 1 }),
        job("sibling", {
          created_at: new Date(Date.now() - 500).toISOString(),
          room_updates: [{ externalRoomId: "502", roomLabel: null, dates: { "2030-01-11": { p1: 9500 } } }],
        }),
      ],
      rooms: [
        { id: "r1", organization_id: ORG, external_provider: "beds24", external_room_id: "501" },
        { id: "r2", organization_id: ORG, external_provider: "beds24", external_room_id: "502" },
      ],
    });
    const outcome = await runNextPriceJob(failingRatesClient(fake) as never, { organizationId: ORG });

    expect(outcome).toMatchObject({ ran: true, jobId: "primary", status: "failed", succeeded: 0 });
    expect(beds24.post).not.toHaveBeenCalled();
    for (const row of fake.tables.beds24_price_jobs) {
      expect(row).toMatchObject({ status: "failed", error: "before_read_failed" });
      expect(row.completed_at).toBeTruthy();
    }
  });
});
