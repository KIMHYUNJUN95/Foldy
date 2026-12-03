import { describe, expect, it } from "vitest";
import {
  countBuildingListings,
  countUnitsMissingGuestLink,
  findDuplicateListingIds,
  otherUnitsMissingGuestLink,
  groupRoomLinks,
  isChannelUrl,
  listedCanonicalBuildingNames,
  mergeManualRoomLinks,
  normalizeManualName,
  pickSellingUnits,
  parseAirbnbListingId,
  parseRoomLinkInput,
  pickRowCopyUnit,
  normalizeLinkUrl,
  ROOM_LINK_URL_MAX,
  type RoomLinkRecord,
  validateManualName,
} from "@/lib/room-links-model";

/**
 * 룸 링크 순수 규칙 (2026-10-02).
 *
 * 계약: `src/lib/room-links-model.ts` · docs/product/35-room-links.md
 */
const link = (roomId: string, listingId: string | null, guest: string | null = null): RoomLinkRecord => ({
  channel: "airbnb",
  guestUrl: guest,
  hostUrl: listingId ? `https://www.airbnb.co.kr/hosting/listings/editor/${listingId}/details/photo-tour` : null,
  listingId,
  memo: null,
  roomId,
  updatedAt: null,
});

describe("groupRoomLinks", () => {
  it("번갈아 파는 두 유닛을 캘린더와 같은 한 행으로 묶는다", () => {
    const buildings = groupRoomLinks({
      buildingOrder: ["아라키초A"],
      links: [link("u1", "31627968"), link("u2", "1475641369123867060")],
      units: [
        { externalMinimumStay: 50, id: "u1", propertyName: "Arakicho A", roomLabel: "201", status: "active" },
        { externalMinimumStay: 2, id: "u2", propertyName: "Arakicho A", roomLabel: "201_2", status: "active" },
      ],
    });
    expect(buildings).toHaveLength(1);
    expect(buildings[0].name).toBe("아라키초A");
    expect(buildings[0].rows).toHaveLength(1);
    expect(buildings[0].rows[0].label).toBe("201");
    expect(buildings[0].rows[0].units.map((u) => [u.unitLabel, u.selling])).toEqual([
      ["201", false],
      ["201_2", true],
    ]);
  });

  it("운영 종료 유닛은 링크가 있을 때만 남긴다", () => {
    const buildings = groupRoomLinks({
      buildingOrder: [],
      links: [link("c2", "1001187077644900557")],
      units: [
        { externalMinimumStay: null, id: "c2", propertyName: "Okubo_C (kr)", roomLabel: "오쿠보 2-1", status: "inactive" },
        { externalMinimumStay: null, id: "t4", propertyName: "Takadanobaba", roomLabel: "401_2", status: "inactive" },
      ],
    });
    expect(buildings.flatMap((b) => b.rows.flatMap((r) => r.units.map((u) => u.roomId)))).toEqual(["c2"]);
  });

  it("건물은 주어진 순서, 행은 숫자 순서", () => {
    const buildings = groupRoomLinks({
      buildingOrder: ["가부키초", "아라키초A"],
      links: [],
      units: [
        { externalMinimumStay: 2, id: "a", propertyName: "Arakicho A", roomLabel: "1001", status: "active" },
        { externalMinimumStay: 2, id: "b", propertyName: "Arakicho A", roomLabel: "201", status: "active" },
        { externalMinimumStay: 2, id: "c", propertyName: "Kabukicho", roomLabel: "K202", status: "active" },
      ],
    });
    expect(buildings.map((b) => b.name)).toEqual(["가부키초", "아라키초A"]);
    expect(buildings[1].rows.map((r) => r.label)).toEqual(["201", "1001"]);
  });
});

