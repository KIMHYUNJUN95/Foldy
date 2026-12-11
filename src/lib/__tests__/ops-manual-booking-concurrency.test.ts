import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { opsUnitRoomKey } from "@/lib/ops-room-key";

/**
 * #10 — 수기 예약의 **이중 생성** 방어(2026-10-19): 방 잠금 · 만들기 직전 Beds24 가용 재확인 · 시간 초과를 「모름」으로.
 *
 * 서버 액션을 그대로 돌리되 바깥(세션 · DB · Beds24)은 전부 가짜다 — Beds24 를 실제로 부르지 않는다.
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

let fake = createFakeSupabase({});
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fake.client }));
// 회사 범위 고르기는 이 시험의 대상이 아니다 — 기본 회사 env 처럼 그대로 안쪽을 부른다(범위 없음 = 부르지 않음은 beds24-scope-env-isolation 시험).
vi.mock("@/lib/beds24/sync-targets-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/sync-targets-server")>()),
  inBeds24OrganizationScope: async <T,>(_db: unknown, _org: string, fn: () => Promise<T>) => fn(),
}));

const {
  revertBlockChange,
  submitManualBooking,
  submitReservationCancel,
  submitReservationEdit,
  submitReservationMove,
  submitRoomBlock,
  submitRoomUnblock,
} = await import("@/actions/ops-calendar");
const calendarClient = await import("@/lib/beds24/calendar-client");
const postCalendar = vi.mocked(calendarClient.postBeds24Calendar);
const fetchBooking = vi.mocked(calendarClient.fetchBeds24BookingById);
const fetchCalendar = vi.mocked(calendarClient.fetchBeds24Calendar);
const postBooking = vi.mocked(calendarClient.postBeds24Booking);
const postBookingUpdate = vi.mocked(calendarClient.postBeds24BookingUpdate);
const postBookingCancel = vi.mocked(calendarClient.postBeds24BookingCancel);
const revalidate = vi.mocked((await import("next/cache")).revalidatePath);
const cooldownOn = vi.mocked((await import("@/lib/beds24/sync-locks")).activateBeds24Cooldown);
const processBooking = vi.mocked((await import("@/lib/beds24/process-webhook-booking")).processBeds24WebhookBooking);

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

beforeEach(() => {
  seed();
  fetchCalendar.mockReset();
  postBooking.mockReset();
  postBookingUpdate.mockReset();
  postCalendar.mockReset();
  postBookingCancel.mockReset();
});

describe("submitManualBooking — 같은 방 동시 생성", () => {
  it("같은 방 잠금을 남이 들고 있으면 Beds24 를 부르지 않고 「방 사용 중」으로 돌린다", async () => {
    fake.client.rpc = async (name: string) => ({ data: name === "beds24_try_lock" ? false : true, error: null });

    const result = await submitManualBooking(request("key-aaaaaaaa"));

    expect(result).toEqual({ error: "room_busy", ok: false });
    expect(fetchCalendar).not.toHaveBeenCalled();
    expect(postBooking).not.toHaveBeenCalled();
  });

  it("잠금 이름은 방 단위다 — 기간이 달라도 같은 방이면 같은 잠금을 다툰다", async () => {
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBooking.mockResolvedValue({ bookingId: "900", ok: true, raw: {} } as never);

    await submitManualBooking(request("key-aaaaaaaa"));

    const lockCalls = fake.rpcCalls.filter((call) => call.name === "beds24_try_lock");
    const releaseCalls = fake.rpcCalls.filter((call) => call.name === "beds24_release_lock");
    expect(lockCalls).toHaveLength(1);
    expect((lockCalls[0].args as { p_name: string }).p_name).toBe(`manual_booking:org-1:${ROOM_KEY}`);
    // 끝나면 놓는다.
    expect(releaseCalls).toHaveLength(1);
  });

  it("우리 표엔 비어 있어도 Beds24 재고가 0 인 밤이 있으면 만들지 않는다", async () => {
    fetchCalendar.mockResolvedValue(liveCalendar({ "2030-01-11": { numAvail: 0 } }) as never);

    const result = await submitManualBooking(request("key-bbbbbbbb"));

    expect(result).toEqual({ conflictDates: ["2030-01-11"], error: "occupied", ok: false });
    expect(postBooking).not.toHaveBeenCalled();
    // 확인에서 막혔으면 요청 키도 잡지 않는다 — 다시 시도할 수 있다.
    expect(fake.tables.ops_manual_booking_requests).toHaveLength(0);
  });

  it("가용 재확인을 못 하면(시간 초과) 만들지 않는다", async () => {
    fetchCalendar.mockRejectedValue(new DOMException("timed out", "TimeoutError"));

    const result = await submitManualBooking(request("key-cccccccc"));

    expect(result).toMatchObject({ error: "beds24_failed", ok: false });
    expect(postBooking).not.toHaveBeenCalled();
  });

  it("생성 호출이 시간 초과면 「모름」으로 돌리고 요청 키를 붙잡아 둔다 — 같은 키로 다시 눌러도 또 만들지 않는다", async () => {
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBooking.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));

    const first = await submitManualBooking(request("key-dddddddd"));
    expect(first).toEqual({ error: "unconfirmed", ok: false });
    expect(fake.tables.ops_manual_booking_requests).toHaveLength(1);
    // 생성 호출에 시간 제한이 걸려 있다.
    expect(postBooking.mock.calls[0][1]).toMatchObject({ timeoutMs: expect.any(Number) });

    const again = await submitManualBooking(request("key-dddddddd"));
    expect(again).toEqual({ error: "duplicate_request", ok: false });
    expect(postBooking).toHaveBeenCalledTimes(1);
  });

  it("Beds24 가 4xx 로 거절하면 안 만들어진 것이 확실하므로 요청 키를 놓는다", async () => {
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBooking.mockRejectedValueOnce(new calendarClient.Beds24HttpError(400, null, false));

    const result = await submitManualBooking(request("key-eeeeeeee"));

    expect(result).toMatchObject({ error: "beds24_failed", ok: false });
    expect(fake.tables.ops_manual_booking_requests).toHaveLength(0);
  });

  it("이미 만든 요청 키로 다시 누르면 겹침 확인 전에 그 예약을 돌려준다", async () => {
    fake.tables.ops_manual_booking_requests.push({
      booking_id: "777",
      organization_id: "org-1",
      request_key: "key-ffffffff",
      reservation_id: "res-9",
    });

    const result = await submitManualBooking(request("key-ffffffff"));

    expect(result).toEqual({ bookingId: "777", ok: true, reservationId: "res-9" });
    expect(fetchCalendar).not.toHaveBeenCalled();
  });

  it("요금(유닛별 판매) 읽기가 실패하면 「파는 유닛 없음」이 아니라 읽기 실패로 돌리고 Beds24 를 부르지 않는다 (2026-11-25)", async () => {
    const originalFrom = fake.client.from.bind(fake.client);
    const failing = () => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "gte", "lt", "order", "range"]) chain[method] = () => chain;
      chain.then = (onFulfilled: (value: unknown) => unknown) =>
        Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } }).then(onFulfilled);
      return chain;
    };
    (fake.client as { from: (table: string) => unknown }).from = (table: string) =>
      table === "room_daily_rates" ? failing() : originalFrom(table);

    const result = await submitManualBooking(request("key-gggggggg"));

    expect(result).toEqual({ detail: "timeout", error: "beds24_failed", ok: false });
    expect(fetchCalendar).not.toHaveBeenCalled();
    expect(postBooking).not.toHaveBeenCalled();
  });
});

/**
 * 예약 수정도 새로 묵는 밤이 있으면 수기 예약 · 옮기기와 **같은 방 잠금** 안에서 확인 → 보내기, 보내기 직전 Beds24 가용 재확인
 * (2026-10-26). 인원 · 이름만 바꾸면 가용이 안 바뀌므로 잠그지 않는다.
 */
