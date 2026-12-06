import { describe, expect, it } from "vitest";

import { validateBookingEdit, type BookingEditDraft } from "@/lib/ops-booking-edit";
import {
  BOOKING_LIMITS,
  isRealCalendarDate,
  validateBookingText,
  validateCancelReason,
  validateManualBooking,
  type ManualBookingInput,
} from "@/lib/ops-manual-booking";

/**
 * 판매 캘린더 쓰기 입력의 서버 검증(2026-12-07 점검 #7) — 있을 수 없는 날짜 · 터무니없는 인원 · 금액 · 글 길이 · 잘못된 타입.
 * 상한은 실제 예약이 절대 닿지 않는 값이고 회사 · 통화와 무관한 일반 상한이다.
 */
const TODAY = "2030-01-01";

const base: ManualBookingInput = {
  arrival: "2030-01-10",
  departure: "2030-01-12",
  guestName: "Kim Guest",
  numAdult: 2,
  numChild: 0,
  roomKey: "room-1",
  totalPrice: 20000,
};

describe("isRealCalendarDate", () => {
  it("달력에 있는 날만 참 — 2/31 · 2/29(평년) · 13월 · 00일은 거짓", () => {
    expect(isRealCalendarDate("2028-02-29")).toBe(true);
    expect(isRealCalendarDate("2030-12-31")).toBe(true);
    for (const bad of ["2026-02-31", "2027-02-29", "2030-13-01", "2030-04-31", "2030-01-00", "2030-1-1", "", "abc"]) {
      expect(isRealCalendarDate(bad)).toBe(false);
    }
  });
});

describe("validateManualBooking — 날짜 · 상한", () => {
  it("정상 입력은 통과", () => {
    expect(validateManualBooking(base, TODAY)).toBeNull();
  });

  it("있을 수 없는 날짜(2/31)는 bad_dates", () => {
    expect(validateManualBooking({ ...base, arrival: "2030-02-27", departure: "2030-02-31" }, TODAY)).toBe("bad_dates");
    expect(validateManualBooking({ ...base, arrival: "2030-02-30", departure: "2030-03-02" }, TODAY)).toBe("bad_dates");
  });

  it("인원 상한을 넘으면 bad_occupancy", () => {
    expect(validateManualBooking({ ...base, numAdult: BOOKING_LIMITS.maxGuests }, TODAY)).toBeNull();
    expect(validateManualBooking({ ...base, numAdult: BOOKING_LIMITS.maxGuests + 1 }, TODAY)).toBe("bad_occupancy");
    expect(validateManualBooking({ ...base, numChild: BOOKING_LIMITS.maxGuests + 1 }, TODAY)).toBe("bad_occupancy");
  });

  it("금액 상한을 넘으면 bad_price", () => {
    expect(validateManualBooking({ ...base, totalPrice: BOOKING_LIMITS.maxTotalPrice }, TODAY)).toBeNull();
    expect(validateManualBooking({ ...base, totalPrice: BOOKING_LIMITS.maxTotalPrice + 1 }, TODAY)).toBe("bad_price");
  });

  it("이름이 너무 길면 bad_text", () => {
    expect(validateManualBooking({ ...base, guestName: "a".repeat(BOOKING_LIMITS.maxGuestName + 1) }, TODAY)).toBe(
      "bad_text",
    );
  });

  it("타입이 틀린 값(문자열 인원 · 숫자 이름)은 통과하지 않는다", () => {
    expect(validateManualBooking({ ...base, numAdult: "2" as unknown as number }, TODAY)).toBe("bad_occupancy");
    expect(validateManualBooking({ ...base, guestName: 5 as unknown as string }, TODAY)).not.toBeNull();
    expect(validateManualBooking({ ...base, arrival: 20300110 as unknown as string }, TODAY)).not.toBeNull();
  });
});

describe("validateBookingText — 수기 예약 연락처 · 메모", () => {
  it("빈 값 · 정상 길이는 통과", () => {
    expect(validateBookingText({ comments: "", guestEmail: "", guestPhone: "" })).toBeNull();
    expect(
      validateBookingText({ comments: "늦게 도착", guestEmail: "a@b.co", guestPhone: "+1-415-555-0142" }),
    ).toBeNull();
  });

  it("길이 상한을 넘으면 bad_text", () => {
    expect(validateBookingText({ comments: "x".repeat(BOOKING_LIMITS.maxNotes + 1), guestEmail: "", guestPhone: "" })).toBe(
      "bad_text",
    );
    expect(validateBookingText({ comments: "", guestEmail: "x".repeat(BOOKING_LIMITS.maxEmail + 1), guestPhone: "" })).toBe(
      "bad_text",
    );
    expect(validateBookingText({ comments: "", guestEmail: "", guestPhone: "1".repeat(BOOKING_LIMITS.maxPhone + 1) })).toBe(
      "bad_text",
    );
  });

  it("문자열이 아니면 bad_text (null · undefined 는 빈 값으로 본다)", () => {
    expect(validateBookingText({ comments: null, guestEmail: undefined, guestPhone: null })).toBeNull();
    expect(validateBookingText({ comments: {} as unknown as string, guestEmail: "", guestPhone: "" })).toBe("bad_text");
    expect(validateBookingText({ comments: "", guestEmail: 12 as unknown as string, guestPhone: "" })).toBe("bad_text");
  });
});

