import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { opsUnitRoomKey } from "@/lib/ops-room-key";

/**
 * PMS 0-C-2b-2 ⑨ — 판매 캘린더 쓰기(수기 예약 · 수정 · 옮기기 · 취소 · 차단)는 **부른 직원 회사의 Beds24 연결 범위 안에서** 돈다.
 * 범위 밖이면 env 토큰(기본 회사 계정)으로 남의 숙소를 읽고 쓰게 된다. 바깥(세션 · DB · Beds24)은 전부 가짜.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: vi.fn(async () => ({
    ok: true,
    session: { organization: { id: "org-1" }, user: { id: "user-1", name: "Tester" } },
  })),
}));
vi.mock("@/lib/ops-admin", () => ({ canAccessOpsAdmin: () => true, canViewOpsCalendar: () => true, canWriteOpsCalendar: () => true }));
vi.mock("@/app/api/ops/calendar/reads", () => ({ readRoomNames: vi.fn() }));
vi.mock("@/lib/beds24/live-signal", () => ({ signalBeds24Change: vi.fn(async () => undefined) }));
vi.mock("@/lib/beds24/process-webhook-booking", () => ({
  processBeds24WebhookBooking: vi.fn(async () => ({ ok: true, reservationId: "res-1" })),
}));
vi.mock("@/lib/ops-calendar", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ops-calendar")>();
  return { ...original, readOpsRoomUnavailableNights: vi.fn(async () => ({ booked: [], unsellable: [] })) };
});
vi.mock("@/lib/beds24/sync-locks", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/beds24/sync-locks")>();
  return {
    ...original,
    activateBeds24Cooldown: vi.fn(async () => 60),
    getBeds24Cooldown: vi.fn(async () => ({ active: false, reason: null, remainingSec: 0, until: null })),
  };
});
vi.mock("@/lib/beds24/calendar-client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/beds24/calendar-client")>();
  return {
    ...original,
    fetchBeds24BookingById: vi.fn(async () => ({ error: "not_found", ok: false })),
    fetchBeds24Calendar: vi.fn(),
    postBeds24Booking: vi.fn(),
    postBeds24Calendar: vi.fn(),
    postBeds24BookingUpdate: vi.fn(),
    postBeds24BookingCancel: vi.fn(),
  };
});

const scopeState = vi.hoisted(() => ({ organizations: [] as string[] }));
vi.mock("@/lib/beds24/sync-targets-server", async () => {
  const { withBeds24Credential } = await import("@/lib/beds24/credential-context");
  return {
    inBeds24OrganizationScope: async <T,>(_db: unknown, organizationId: string, fn: () => Promise<T>) => {
      scopeState.organizations.push(organizationId);
      return withBeds24Credential(
        { organizationId, integrationId: `conn-${organizationId}`, baseUrl: "https://beds24.test", resolveToken: async () => ({ ok: true, token: "t" }) },
        fn,
      );
    },
    withBeds24OrganizationCredential: async () => ({ ok: true, value: { active: false, remainingSec: 0 } }),
  };
});

let fake = createFakeSupabase({});
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fake.client }));

const {
  submitManualBooking,
  submitReservationCancel,
  submitReservationEdit,
  submitReservationMove,
  submitRoomBlock,
  submitRoomUnblock,
} = await import("@/actions/ops-calendar");
const calendarClient = await import("@/lib/beds24/calendar-client");
const fetchCalendar = vi.mocked(calendarClient.fetchBeds24Calendar);
const postBooking = vi.mocked(calendarClient.postBeds24Booking);

const PROPERTY = { external_property_id: "176431", name: "Test House" };
const ROOM_KEY = opsUnitRoomKey({ propertyName: PROPERTY.name, roomLabel: "101" })!;

function seed() {
  fake = createFakeSupabase({
    ops_manual_booking_requests: [],
    room_daily_rates: ["2030-01-10", "2030-01-11"].map((night) => ({
      min_stay: 1,
      organization_id: "org-1",
      room_id: "u1",
      stay_date: night,
    })),
    rooms: [{ external_room_id: "5001", id: "u1", organization_id: "org-1", properties: PROPERTY, room_label: "101" }],
  });
}

function liveCalendar(nights: Record<string, { numAvail?: number; override?: string | null }>) {
  return {
    credit: { remaining: 100, resetInSec: null },
    roomsById: new Map([
      [
        "5001",
        {
          calendar: Object.entries(nights).map(([night, value]) => ({ from: night, to: night, ...value })),
          roomId: "5001",
        },
      ],
    ]),
    truncated: false,
  };
}

const request = (requestKey: string) => ({
  comments: "",
  guestEmail: "",
  guestPhone: "",
  input: {
    arrival: "2030-01-10",
    departure: "2030-01-12",
    guestName: "Kim Guest",
    numAdult: 1,
    numChild: 0,
    roomKey: ROOM_KEY,
    totalPrice: 20000,
  },
  requestKey,
  roomIds: ["u1"],
});

const { currentBeds24Credential } = await import("@/lib/beds24/credential-context");

beforeEach(() => {
  seed();
  scopeState.organizations = [];
  fetchCalendar.mockReset();
  postBooking.mockReset();
});

describe("판매 캘린더 쓰기 — 직원 회사의 Beds24 연결 범위", () => {
  it("수기 예약의 가용 확인 · 만들기가 그 회사 연결 범위 안에서 돈다", async () => {
    const seen: Array<string | null> = [];
    fetchCalendar.mockImplementation(async () => {
      seen.push(currentBeds24Credential()?.integrationId ?? null);
      return liveCalendar({}) as never;
    });
    postBooking.mockImplementation(async () => {
      seen.push(currentBeds24Credential()?.integrationId ?? null);
      return { bookingId: "900", ok: true, raw: {} } as never;
    });

    await submitManualBooking(request("key-dddddddd"));

    expect(scopeState.organizations).toEqual(["org-1"]);
    expect(seen).toEqual(["conn-org-1", "conn-org-1"]);
  });

  it("차단 · 수정 · 옮기기 · 취소도 같은 범위로 들어간다(권한 · 입력 검사보다 먼저 자격만 고른다)", async () => {
    await submitRoomUnblock({ cells: [] });
    await submitRoomBlock({ cells: [] });
    await submitReservationCancel({ reservationId: "none" });
    await submitReservationEdit({ reservationId: "none", roomKey: ROOM_KEY, roomIds: [], changes: {} } as never);
    await submitReservationMove({ reservationId: "none", targetRoomKey: ROOM_KEY, targetRoomIds: [] } as never);
    expect(scopeState.organizations).toEqual(["org-1", "org-1", "org-1", "org-1", "org-1"]);
  });
});