describe("submitReservationEdit — 방 잠금 · Beds24 재확인", () => {
  const seedReservation = () => {
    fake.tables.reservations = [
      {
        check_in_date: "2030-01-10",
        check_out_date: "2030-01-11",
        guest_name: "Kim Guest",
        id: "res-1",
        organization_id: "org-1",
        raw_payload: { bookId: 900, numAdult: 1, numChild: 0, price: 10000, roomId: 5001 },
        source: "beds24",
        status: "confirmed",
      },
    ];
  };
  const extend = { changes: { departure: "2030-01-12" }, reservationId: "res-1", roomIds: ["u1"], roomKey: ROOM_KEY };

  it("같은 방 잠금을 남이 들고 있으면 Beds24 를 부르지 않고 「방 사용 중」", async () => {
    seedReservation();
    fake.client.rpc = async (name: string) => ({ data: name === "beds24_try_lock" ? false : true, error: null });

    const result = await submitReservationEdit(extend);

    expect(result).toEqual({ error: "room_busy", ok: false });
    expect(fetchCalendar).not.toHaveBeenCalled();
    expect(postBookingUpdate).not.toHaveBeenCalled();
  });

  it("새 밤이 Beds24 에서 찼으면 보내지 않는다 · 잠금은 놓는다", async () => {
    seedReservation();
    fetchCalendar.mockResolvedValue(liveCalendar({ "2030-01-11": { numAvail: 0 } }) as never);

    const result = await submitReservationEdit(extend);

    expect(result).toEqual({ conflictDates: ["2030-01-11"], error: "occupied", ok: false });
    expect(postBookingUpdate).not.toHaveBeenCalled();
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_release_lock")).toHaveLength(1);
  });

  it("비어 있으면 같은 방 잠금(manual_booking:조직:행 키) 안에서 보낸다", async () => {
    seedReservation();
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBookingUpdate.mockResolvedValue({ ok: true } as never);

    const result = await submitReservationEdit(extend);

    // 다시 읽기가 안 됐다(가짜는 not_found) — Beds24 엔 반영됐지만 우리 표는 못 맞췄다 → 「반영 지연」(2026-10-26).
    expect(result).toEqual({ ok: true, stale: true });
    const lockCalls = fake.rpcCalls.filter((call) => call.name === "beds24_try_lock");
    expect(lockCalls).toHaveLength(1);
    expect((lockCalls[0].args as { p_name: string }).p_name).toBe(`manual_booking:org-1:${ROOM_KEY}`);
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_release_lock")).toHaveLength(1);
    // 재확인은 그 유닛 · 새 밤만.
    expect(fetchCalendar.mock.calls[0][0]).toMatchObject({ endDate: "2030-01-11", externalRoomIds: ["5001"], startDate: "2030-01-11" });
  });

  it("인원만 바꾸면 잠그지도 재확인하지도 않는다", async () => {
    seedReservation();
    postBookingUpdate.mockResolvedValue({ ok: true } as never);

    const result = await submitReservationEdit({ ...extend, changes: { numAdult: 2 } });

    expect(result).toEqual({ ok: true, stale: true });
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_try_lock")).toHaveLength(0);
    expect(fetchCalendar).not.toHaveBeenCalled();
  });
});

