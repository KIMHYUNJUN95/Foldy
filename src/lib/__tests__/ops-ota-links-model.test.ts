import { describe, expect, it } from "vitest";
import {
  buildOtaCalendarPayload,
  buildOtaReservationUrl,
  detectPastedOtaLink,
  otaBuildingOfRoomKey,
  otaConnectInput,
  selectRoomOtaLinks,
} from "@/lib/ops-ota-links-model";

const link = (hostUrl: string | null, guestUrl: string | null) => ({ guestUrl, hostUrl });
const unit = (roomId: string, selling: boolean, airbnb: ReturnType<typeof link> | null, manual = false) => ({
  airbnb,
  manual,
  roomId,
  selling,
});
const building = (booking: ReturnType<typeof link> | null = null) => ({ booking, manualId: null, name: "Building A" });

describe("buildOtaCalendarPayload — 권한 A 거르기", () => {
  const rows = [
    { canonical_name: "Building A", host_url: null, listing_id: "1234567" },
    {
      canonical_name: "Building B",
      host_url: "https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/home.html?hotel_id=7654321",
      listing_id: null,
    },
    { canonical_name: "Building C", host_url: null, listing_id: null },
    { canonical_name: null, host_url: null, listing_id: "9999999" },
  ];

  it("룸 링크 권한이 없으면 아무것도 보내지 않는다", () => {
    expect(buildOtaCalendarPayload({ bookingRows: rows, canAccessRoomLinks: false })).toBeNull();
  });

  it("권한이 있으면 건물 → 숙소 ID 만(주소 · 메모 없이)", () => {
    expect(buildOtaCalendarPayload({ bookingRows: rows, canAccessRoomLinks: true })).toEqual({
      bookingHotelIds: { "Building A": "1234567", "Building B": "7654321" },
    });
  });

  it("링크가 하나도 없어도 빈 값으로 동작한다", () => {
    expect(buildOtaCalendarPayload({ bookingRows: [], canAccessRoomLinks: true })).toEqual({ bookingHotelIds: {} });
  });
});

describe("otaBuildingOfRoomKey", () => {
  it("행 키의 건물 부분", () => {
    expect(otaBuildingOfRoomKey("Building A::201")).toBe("Building A");
    expect(otaBuildingOfRoomKey("NoSeparator")).toBe("NoSeparator");
  });
});

describe("selectRoomOtaLinks — 객실별 링크 고르기", () => {
  const host = "https://www.airbnb.com/hosting/listings/editor/12345678/details/photo-tour";
  const guest = "https://www.airbnb.com/rooms/12345678";

  it("파는 계정의 Airbnb + 건물 Booking.com", () => {
    const booking = link("https://admin.booking.com/x?hotel_id=1234567", "https://www.booking.com/hotel/jp/a.html");
    const { view, targets } = selectRoomOtaLinks(building(booking), {
      key: "Building A::201",
      units: [unit("r1", false, link("https://www.airbnb.com/hosting/listings/editor/1/x", null)), unit("r2", true, link(host, guest))],
    });
    expect(view).toEqual({ airbnb: link(host, guest), booking, canConnectAirbnb: true, roomKey: "Building A::201" });
    expect(targets.airbnbUnit).toEqual({ existing: { memo: "", updatedAt: null }, hasLink: true, manual: false, roomId: "r2" });
  });

  it("모든 계정이 쉬면 호스트 화면만 — 손님 페이지는 보내지 않는다", () => {
    const { view } = selectRoomOtaLinks(building(), {
      key: "k",
      units: [unit("r1", false, link(host, guest)), unit("r2", false, null)],
    });
    expect(view.airbnb).toEqual(link(host, null));
    expect(view.canConnectAirbnb).toBe(false);
  });

  it("한 채널만 있어도 된다 — Booking.com 만", () => {
    const { view } = selectRoomOtaLinks(building(link(null, "https://www.booking.com/hotel/jp/a.html")), {
      key: "k",
      units: [unit("r1", true, null)],
    });
    expect(view.airbnb).toBeNull();
    expect(view.booking).toEqual(link(null, "https://www.booking.com/hotel/jp/a.html"));
  });

  it("링크가 하나도 없으면 둘 다 null, 계정이 하나면 연결할 수 있다", () => {
    const { view, targets } = selectRoomOtaLinks(building(), { key: "k", units: [unit("r1", false, null)] });
    expect(view).toEqual({ airbnb: null, booking: null, canConnectAirbnb: true, roomKey: "k" });
    expect(targets.airbnbUnit).toEqual({ existing: null, hasLink: false, manual: false, roomId: "r1" });
    expect(targets.booking).toEqual({ building: "Building A", existing: null, hasLink: false, manualBuildingId: null });
  });

  it("메모만 있고 주소가 빈 줄 — 비어 보이고, 연결은 그 줄의 updated_at 으로 고친다(메모 유지)", () => {
    const memoOnly = { guestUrl: null, hostUrl: null, memo: "keep me", updatedAt: "2026-12-01T00:00:00Z" };
    const { view, targets } = selectRoomOtaLinks(
      { booking: { ...memoOnly, memo: "b memo" }, manualId: null, name: "Building A" },
      { key: "k", units: [unit("r1", true, memoOnly)] },
    );
    expect(view.airbnb).toBeNull();
    expect(view.booking).toBeNull();
    expect(targets.airbnbUnit).toEqual({
      existing: { memo: "keep me", updatedAt: "2026-12-01T00:00:00Z" },
      hasLink: false,
      manual: false,
      roomId: "r1",
    });
    expect(targets.booking).toMatchObject({ existing: { memo: "b memo", updatedAt: "2026-12-01T00:00:00Z" }, hasLink: false });
  });

  it("빈 링크 줄(주소 둘 다 없음)은 없는 것으로 본다", () => {
    const { view } = selectRoomOtaLinks(building(link(null, null)), { key: "k", units: [unit("r1", true, link(null, null))] });
    expect(view.airbnb).toBeNull();
    expect(view.booking).toBeNull();
  });
});

