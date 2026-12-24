/** Beds24 의 객실 ↔ 리스팅 읽기 · 룸 링크와 맞추기(51a §10-18). */
import { describe, expect, it } from "vitest";
import { planListingLinks, readBeds24RoomListings } from "@/lib/ai/equipment-listing-links";

describe("Beds24 채널 설정 응답", () => {
  it("에어비앤비 객실의 번호만 꺼낸다 — 꺼진 객실 · 번호 없음 · 자릿수를 잃은 숫자는 버린다", () => {
    const json = {
      data: [
        {
          channel: "airbnb",
          properties: [
            {
              id: 1,
              roomTypes: [
                { id: 11, airbnbListingId: "1234567890123456789", enabled: true, houseManual: "비밀" },
                { id: 12, airbnbListingId: 26860834 },
                { id: 13, airbnbListingId: "5555555", enabled: false },
                { id: 14, airbnbListingId: null },
                { id: 15, airbnbListingId: "0" },
                { id: 16, airbnbListingId: 1234567890123456789 },
              ],
            },
          ],
        },
        { channel: "vrbo", properties: [{ roomTypes: [{ id: 17, airbnbListingId: "7777777" }] }] },
      ],
    };
    expect(readBeds24RoomListings(json, "1")).toEqual([
      { externalPropertyId: "1", externalRoomId: "11", listingId: "1234567890123456789" },
      { externalPropertyId: "1", externalRoomId: "12", listingId: "26860834" },
    ]);
  });
  it("물은 숙소가 아닌 숙소의 객실은 버린다", () => {
    expect(readBeds24RoomListings({ data: [{ channel: "airbnb", properties: [{ id: 2, roomTypes: [{ id: 11, airbnbListingId: "5555555" }] }] }] }, "1")).toEqual([]);
  });
  it("모르는 꼴은 빈 목록", () => {
    for (const json of [null, "x", {}, { data: {} }, { data: [null, { properties: "x" }] }]) expect(readBeds24RoomListings(json, "1")).toEqual([]);
  });
});

describe("룸 링크와 맞추기", () => {
  const rooms = [
    { id: "a", externalPropertyId: "p", externalRoomId: "1", group: "g1" },
    { id: "b", externalPropertyId: "p", externalRoomId: "2", group: "g1" },
    { id: "c", externalPropertyId: "p", externalRoomId: "3", group: "g2" },
  ];
  it("한 객실에 번호가 둘이면 하나만 잇고, 이미 다른 객실에 있는 번호는 또 잇지 않는다", () => {
    const plan = planListingLinks({
      rooms,
      links: [{ roomId: "a", listingId: "1111" }],
      beds24: [{ externalPropertyId: "p", externalRoomId: "2", listingId: "1111" }, { externalPropertyId: "p", externalRoomId: "3", listingId: "2222" }, { externalPropertyId: "p", externalRoomId: "3", listingId: "3333" }],
    });
    expect(plan).toEqual({ insert: [{ roomId: "c", listingId: "2222" }], fill: [], mismatched: new Set(), matched: new Set(["1111"]) });
  });
  it("같은 리스팅이 다른 실제 객실에 있으면 mismatched", () => {
    expect([...planListingLinks({ rooms, links: [{ roomId: "a", listingId: "1111" }], beds24: [{ externalPropertyId: "p", externalRoomId: "3", listingId: "1111" }] }).mismatched]).toEqual(["1111"]);
  });
  it("객실 번호가 같아도 숙소가 다르면 잇지 않고, 번호 없는 주소를 사람이 적은 줄은 채우지 않는다", () => {
    expect(planListingLinks({ rooms, links: [], beds24: [{ externalPropertyId: "q", externalRoomId: "3", listingId: "1111" }] }).insert).toEqual([]);
    const plan = planListingLinks({ rooms, links: [{ roomId: "c", listingId: null, hostUrl: "https://www.airbnb.com/hosting" }], beds24: [{ externalPropertyId: "p", externalRoomId: "3", listingId: "1111" }] });
    expect([plan.insert, plan.fill]).toEqual([[], []]);
  });
});