describe("문의 · 요청은 서버에서 쓰기를 거절한다(2026-11-26)", () => {
  // 우리 표는 「확정」이지만 원본(raw_payload.status)이 Beds24 문의(5) · 요청(3)인 줄 — 화면은 버튼을 숨기지만
  // 서버가 따로 막아야 한다. 막지 않으면 문의를 「수정」해 Beds24 에 확정 예약처럼 써 버린다.
  const seedPending = (rawStatus: string | number) => {
    fake.tables.reservations = [
      {
        check_in_date: "2030-01-10",
        check_out_date: "2030-01-11",
        guest_name: "Inquiry Guest",
        id: "res-p",
        organization_id: "org-1",
        raw_payload: { bookId: 901, numAdult: 1, numChild: 0, price: 10000, roomId: 5001, status: rawStatus },
        source: "beds24",
        status: "confirmed",
      },
    ];
  };

  it.each([["inquiry"], [5], ["request"], [3]])("원본 상태 %s — 수정 · 옮기기 · 취소 모두 `pending`, Beds24 를 부르지 않는다", async (rawStatus) => {
    seedPending(rawStatus);
    const edit = await submitReservationEdit({ changes: { numAdult: 2 }, reservationId: "res-p", roomIds: ["u1"], roomKey: ROOM_KEY });
    const move = await submitReservationMove({ reservationId: "res-p", targetRoomIds: ["u1"], targetRoomKey: ROOM_KEY });
    const cancel = await submitReservationCancel({ reservationId: "res-p" });
    expect(edit).toEqual({ error: "pending", ok: false });
    expect(move).toEqual({ error: "pending", ok: false });
    expect(cancel).toEqual({ error: "pending", ok: false });
    expect(postBookingUpdate).not.toHaveBeenCalled();
    expect(postBooking).not.toHaveBeenCalled();
    expect(postBookingCancel).not.toHaveBeenCalled();
  });
});