describe("pickSellingUnits", () => {
  const unit = (id: string, activeNights: number | null, externalMinimumStay = 2, status = "active") => ({
    activeNights,
    externalMinimumStay,
    id,
    propertyName: "Arakicho A",
    roomLabel: id,
    status,
  });

  it("계정이 겹쳐 열린 기간엔 앞으로 더 오래 파는 계정만 판매 중(10/2: 201 은 10/4 까지 · 201_2 는 계속)", () => {
    expect([...pickSellingUnits([unit("201", 3), unit("201_2", 30)])]).toEqual(["201_2"]);
  });

  it("오늘 닫혀 있어도 곧 열려 더 오래 팔면 그쪽이 판매 중", () => {
    expect([...pickSellingUnits([unit("201", 2), unit("201_2", 28)])]).toEqual(["201_2"]);
  });

  it("같이 계속 팔면 둘 다, 둘 다 잠겨 있으면 없음", () => {
    expect([...pickSellingUnits([unit("a", 30), unit("b", 30)])].sort()).toEqual(["a", "b"]);
    expect(pickSellingUnits([unit("a", 0), unit("b", 0)]).size).toBe(0);
  });

  it("요금 칸이 없으면 객실 표 최소숙박으로, 운영 종료 유닛은 판매 중이 아니다", () => {
    expect([...pickSellingUnits([unit("a", null, 99), unit("b", null, 2)])]).toEqual(["b"]);
    expect([...pickSellingUnits([unit("a", 30, 2, "inactive"), unit("b", 10)])]).toEqual(["b"]);
  });
});

describe("Booking.com — 건물 단위 링크 입력", () => {
  it("엑스트라넷 주소에서 숙소 ID 를 읽고 세션 값(ses)을 버린다", () => {
    expect(
      parseRoomLinkInput({
        channel: "booking",
        guest: "",
        host: "https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/home.html?ses=abc123&lang=ko&hotel_id=5653523&f_gc_header=0",
        memo: "",
      }),
    ).toEqual({
      empty: false,
      guestUrl: null,
      hostUrl: "https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/home.html?hotel_id=5653523",
      listingId: "5653523",
      memo: null,
      ok: true,
    });
  });

  it("숙소 ID 숫자만 넣어도 엑스트라넷 주소를 만든다", () => {
    const parsed = parseRoomLinkInput({ channel: "booking", guest: "", host: "6100941", memo: "" });
    expect(parsed).toMatchObject({ hostUrl: expect.stringContaining("hotel_id=6100941"), listingId: "6100941" });
  });

  it("손님용 페이지에서 추적 · 세션 값과 언어 꼬리를 뗀다", () => {
    const parsed = parseRoomLinkInput({
      channel: "booking",
      guest: "https://www.booking.com/hotel/jp/okubo4.ko.html?label=mkt123sc-x&sid=deadbeef&dist=0",
      host: "",
      memo: "",
    });
    expect(parsed).toMatchObject({ guestUrl: "https://www.booking.com/hotel/jp/okubo4.html" });
  });
});

describe("findDuplicateListingIds", () => {
  it("같은 리스팅 ID 가 두 유닛에 붙으면 잡는다(가부키초 K202 · KK202 복사 실수)", () => {
    expect([...findDuplicateListingIds([link("a", "1004589512654505656"), link("b", "1004589512654505656"), link("c", "1")])]).toEqual([
      "1004589512654505656",
    ]);
  });
});

describe("링크 검증", () => {
  it("리스팅 ID 를 호스트 · 공개 링크에서 읽는다", () => {
    expect(parseAirbnbListingId("https://www.airbnb.co.kr/hosting/listings/editor/26860834/details/photo-tour")).toBe("26860834");
    expect(parseAirbnbListingId("https://www.airbnb.jp/rooms/1730319020821667608?x=1")).toBe("1730319020821667608");
    expect(parseAirbnbListingId("https://airbnb.co.kr/h/aco222")).toBeNull();
  });

  it("채널 도메인을 확인한다", () => {
    expect(isChannelUrl("https://airbnb.co.kr/h/abo1", "airbnb")).toBe(true);
    expect(isChannelUrl("https://www.airbnb.com/rooms/1", "airbnb")).toBe(true);
    expect(isChannelUrl("https://admin.booking.com/hotel/x", "booking")).toBe(true);
    expect(isChannelUrl("https://evil-airbnb.example.com/h/x", "airbnb")).toBe(false);
    expect(isChannelUrl("https://airbnb.co.kr/h/abo1", "booking")).toBe(false);
  });

  it("호스트 칸에 숫자만 넣으면 편집 화면 주소를 만든다", () => {
    const parsed = parseRoomLinkInput({ channel: "airbnb", guest: "airbnb.co.kr/h/abo1", host: "31627968", memo: "" });
    expect(parsed).toEqual({
      empty: false,
      guestUrl: "https://airbnb.co.kr/h/abo1",
      hostUrl: "https://www.airbnb.com/hosting/listings/editor/31627968/details/photo-tour",
      listingId: "31627968",
      memo: null,
      ok: true,
    });
  });

  it("다른 채널 주소 · 깨진 주소 · 긴 메모는 거절, 전부 비면 지우기", () => {
    expect(parseRoomLinkInput({ channel: "airbnb", guest: "https://booking.com/x", host: "", memo: "" })).toEqual({ error: "guest_channel", ok: false });
    expect(parseRoomLinkInput({ channel: "booking", guest: "", host: "javascript:alert(1)", memo: "" })).toEqual({ error: "host_invalid", ok: false });
    expect(parseRoomLinkInput({ channel: "airbnb", guest: "", host: "", memo: "x".repeat(201) })).toEqual({ error: "memo_long", ok: false });
    expect(parseRoomLinkInput({ channel: "airbnb", guest: " ", host: "", memo: "" })).toEqual({ empty: true, ok: true });
  });
});

