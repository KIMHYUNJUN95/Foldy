import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * PMS 0-C-2b-2 세 번째 수정(높음) — 7일 넘은 가격 · 최소숙박 작업은 **보내는 순간**에 걸린다.
 * 「다시 연결 필요」로 10일 기다린 뒤 다시 연결하면 그 회사는 곧바로 ready 다 — 계획 단계(waiting 때만 끝냄)를 거치지 않는
 * 첫 tick · 「지금 보내기」도 묵은 값을 Beds24 로 보내면 안 된다. 7일 안 작업은 그대로 보낸다.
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
}));
vi.mock("@/lib/beds24/live-signal", () => ({ signalBeds24Change: async () => undefined }));

import { runNextPriceJob } from "@/lib/beds24/price-job-worker";
import { expireStalePriceJobs, PRICE_JOB_STALE_WAIT_MS } from "@/lib/beds24/price-job-stale";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
const DAY = 24 * 60 * 60 * 1000;

function job(id: string, ageMs: number, over: Record<string, unknown> = {}) {
  const at = new Date(Date.now() - ageMs).toISOString();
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
    job_type: "rates",
    adjust_mode: null,
    percent_value: null,
    requested_by: null,
    requested_by_name: null,
    property_id: null,
    results: [],
    failed_room_ids: [],
    processed_count: 0,
    total_count: 1,
    room_updates: [{ externalRoomId: "501", roomLabel: null, dates: { "2026-12-10": { p1: 9000 } } }],
    ...over,
  };
}

beforeEach(() => {
  beds24.post.mockReset();
  beds24.fetch.mockReset();
});

describe("보내는 순간의 나이 검사(claim)", () => {
  it("10일 된 대기 작업 — 다시 연결 뒤 첫 실행(tick · 지금 보내기 모두 runNextPriceJob)은 아무것도 보내지 않고 stale 로 끝낸다", async () => {
    const fake = createFakeSupabase({ beds24_price_jobs: [job("old", 10 * DAY)], rooms: [] });
    for (const options of [{}, { organizationId: ORG }]) {
      const outcome = await runNextPriceJob(fake.client as never, options);
      expect(outcome).toEqual({ ran: false, reason: "empty" });
    }
    expect(beds24.post).not.toHaveBeenCalled();
    expect(fake.tables.beds24_price_jobs[0]).toMatchObject({ status: "failed", error: "stale:max_age" });
  });

  it("7일 안 작업은 그대로 집는다(묵은 것만 끝냄)", async () => {
    const fake = createFakeSupabase({ beds24_price_jobs: [job("old", 8 * DAY), job("fresh", 2 * DAY)], rooms: [] });
    await runNextPriceJob(fake.client as never, { organizationId: ORG }).catch(() => undefined);
    const byId = Object.fromEntries(fake.tables.beds24_price_jobs.map((row) => [row.id, row]));
    expect(byId.old).toMatchObject({ status: "failed", error: "stale:max_age" });
    expect(byId.fresh.error ?? "").not.toMatch(/^stale/);
    expect(byId.fresh.attempt_count).toBe(1);
  });
});

describe("expireStalePriceJobs — 다시 연결 성공 때 그 회사 것만", () => {
  it("그 회사의 7일 넘은 대기 작업만 끝낸다 · 다른 회사 · 7일 안 · 끝난 작업은 그대로", async () => {
    const fake = createFakeSupabase({
      beds24_price_jobs: [
        job("old", PRICE_JOB_STALE_WAIT_MS + DAY),
        job("fresh", DAY),
        job("other", 10 * DAY, { organization_id: OTHER }),
        job("done", 10 * DAY, { status: "completed" }),
      ],
    });
    expect(await expireStalePriceJobs(fake.client as never, { organizationId: ORG, reason: "reconnected" })).toBe(1);
    const byId = Object.fromEntries(fake.tables.beds24_price_jobs.map((row) => [row.id, row]));
    expect(byId.old).toMatchObject({ status: "failed", error: "stale:reconnected" });
    expect([byId.fresh.status, byId.other.status, byId.done.status]).toEqual(["queued", "queued", "completed"]);
  });
});