describe("submitReservationEdit — 우리 표 다시 맞추기(반영 지연)", () => {
  it("다시 읽어 우리 표를 맞췄으면 `stale` 없이 성공", async () => {
    fake.tables.reservations = [
      {
        check_in_date: "2030-01-10",
        check_out_date: "2030-01-11",
        guest_name: "Kim Guest",
        id: "res-1",
        organization_id: "org-1",
        raw_payload: { bookId: 900, numAdult: 1, numChild: 0, price: 10000, roomId: 5001 },
        source: "beds24",
        status: "confirmed",
      },
    ];
    postBookingUpdate.mockResolvedValue({ ok: true } as never);
    fetchBooking.mockResolvedValueOnce({ booking: { id: 900, numAdult: 2 }, ok: true } as never);

    const result = await submitReservationEdit({
      changes: { numAdult: 2 },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result).toEqual({ ok: true });
  });
});

/**
 * 판매 캘린더 점검 8번(2026-12-07) — 수정 보내기가 **던지면**(시간 초과 · 연결 끊김) Beds24 가 이미 바꿨을 수 있다.
 * 옮기기와 같이 다시 읽어 판정한다: 일치 = 성공 · 불일치 = 진짜 실패 · 못 읽음 = 「결과 모름」. 429 는 그대로 cooldown.
 */
describe("submitReservationEdit — 보내기가 던졌을 때 다시 읽어 판정", () => {
  const seedReservation = () => {
    fake.tables.reservations = [
      {
        check_in_date: "2030-01-10",
        check_out_date: "2030-01-11",
        guest_name: "Kim Guest",
        id: "res-1",
        organization_id: "org-1",
        raw_payload: { bookId: 900, numAdult: 1, numChild: 0, price: 10000, roomId: 5001 },
        source: "beds24",
        status: "confirmed",
      },
    ];
  };
  const edit = () =>
    submitReservationEdit({ changes: { numAdult: 2 }, reservationId: "res-1", roomIds: ["u1"], roomKey: ROOM_KEY });

  beforeEach(() => {
    fetchBooking.mockReset();
    fetchBooking.mockResolvedValue({ error: "not_found", ok: false } as never);
    processBooking.mockClear();
  });

  it("다시 읽어 보낸 값이 다 반영됐으면 성공 · 그 읽은 값으로 우리 표를 맞춘다", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({ booking: { id: 900, numAdult: 2 }, ok: true } as never);

    const result = await edit();

    expect(result).toEqual({ ok: true });
    expect(processBooking).toHaveBeenCalledTimes(1);
    expect(processBooking.mock.calls[0][0]).toMatchObject({ payload: { id: 900, numAdult: 2 } });
    expect(fetchBooking).toHaveBeenCalledTimes(1);
    expect(fetchBooking.mock.calls[0][1]).toEqual({ timeoutMs: 10_000 });
  });

  it("다시 읽으니 안 바뀌었으면 진짜 실패(beds24_failed) — 우리 표는 다시 읽은(원래) 값으로 맞춘다", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({ booking: { id: 900, numAdult: 1 }, ok: true } as never);

    const result = await edit();

    expect(result).toMatchObject({ error: "beds24_failed", ok: false });
    expect(processBooking).toHaveBeenCalledTimes(1);
  });

  it("다시 읽기도 실패하면 「결과 모름」(unconfirmed)", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("socket hang up"));
    fetchBooking.mockRejectedValueOnce(new Error("timeout"));

    const result = await edit();

    expect(result).toEqual({ error: "unconfirmed", ok: false });
    expect(processBooking).not.toHaveBeenCalled();
  });

  it("다시 읽기가 응답은 했지만 예약을 못 주면(not_found 등) 역시 「결과 모름」", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));

    expect(await edit()).toEqual({ error: "unconfirmed", ok: false });
  });

  it("이름 · 메모만 고친 수정 — 다시 읽으니 옛 값이면 「반영됨」이 아니다(날짜 · 인원 · 금액 대조만으로는 확인 불가)", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({
      booking: { arrival: "2030-01-10", departure: "2030-01-11", firstName: "Kim", id: 900, lastName: "Guest", notes: "" },
      ok: true,
    } as never);

    const result = await submitReservationEdit({
      changes: { guestName: "Lee Guest", notes: "late check-in" },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result.ok).toBe(false);
  });

  it("이름 · 메모가 다시 읽은 값과 같으면(공백만 다름) 반영된 것으로 본다", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({
      booking: { firstName: "Lee", id: 900, lastName: "Guest", notes: " late  check-in " },
      ok: true,
    } as never);

    const result = await submitReservationEdit({
      changes: { guestName: "Lee Guest", notes: "late check-in" },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result).toEqual({ ok: true });
  });

  it("부분 반영(날짜만 들어가고 금액은 그대로) — not_applied(detail=price) · 다시 읽은 값으로 우리 표를 맞춘다", async () => {
    seedReservation();
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({
      booking: { arrival: "2030-01-10", departure: "2030-01-12", id: 900, price: 10000 },
      ok: true,
    } as never);

    const result = await submitReservationEdit({
      changes: { departure: "2030-01-12", totalPrice: 20000 },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result).toEqual({ detail: "price", error: "not_applied", ok: false });
    expect(processBooking).toHaveBeenCalledTimes(1);
    expect(revalidate).toHaveBeenCalled();
  });

  it("보낸 칸이 하나도 안 바뀌었으면(원래 값 그대로) beds24_failed · 우리 표는 다시 읽은 값으로 맞춘다", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({ booking: { id: 900, numAdult: 1, price: 10000 }, ok: true } as never);

    const result = await submitReservationEdit({
      changes: { numAdult: 2, totalPrice: 20000 },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result).toMatchObject({ error: "beds24_failed", ok: false });
    expect(processBooking).toHaveBeenCalledTimes(1);
  });

  it("날짜 + 메모를 고쳤는데 아무것도 안 들어갔으면 beds24_failed", async () => {
    seedReservation();
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({ booking: { arrival: "2030-01-10", departure: "2030-01-11", id: 900, notes: "" }, ok: true } as never);

    const result = await submitReservationEdit({
      changes: { departure: "2030-01-12", notes: "late check-in" },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result).toMatchObject({ error: "beds24_failed", ok: false });
  });

  it("새 밤이 생기는 잠금 경로에서 던져도 다시 읽어 반영됐으면 성공 · 잠금은 놓는다", async () => {
    seedReservation();
    fetchCalendar.mockResolvedValue(liveCalendar({}) as never);
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({ booking: { arrival: "2030-01-10", departure: "2030-01-12", id: 900 }, ok: true } as never);

    const result = await submitReservationEdit({
      changes: { departure: "2030-01-12" },
      reservationId: "res-1",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });

    expect(result).toEqual({ ok: true });
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_try_lock")).toHaveLength(1);
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_release_lock")).toHaveLength(1);
  });

  it("「결과 모름」 전에도 캘린더를 다시 그리게 한다", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    revalidate.mockClear();

    expect(await edit()).toEqual({ error: "unconfirmed", ok: false });
    expect(revalidate).toHaveBeenCalled();
  });

  it("다시 읽기가 429 면 쿨다운을 켜고 「결과 모름」", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockRejectedValueOnce(new calendarClient.Beds24HttpError(429, 30, true));
    cooldownOn.mockClear();

    expect(await edit()).toEqual({ error: "unconfirmed", ok: false });
    expect(cooldownOn).toHaveBeenCalledTimes(1);
  });

  it("속도 제한(429)은 다시 읽지 않고 cooldown", async () => {
    seedReservation();
    postBookingUpdate.mockRejectedValueOnce(new calendarClient.Beds24HttpError(429, 30, true));

    const result = await edit();

    expect(result).toEqual({ error: "cooldown", ok: false });
    expect(fetchBooking).not.toHaveBeenCalled();
  });
});