describe("직접 추가한 건물 · 객실 (2026-10-15)", () => {
  const beds24 = () =>
    groupRoomLinks({
      buildingOrder: ["아라키초A", "가부키초"],
      links: [link("u1", "31627968")],
      units: [
        { externalMinimumStay: 2, id: "u1", propertyName: "Arakicho A", roomLabel: "201", status: "active" },
        { externalMinimumStay: 2, id: "u2", propertyName: "Arakicho A", roomLabel: "1001", status: "active" },
      ],
    });

  it("Beds24 건물의 직접 추가 객실은 Beds24 객실 뒤에, 한 줄 = 유닛 하나(판매 중 없음)", () => {
    const merged = mergeManualRoomLinks({
      buildingOrder: ["아라키초A", "가부키초"],
      buildings: beds24(),
      links: [link("m801", null, "https://airbnb.co.kr/h/abo81")],
      manualBuildings: [],
      manualRooms: [
        { canonicalName: "아라키초A", id: "m801", manualBuildingId: null, name: "801" },
        { canonicalName: "아라키초A", id: "m10", manualBuildingId: null, name: "10" },
      ],
    });
    expect(merged).toHaveLength(1);
    expect(merged[0].rows.map((r) => [r.label, r.manualRoomId])).toEqual([
      ["201", null],
      ["1001", null],
      ["10", "m10"],
      ["801", "m801"],
    ]);
    const row = merged[0].rows[3];
    expect(row.key).toBe("manual:m801");
    expect(row.units).toEqual([
      expect.objectContaining({ manual: true, roomId: "m801", selling: false, unitLabel: "801" }),
    ]);
    expect(row.units[0].links.airbnb?.guestUrl).toBe("https://airbnb.co.kr/h/abo81");
  });

  it("객실이 하나도 없던 Beds24 건물은 캘린더 순서 자리에 생긴다", () => {
    const merged = mergeManualRoomLinks({
      buildingOrder: ["가부키초", "아라키초A"],
      buildings: beds24(),
      links: [],
      manualBuildings: [],
      manualRooms: [{ canonicalName: "가부키초", id: "k1", manualBuildingId: null, name: "K901" }],
    });
    expect(merged.map((b) => [b.name, b.manualId])).toEqual([
      ["가부키초", null],
      ["아라키초A", null],
    ]);
  });

  it("직접 추가한 건물은 Beds24 건물 뒤에 순서 · 만든 순서대로, 빈 건물도 남는다", () => {
    const merged = mergeManualRoomLinks({
      buildingOrder: ["아라키초A"],
      buildings: beds24(),
      links: [],
      manualBuildings: [
        { createdAt: "2026-10-15T02:00:00Z", id: "b2", name: "신주쿠 C", sortOrder: 1 },
        { createdAt: "2026-10-15T01:00:00Z", id: "b1", name: "신주쿠 B", sortOrder: 1 },
        { createdAt: "2026-10-15T03:00:00Z", id: "b0", name: "가나", sortOrder: 0 },
      ],
      manualRooms: [
        { canonicalName: null, id: "r2", manualBuildingId: "b1", name: "102" },
        { canonicalName: null, id: "r1", manualBuildingId: "b1", name: "101" },
        { canonicalName: null, id: "rx", manualBuildingId: "gone", name: "999" },
      ],
    });
    expect(merged.map((b) => [b.name, b.manualId, b.rows.map((r) => r.label)])).toEqual([
      ["아라키초A", null, ["201", "1001"]],
      ["가나", "b0", []],
      ["신주쿠 B", "b1", ["101", "102"]],
      ["신주쿠 C", "b2", []],
    ]);
  });

  it("직접 추가 객실의 리스팅 ID 도 중복 검사에 들어간다", () => {
    expect([...findDuplicateListingIds([link("u1", "31627968"), link("m801", "31627968")])]).toEqual(["31627968"]);
  });

  it("이름은 앞뒤 공백을 떼고 1~40자, 같은 건물 안에서 겹치지 않게(공백 · 대소문자 무시)", () => {
    expect(normalizeManualName("  신주쿠   B ")).toBe("신주쿠 B");
    expect(validateManualName("  801 ", ["201"])).toEqual({ name: "801", ok: true });
    expect(validateManualName("   ", [])).toEqual({ error: "name_empty", ok: false });
    expect(validateManualName("x".repeat(41), [])).toEqual({ error: "name_long", ok: false });
    expect(validateManualName("x".repeat(40), [])).toMatchObject({ ok: true });
    expect(validateManualName("sky  101", ["SKY 101"])).toEqual({ error: "name_taken", ok: false });
  });
});