describe("detectPastedOtaLink — 복사한 주소 읽기", () => {
  it("공유 글 속의 Airbnb 주소 + 리스팅 ID", () => {
    expect(detectPastedOtaLink("Cozy room in Tokyo https://www.airbnb.co.kr/rooms/12345678?source=share 확인")).toEqual({
      link: { channel: "airbnb", id: "12345678", url: "https://www.airbnb.co.kr/rooms/12345678?source=share" },
      ok: true,
    });
  });

  it("짧은 공유 링크는 ID 없이", () => {
    const result = detectPastedOtaLink("https://abnb.me/abcDEF");
    expect(result).toEqual({ link: { channel: "airbnb", id: null, url: "https://abnb.me/abcDEF" }, ok: true });
  });

  it("Booking.com 엑스트라넷은 숙소 ID", () => {
    const result = detectPastedOtaLink(
      "https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/home.html?hotel_id=1234567&ses=abc",
    );
    expect(result.ok && result.link).toMatchObject({ channel: "booking", id: "1234567" });
  });

  it("오류: 빈 글 · http · 다른 사이트 · 주소 아님", () => {
    expect(detectPastedOtaLink("  ")).toEqual({ error: "empty", ok: false });
    expect(detectPastedOtaLink("http://www.airbnb.com/rooms/1")).toEqual({ error: "insecure", ok: false });
    expect(detectPastedOtaLink("https://airbnb.evil.com/rooms/12345678")).toEqual({ error: "not_ota", ok: false });
    expect(detectPastedOtaLink("hello")).toEqual({ error: "invalid", ok: false });
  });
});

describe("otaConnectInput — 저장 입력으로", () => {
  it("Airbnb 공개 주소 → 호스트 = ID, 손님 = 그 주소", () => {
    expect(otaConnectInput({ channel: "airbnb", id: "12345678", url: "https://www.airbnb.com/rooms/12345678" })).toEqual({
      channel: "airbnb",
      guest: "https://www.airbnb.com/rooms/12345678",
      host: "12345678",
    });
  });

  it("Airbnb 호스트 주소 → 손님 페이지는 공개 주소로 만든다", () => {
    expect(
      otaConnectInput({ channel: "airbnb", id: "12345678", url: "https://www.airbnb.com/hosting/listings/editor/12345678" }),
    ).toEqual({ channel: "airbnb", guest: "https://www.airbnb.com/rooms/12345678", host: "12345678" });
  });

  it("ID 없는 Airbnb 짧은 링크 → 손님 페이지만", () => {
    expect(otaConnectInput({ channel: "airbnb", id: null, url: "https://abnb.me/x" })).toEqual({
      channel: "airbnb",
      guest: "https://abnb.me/x",
      host: "",
    });
  });

  it("Booking.com: 엑스트라넷 → 호스트 = 숙소 ID, 손님 페이지 → 손님", () => {
    expect(otaConnectInput({ channel: "booking", id: "1234567", url: "https://admin.booking.com/?hotel_id=1234567" })).toEqual({
      channel: "booking",
      guest: "",
      host: "1234567",
    });
    expect(otaConnectInput({ channel: "booking", id: null, url: "https://www.booking.com/hotel/jp/a.html" })).toEqual({
      channel: "booking",
      guest: "https://www.booking.com/hotel/jp/a.html",
      host: "",
    });
  });
});

describe("buildOtaReservationUrl — 예약 상세 주소", () => {
  it("Airbnb HM 코드", () => {
    expect(buildOtaReservationUrl({ channel: "airbnb", reference: "HMABCD1234" })).toBe(
      "https://www.airbnb.com/hosting/reservations/details/HMABCD1234",
    );
  });

  it("Booking.com 은 숙소 ID 가 있어야", () => {
    expect(buildOtaReservationUrl({ channel: "booking", hotelId: "1234567", reference: "5012345678" })).toBe(
      "https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?res_id=5012345678&hotel_id=1234567",
    );
    expect(buildOtaReservationUrl({ channel: "booking", hotelId: null, reference: "5012345678" })).toBeNull();
  });

  it("수기 예약 · 번호 없음 · 이상한 번호는 null", () => {
    expect(buildOtaReservationUrl({ channel: "manual", reference: "HMABCD1234" })).toBeNull();
    expect(buildOtaReservationUrl({ channel: "airbnb", reference: null })).toBeNull();
    expect(buildOtaReservationUrl({ channel: "airbnb", reference: "HM/../x" })).toBeNull();
    expect(buildOtaReservationUrl({ channel: "booking", hotelId: "1234567", reference: "abc123" })).toBeNull();
  });
});