describe("submitReservationMove — 보내기가 던졌을 때(회귀 · 2026-12-07)", () => {
  const seedMove = () => {
    fake.tables.reservations = [
      {
        check_in_date: "2030-01-10",
        check_out_date: "2030-01-12",
        guest_name: "Kim Guest",
        id: "res-1",
        organization_id: "org-1",
        raw_payload: { bookId: 900, propertyId: "176431", roomId: 5001 },
        source: "beds24",
        status: "confirmed",
      },
    ];
    fake.tables.rooms = [
      { external_room_id: "5001", id: "u1", organization_id: "org-1", properties: PROPERTY, room_label: "101" },
      { external_room_id: "5002", id: "u2", organization_id: "org-1", properties: PROPERTY, room_label: "102" },
    ];
    fake.tables.room_daily_rates = ["2030-01-10", "2030-01-11"].map((night) => ({
      min_stay: 1,
      organization_id: "org-1",
      room_id: "u2",
      stay_date: night,
    }));
    fake.tables.beds24_property_rates_state = [];
  };
  const target = opsUnitRoomKey({ propertyName: PROPERTY.name, roomLabel: "102" })!;
  const move = () => submitReservationMove({ reservationId: "res-1", targetRoomIds: ["u2"], targetRoomKey: target });

  beforeEach(() => {
    fetchBooking.mockReset();
    fetchBooking.mockResolvedValue({ error: "not_found", ok: false } as never);
    fetchCalendar.mockResolvedValue({ credit: { remaining: 100, resetInSec: null }, roomsById: new Map(), truncated: false } as never);
    cooldownOn.mockClear();
  });

  it("다시 읽어 옮겨졌으면 성공", async () => {
    seedMove();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValue({ booking: { arrival: "2030-01-10", departure: "2030-01-12", id: 900, roomId: 5002 }, ok: true } as never);

    expect(await move()).toEqual({ ok: true });
  });

  it("다시 읽으니 안 옮겨졌으면 beds24_failed", async () => {
    seedMove();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockResolvedValueOnce({ booking: { id: 900, roomId: 5001 }, ok: true } as never);

    expect(await move()).toMatchObject({ error: "beds24_failed", ok: false });
  });

  it("다시 읽기가 429 면 쿨다운만 더 켜고 결과는 그대로 beds24_failed", async () => {
    seedMove();
    postBookingUpdate.mockRejectedValueOnce(new Error("timeout"));
    fetchBooking.mockRejectedValueOnce(new calendarClient.Beds24HttpError(429, 30, true));

    expect(await move()).toMatchObject({ error: "beds24_failed", ok: false });
    expect(cooldownOn).toHaveBeenCalledTimes(1);
  });
});