describe("게스트 링크 없음 — 유닛 기준 (2026-11-30)", () => {
  const unit = (guestUrl: string | null, selling = false) => ({ airbnb: guestUrl === "none" ? null : { guestUrl }, selling });
  const rows = [
    // K302 — 판매 중 계정에 링크 없음
    { units: [unit(null, true)] },
    // 오쿠보A 독채 — 판매 중 링크는 있고 쉬는 유닛 하나가 비었다
    { units: [unit("https://a/1", true), unit(null), unit("https://a/3")] },
    // Airbnb 링크가 아예 없는 유닛도 빠진 것으로 센다
    { units: [unit("https://b/1", true), unit("none")] },
    { units: [unit("https://c/1", true)] },
  ];

  it("화면 머리 숫자는 링크가 빠진 유닛 전부", () => {
    expect(countUnitsMissingGuestLink(rows)).toBe(3);
  });

  it("줄마다 판매 중 계정 말고 비어 있는 유닛 수", () => {
    expect(rows.map((row) => otherUnitsMissingGuestLink(row, row.units[0]))).toEqual([0, 1, 1, 0]);
  });
});

describe("건물 리스팅 수 — 링크가 있는 것만 (2026-11-30)", () => {
  const airbnb = { guestUrl: null };
  const building = {
    booking: { guestUrl: null },
    rows: [
      // 독채 한 줄에 유닛 셋 — 둘만 Airbnb 링크가 있다
      { units: [{ airbnb }, { airbnb }, { airbnb: null }] },
      { units: [{ airbnb: null }] },
    ],
  };

  it("Airbnb 링크가 있는 유닛 + Booking.com 건물 링크", () => {
    expect(countBuildingListings(building)).toBe(3);
  });

  it("Booking.com 링크가 없으면 Airbnb 만", () => {
    expect(countBuildingListings({ ...building, booking: null })).toBe(2);
  });
});

describe("링크 검증 강화 (2026-12-03 점검)", () => {
  it("Airbnb 는 정해 둔 도메인(과 그 하위)만 — airbnb.evil.com 같은 가짜는 거절", () => {
    for (const ok of [
      "https://www.airbnb.com/rooms/1",
      "https://airbnb.co.kr/h/abo1",
      "https://ko.airbnb.com/h/x",
      "https://www.airbnb.jp/rooms/1",
      "https://abnb.me/x",
      "https://a.abnb.me/x",
    ]) {
      expect(isChannelUrl(ok, "airbnb"), ok).toBe(true);
    }
    for (const bad of [
      "https://airbnb.evil.com/h/x",
      "https://airbnb.com.evil.net/h/x",
      "https://www.airbnb.xyz/h/x",
      "https://notairbnb.com/h/x",
      "https://abnb.me.evil.com/x",
    ]) {
      expect(isChannelUrl(bad, "airbnb"), bad).toBe(false);
    }
    expect(isChannelUrl("https://booking.com.evil.net/x", "booking")).toBe(false);
  });

  it("http:// 주소는 거절한다(호스트 · 게스트 · Booking 모두) — https 만", () => {
    expect(normalizeLinkUrl("http://airbnb.co.kr/h/abo1")).toBeNull();
    expect(parseRoomLinkInput({ channel: "airbnb", guest: "http://airbnb.co.kr/h/abo1", host: "", memo: "" })).toEqual({
      error: "guest_insecure",
      ok: false,
    });
    expect(
      parseRoomLinkInput({ channel: "airbnb", guest: "", host: "http://www.airbnb.com/hosting/listings/editor/31627968", memo: "" }),
    ).toEqual({ error: "host_insecure", ok: false });
    expect(parseRoomLinkInput({ channel: "booking", guest: "http://www.booking.com/hotel/jp/x.html", host: "", memo: "" })).toEqual({
      error: "guest_insecure",
      ok: false,
    });
  });

  it(`주소는 ${2048}자까지 — 넘으면 잘못된 주소`, () => {
    expect(ROOM_LINK_URL_MAX).toBe(2048);
    const long = `https://airbnb.co.kr/h/${"a".repeat(2048)}`;
    expect(normalizeLinkUrl(long)).toBeNull();
    expect(parseRoomLinkInput({ channel: "airbnb", guest: long, host: "", memo: "" })).toEqual({ error: "guest_invalid", ok: false });
  });

  it("리스팅 ID 숫자만 넣으면 회사 나라와 무관한 www.airbnb.com 편집 주소", () => {
    const parsed = parseRoomLinkInput({ channel: "airbnb", guest: "", host: "31627968", memo: "" });
    expect(parsed).toMatchObject({ hostUrl: "https://www.airbnb.com/hosting/listings/editor/31627968/details/photo-tour" });
  });
});

