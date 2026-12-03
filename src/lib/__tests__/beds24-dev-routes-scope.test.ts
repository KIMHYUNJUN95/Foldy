import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * PMS 0-C-2b-2 마지막 수정 1a — 개발 전용 Beds24 백필 라우트도 회사 범위(그 회사 연결 · 기본 회사 env)로만 Beds24 를 부른다.
 * 범위를 못 고르면(연결 없음 · 다시 연결 필요) 안쪽 동기화를 부르지 않는다.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
const scope = vi.hoisted(() => ({ calls: [] as string[], ok: false }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  withBeds24OrganizationCredential: async (_db: unknown, organizationId: string, fn: () => Promise<unknown>) => {
    scope.calls.push(organizationId);
    return scope.ok ? { ok: true, value: await fn() } : { ok: false, reason: "no_connection" };
  },
}));
const inner = vi.hoisted(() => ({
  reservations: vi.fn(async () => ({ partial: false, fetchedRows: 0 })),
  roomMaster: vi.fn(async () => ({})),
  reviews: vi.fn(async () => ({})),
  rates: vi.fn(async () => ({})),
}));
vi.mock("@/lib/beds24/reservations-backfill", () => ({ backfillBeds24Reservations: inner.reservations }));
vi.mock("@/lib/beds24/properties-room-master-sync", () => ({ backfillBeds24RoomMaster: inner.roomMaster }));
vi.mock("@/lib/beds24/reviews-sync", () => ({ syncOrganizationReviews: inner.reviews }));
vi.mock("@/lib/beds24/room-rates-sync", () => ({ buildRoomRatesWindow: () => ({ from: "2026-12-01", to: "2027-01-01" }), syncBeds24RoomRates: inner.rates }));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const HOME = "bbbbbbbb-0000-4000-8000-000000000002";
const saved = { ...process.env };

function req(path: string, query: string) {
  return new NextRequest(`http://localhost/api/dev/beds24/${path}?${query}`, {
    method: "POST",
    headers: { "x-beds24-webhook-secret": "dev-secret" },
  });
}

beforeEach(() => {
  Object.assign(process.env, { NODE_ENV: "development", ENABLE_LOCAL_DEV_TOOLS: "true", BEDS24_WEBHOOK_SECRET: "dev-secret", PLATFORM_HOME_ORGANIZATION_ID: HOME });
  scope.calls.length = 0;
  scope.ok = false;
  for (const fn of Object.values(inner)) fn.mockClear();
});
afterEach(() => {
  process.env = { ...saved };
});

describe("개발 백필 라우트 — 회사 범위를 못 고르면 Beds24 동기화를 부르지 않는다", () => {
  it("예약 · 방 마스터 · 리뷰 → 409 no_beds24_scope, 안쪽 안 부름", async () => {
    const reservations = await import("@/app/api/dev/beds24/backfill-reservations/route");
    const roomMaster = await import("@/app/api/dev/beds24/backfill-room-master/route");
    const reviews = await import("@/app/api/dev/beds24/sync-reviews/route");
    for (const res of [
      await reservations.POST(req("backfill-reservations", `organizationId=${ORG}`)),
      await roomMaster.POST(req("backfill-room-master", `organizationId=${ORG}`)),
      await reviews.POST(req("sync-reviews", `organizationId=${ORG}`)),
    ]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: "no_beds24_scope", reason: "no_connection" });
    }
    expect(scope.calls).toEqual([ORG, ORG, ORG]);
    expect(inner.reservations).not.toHaveBeenCalled();
    expect(inner.roomMaster).not.toHaveBeenCalled();
    expect(inner.reviews).not.toHaveBeenCalled();
  });

  it("요금 → 회사마다 건너뜀 표시, 안쪽 안 부름", async () => {
    const rates = await import("@/app/api/dev/beds24/backfill-rates/route");
    const res = await rates.POST(req("backfill-rates", `organizationId=${ORG}`));
    expect(await res.json()).toMatchObject({ ok: true, organizations: [{ organizationId: ORG, skipped: "no_connection" }] });
    expect(inner.rates).not.toHaveBeenCalled();
  });

  it("예약 백필에 회사를 안 주면 기본 회사 범위로, 범위 안이면 그 회사로 돈다", async () => {
    scope.ok = true;
    const reservations = await import("@/app/api/dev/beds24/backfill-reservations/route");
    const res = await reservations.POST(req("backfill-reservations", ""));
    expect(res.status).toBe(200);
    expect(scope.calls).toEqual([HOME]);
    expect(inner.reservations).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: HOME }));
  });
});