/**
 * 차단 걸기 · 풀기(2026-10-26) — 수기 예약과 같은 방 잠금, 변경 이력은 **정말 바뀐 밤만**, 되돌리기는 그 밤만.
 */
describe("submitRoomBlock — 방 잠금 · 바뀐 밤만 이력", () => {
  const cells = ["2030-01-10", "2030-01-11"].map((date) => ({ date, roomIds: ["u1"], roomKey: ROOM_KEY, roomLabel: "101" }));

  it("구간이 상한(60)을 넘으면 Beds24 · 잠금 없이 too_many_ranges, 60구간까지는 그 오류가 아니다", async () => {
    // 하루 건너 하나씩 고르면 칸마다 따로 구간이 된다.
    const spread = (count: number) =>
      Array.from({ length: count }, (_, index) => {
        const day = new Date(Date.UTC(2030, 0, 10 + index * 2, 12));
        return { date: day.toISOString().slice(0, 10), roomIds: ["u1"], roomKey: ROOM_KEY, roomLabel: "101" };
      });

    const over = await submitRoomBlock({ cells: spread(61) });
    expect(over).toEqual({ detail: "61", error: "too_many_ranges", ok: false });
    expect(fetchCalendar).not.toHaveBeenCalled();
    expect(postCalendar).not.toHaveBeenCalled();
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_try_lock")).toHaveLength(0);

    // 60구간은 상한을 통과해 다음 단계(방 잠금)까지 간다 — 잠금을 남이 들고 있게 해 거기서 멈춘다.
    let lockTries = 0;
    fake.client.rpc = async (name: string) => {
      if (name === "beds24_try_lock") lockTries += 1;
      return { data: name === "beds24_try_lock" ? false : true, error: null };
    };
    const edge = await submitRoomBlock({ cells: spread(60) });
    expect(edge).toEqual({ error: "room_busy", ok: false });
    expect(lockTries).toBeGreaterThan(0);
  });

  it("해제도 61구간이면 Beds24 · 잠금 없이 too_many_ranges", async () => {
    const spread = Array.from({ length: 61 }, (_, index) => {
      const day = new Date(Date.UTC(2030, 0, 10 + index * 2, 12));
      return { date: day.toISOString().slice(0, 10), roomIds: ["u1"], roomKey: ROOM_KEY, roomLabel: "101" };
    });
    const result = await submitRoomUnblock({ cells: spread });
    expect(result).toEqual({ detail: "61", error: "too_many_ranges", ok: false });
    expect(fetchCalendar).not.toHaveBeenCalled();
    expect(postCalendar).not.toHaveBeenCalled();
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_try_lock")).toHaveLength(0);
  });

  it("같은 방 잠금을 남이 들고 있으면 Beds24 를 부르지 않고 「방 사용 중」", async () => {
    fake.client.rpc = async (name: string) => ({ data: name === "beds24_try_lock" ? false : true, error: null });

    const result = await submitRoomBlock({ cells });

    expect(result).toEqual({ error: "room_busy", ok: false });
    expect(fetchCalendar).not.toHaveBeenCalled();
    expect(postCalendar).not.toHaveBeenCalled();
  });

  it("이미 막혀 있던 밤은 이력에 남기지 않고, 되돌리기는 원래 열려 있던 밤만 푼다", async () => {
    fake.tables.price_change_logs = [];
    fetchCalendar
      // 걸기 ① 막기 전 — 10일 열림, 11일은 원래 막혀 있음.
      .mockResolvedValueOnce(
        liveCalendar({ "2030-01-10": { numAvail: 1, override: null }, "2030-01-11": { numAvail: 0, override: "blackout" } }) as never,
      )
      // 걸기 ③ 되읽기.
      .mockResolvedValueOnce(
        liveCalendar({ "2030-01-10": { override: "blackout" }, "2030-01-11": { override: "blackout" } }) as never,
      )
      // 되돌리기(풀기) — 풀기 전 · 되읽기.
      .mockResolvedValueOnce(liveCalendar({ "2030-01-10": { override: "blackout" } }) as never)
      .mockResolvedValueOnce(liveCalendar({ "2030-01-10": { override: null } }) as never);
    postCalendar.mockResolvedValue({
      credit: { remaining: 100, resetInSec: null },
      items: [{ accepted: true, error: null, errorCode: null, externalRoomId: "5001" }],
    } as never);

    const blocked = await submitRoomBlock({ cells });
    expect(blocked.ok).toBe(true);
    if (!blocked.ok) return;
    const logs = fake.tables.price_change_logs as Array<{ stay_date: string; old_value: number; new_value: number }>;
    expect(logs.map((log) => [log.stay_date, log.old_value, log.new_value])).toEqual([["2030-01-10", 0, 1]]);
    // 잠금은 걸기 동안 잡고(수기 예약과 같은 이름) 끝나면 놓는다.
    const lockCalls = fake.rpcCalls.filter((call) => call.name === "beds24_try_lock");
    expect((lockCalls[0].args as { p_name: string }).p_name).toBe(`manual_booking:org-1:${ROOM_KEY}`);
    expect(fake.rpcCalls.filter((call) => call.name === "beds24_release_lock")).toHaveLength(1);

    const reverted = await revertBlockChange({ at: blocked.at });

    expect(reverted).toEqual({ cells: 1, ok: true, skippedChanged: 0 });
    const unblockPayload = postCalendar.mock.calls[1][0] as Array<{ calendar: Array<{ from: string; to: string }> }>;
    expect(unblockPayload[0].calendar.map((segment) => [segment.from, segment.to])).toEqual([["2030-01-10", "2030-01-10"]]);
  });
});

