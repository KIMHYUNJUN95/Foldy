import { describe, expect, it } from "vitest";
import { boardCheckInText } from "@/components/admin/cleaning-assign/format";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";

/** 현황판 목록의 작은 글 — 방마다 줄 높이가 같아야 해서 손님 이름을 넣지 않고, 날짜는 「12/」 뒤에서 꺾이지 않는다. */
const base = { arrivingGuestName: null, arrivingGuests: null, hasTurnover: false, nextCheckInDate: null, nextGuestName: null, nextGuests: null };
const ko = getCleaningAssignCopy("ko");
const plain = (text: string) => text.replaceAll("⁠", "");

describe("boardCheckInText", () => {
  it("오늘 체크인 — 인원만, 손님 이름은 없다", () => {
    expect(boardCheckInText({ ...base, arrivingGuestName: "Alexandria Montgomery", arrivingGuests: 4, hasTurnover: true }, ko)).toBe("오늘 체크인 · 4명");
  });
  it("일본어 · 영어는 폰 한 줄에 들어가게 짧게 쓴다", () => {
    const room = { ...base, arrivingGuests: 4, hasTurnover: true };
    expect(boardCheckInText(room, getCleaningAssignCopy("ja"))).toBe("本日IN · 4人");
    expect(boardCheckInText(room, getCleaningAssignCopy("en"))).toBe("In today · 4 guests");
  });
  it("오늘 체크인인데 인원을 모르면 인원을 뺀다", () => {
    expect(boardCheckInText({ ...base, hasTurnover: true }, ko)).toBe("오늘 체크인");
  });
  it("다음 체크인 — 날짜와 인원, 세 언어", () => {
    const room = { ...base, nextCheckInDate: "2026-12-16", nextGuestName: "Alexandria Montgomery", nextGuests: 4 };
    expect(plain(boardCheckInText(room, ko))).toBe("12/16 체크인 · 4명");
    expect(plain(boardCheckInText(room, getCleaningAssignCopy("ja")))).toBe("12/16 IN · 4人");
    expect(plain(boardCheckInText(room, getCleaningAssignCopy("en")))).toBe("In 12/16 · 4 guests");
  });
  it("날짜의 빗금 뒤에서 줄이 꺾이지 않게 붙인다", () => {
    expect(boardCheckInText({ ...base, nextCheckInDate: "2026-12-16" }, ko)).toContain("12/⁠16");
  });
  it("30일 안에 체크인이 없으면 「체크인 없음」", () => {
    expect(boardCheckInText(base, ko)).toBe("체크인 없음");
  });
});