describe("줄 복사 대상 — PC · 모바일 같은 규칙 (2026-12-03)", () => {
  const u = (id: string, selling: boolean, manual = false) => ({ airbnb: { guestUrl: `https://airbnb.com/h/${id}` }, manual, roomId: id, selling });

  it("판매 중 계정이 있으면 그 계정", () => {
    expect(pickRowCopyUnit({ units: [u("a", false), u("b", true)] })?.roomId).toBe("b");
  });

  it("쉬는 계정의 링크는 절대 고르지 않는다 — 유닛이 하나뿐이어도", () => {
    expect(pickRowCopyUnit({ units: [u("a", false)] })).toBeNull();
    expect(pickRowCopyUnit({ units: [u("a", false), u("b", false)] })).toBeNull();
  });

  it("직접 추가한 객실(판매 정보 없음)은 그 한 유닛", () => {
    expect(pickRowCopyUnit({ units: [u("m", false, true)] })?.roomId).toBe("m");
  });
});

describe("링크를 붙일 수 있는 Beds24 쪽 건물 = 화면에 보이는 Beds24 쪽 건물", () => {
  it("Beds24 건물 이름 ∪ 직접 추가 객실이 붙은 건물 이름(null 제외)", () => {
    const names = listedCanonicalBuildingNames(["아라키초A"], [
      { canonicalName: "가부키초" },
      { canonicalName: null },
      { canonicalName: "아라키초A" },
    ]);
    expect([...names].sort()).toEqual(["가부키초", "아라키초A"]);
  });

  it("mergeManualRoomLinks 가 보여 주는 Beds24 쪽 건물과 정확히 같다(목록 · 저장 검사가 어긋나지 않게)", () => {
    const manualRooms = [
      { canonicalName: "가부키초", id: "k1", manualBuildingId: null, name: "K901" },
      { canonicalName: null, id: "r1", manualBuildingId: "b1", name: "101" },
    ];
    const merged = mergeManualRoomLinks({
      buildingOrder: [],
      buildings: [{ manualId: null, name: "아라키초A", rows: [] }],
      links: [],
      manualBuildings: [{ createdAt: "2026-10-15T00:00:00Z", id: "b1", name: "신주쿠 B", sortOrder: 0 }],
      manualRooms,
    });
    const shown = merged.filter((b) => !b.manualId).map((b) => b.name).sort();
    expect([...listedCanonicalBuildingNames(["아라키초A"], manualRooms)].sort()).toEqual(shown);
  });
});

describe("normalizeLinkUrl — 스킴 없는 주소에 포트", () => {
  it("airbnb.co.kr:443/rooms/1 은 https 주소로 읽는다(스킴 오인 금지)", () => {
    expect(normalizeLinkUrl("airbnb.co.kr:443/rooms/1")).toBe("https://airbnb.co.kr/rooms/1");
    expect(normalizeLinkUrl("www.booking.com:8443/hotel/jp/x.html")).toBe("https://www.booking.com:8443/hotel/jp/x.html");
  });

  it("javascript: · data: 같은 다른 스킴은 여전히 받지 않는다", () => {
    expect(normalizeLinkUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkUrl("data:text/html,hi")).toBeNull();
    expect(normalizeLinkUrl("ftp://airbnb.com/x")).toBeNull();
  });
});