describe("2026-12-07 점검 — 취소 · 입력 검증(서버)", () => {
  const seedReservation = (status: string) => {
    fake.tables.reservations = [
      {
        check_in_date: "2030-01-10",
        check_out_date: "2030-01-11",
        guest_name: "Kim Guest",
        id: "res-x",
        organization_id: "org-1",
        raw_payload: { bookId: 902, numAdult: 1, numChild: 0, price: 10000, roomId: 5001, status: 1 },
        source: "beds24",
        status,
      },
    ];
  };

  it("노쇼 예약은 취소하지 않는다 — already_cancelled, Beds24 를 부르지 않는다", async () => {
    seedReservation("no_show");
    const result = await submitReservationCancel({ reservationId: "res-x" });
    expect(result).toEqual({ error: "already_cancelled", ok: false });
    expect(postBookingCancel).not.toHaveBeenCalled();
  });

  it("취소 사유가 너무 길거나 문자열이 아니면 bad_reason, Beds24 를 부르지 않는다", async () => {
    seedReservation("confirmed");
    expect(await submitReservationCancel({ reason: "r".repeat(501), reservationId: "res-x" })).toEqual({
      error: "bad_reason",
      ok: false,
    });
    expect(await submitReservationCancel({ reason: 42 as unknown as string, reservationId: "res-x" })).toEqual({
      error: "bad_reason",
      ok: false,
    });
    expect(postBookingCancel).not.toHaveBeenCalled();
  });

  it("수기 예약 — 있을 수 없는 날짜 · 긴 이메일 · 문자열 아닌 메모는 Beds24 를 부르지 않고 거절", async () => {
    const bad = await submitManualBooking({
      ...request("key-hhhhhhhh"),
      input: { ...request("key-hhhhhhhh").input, arrival: "2030-02-30", departure: "2030-03-02" },
    });
    expect(bad).toEqual({ error: "bad_dates", ok: false });
    expect(await submitManualBooking({ ...request("key-iiiiiiii"), guestEmail: "e".repeat(300) })).toEqual({
      error: "bad_text",
      ok: false,
    });
    expect(await submitManualBooking({ ...request("key-jjjjjjjj"), comments: { x: 1 } as unknown as string })).toEqual({
      error: "bad_text",
      ok: false,
    });
    expect(postBooking).not.toHaveBeenCalled();
  });

  it("예약 수정 — 문자열 아닌 email · 상한 넘는 인원은 Beds24 를 부르지 않고 거절", async () => {
    seedReservation("confirmed");
    const typed = await submitReservationEdit({
      changes: { email: 123 as unknown as string },
      reservationId: "res-x",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });
    expect(typed).toEqual({ error: "bad_text", ok: false });
    const crowd = await submitReservationEdit({
      changes: { numAdult: 100 },
      reservationId: "res-x",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });
    expect(crowd).toEqual({ error: "bad_occupancy", ok: false });
    expect(postBookingUpdate).not.toHaveBeenCalled();
  });

  it("수기 예약 — 연락처 · 메모가 null/undefined 여도 던지지 않고 빈 값으로 보낸다", async () => {
    fetchCalendar.mockResolvedValue(liveCalendar({ "2030-01-10": { numAvail: 1 }, "2030-01-11": { numAvail: 1 } }) as never);
    postBooking.mockResolvedValue({ bookingId: "777", ok: true, raw: {} } as never);
    const result = await submitManualBooking({
      ...request("key-kkkkkkkk"),
      comments: null as unknown as string,
      guestEmail: undefined as unknown as string,
      guestPhone: null as unknown as string,
    });
    expect(result).toMatchObject({ bookingId: "777", ok: true });
    const sent = postBooking.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ comments: "", email: "", phone: "" });
  });

  it("예약 수정 — notes: null 은 원래 비었으면 빠지고(no_changes), 원래 글이 있으면 \"\" 로 보낸다", async () => {
    seedReservation("confirmed");
    const empty = await submitReservationEdit({
      changes: { notes: null as unknown as string },
      reservationId: "res-x",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });
    expect(empty).toEqual({ error: "no_changes", ok: false });
    expect(postBookingUpdate).not.toHaveBeenCalled();

    fake.tables.reservations[0].raw_payload = {
      ...(fake.tables.reservations[0].raw_payload as Record<string, unknown>),
      notes: "옛 메모",
    };
    postBookingUpdate.mockResolvedValue({ ok: true } as never);
    await submitReservationEdit({
      changes: { notes: null as unknown as string },
      reservationId: "res-x",
      roomIds: ["u1"],
      roomKey: ROOM_KEY,
    });
    expect(postBookingUpdate).toHaveBeenCalled();
    const payload = JSON.stringify(postBookingUpdate.mock.calls[0]);
    expect(payload).toContain('"notes":""');
  });
});