describe("validateCancelReason", () => {
  it("없거나 상한 안이면 null, 넘거나 문자열이 아니면 bad_reason", () => {
    expect(validateCancelReason(undefined)).toBeNull();
    expect(validateCancelReason(null)).toBeNull();
    expect(validateCancelReason("손님 요청")).toBeNull();
    expect(validateCancelReason("r".repeat(BOOKING_LIMITS.maxCancelReason))).toBeNull();
    expect(validateCancelReason("r".repeat(BOOKING_LIMITS.maxCancelReason + 1))).toBe("bad_reason");
    expect(validateCancelReason(42)).toBe("bad_reason");
  });
});

describe("validateBookingEdit — 날짜 · 상한 · 타입", () => {
  const original: BookingEditDraft = {
    arrival: "2030-01-10",
    departure: "2030-01-12",
    email: "",
    guestName: "Kim Guest",
    notes: "",
    numAdult: 2,
    numChild: 0,
    phone: "",
    totalPrice: 20000,
  };
  const check = (changes: Record<string, unknown>) => validateBookingEdit({ changes, original, today: TODAY });

  it("있을 수 없는 날짜는 bad_dates", () => {
    expect(check({ departure: "2030-02-31" })).toBe("bad_dates");
    expect(check({ arrival: "2030-02-30", departure: "2030-03-03" })).toBe("bad_dates");
  });

  it("인원 · 금액 상한", () => {
    expect(check({ numAdult: BOOKING_LIMITS.maxGuests + 1 })).toBe("bad_occupancy");
    expect(check({ numChild: BOOKING_LIMITS.maxGuests + 1 })).toBe("bad_occupancy");
    expect(check({ totalPrice: BOOKING_LIMITS.maxTotalPrice + 1 })).toBe("bad_price");
    expect(check({ totalPrice: BOOKING_LIMITS.maxTotalPrice })).toBeNull();
  });

  it("email · phone · notes · guestName 은 문자열이어야 한다(null 은 지우기로 허용)", () => {
    expect(check({ email: 123 })).toBe("bad_text");
    expect(check({ phone: { x: 1 } })).toBe("bad_text");
    expect(check({ notes: ["a"] })).toBe("bad_text");
    expect(check({ guestName: 7 })).toBe("bad_text");
    expect(check({ email: null })).toBeNull();
    expect(check({ notes: "메모" })).toBeNull();
  });

  it("금액 상한은 통화와 무관한 천장 — VND · IDR 같은 큰 단위 예약(수십억)도 통과", () => {
    expect(BOOKING_LIMITS.maxTotalPrice).toBeGreaterThanOrEqual(1_000_000_000_000);
    expect(check({ totalPrice: 25_000_000_000 })).toBeNull();
  });

  it("원래 메모가 이미 상한보다 길면 그 길이까지는 허용, 그보다 늘리면 거절", () => {
    const longNotes = "n".repeat(BOOKING_LIMITS.maxNotes + 300);
    const withLong = { ...original, notes: longNotes };
    const run = (changes: Record<string, unknown>) => validateBookingEdit({ changes, original: withLong, today: TODAY });
    expect(run({ notes: `${"m".repeat(BOOKING_LIMITS.maxNotes + 300)}` })).toBeNull();
    expect(run({ notes: `${longNotes.slice(10)}+추가` })).toBeNull();
    expect(run({ notes: `${longNotes}+` })).toBe("bad_text");
  });

  it("글 길이 상한을 넘으면 bad_text", () => {
    expect(check({ notes: "n".repeat(BOOKING_LIMITS.maxNotes + 1) })).toBe("bad_text");
    expect(check({ email: "e".repeat(BOOKING_LIMITS.maxEmail + 1) })).toBe("bad_text");
    expect(check({ phone: "1".repeat(BOOKING_LIMITS.maxPhone + 1) })).toBe("bad_text");
    expect(check({ guestName: "g".repeat(BOOKING_LIMITS.maxGuestName + 1) })).toBe("bad_text");
  });
});
