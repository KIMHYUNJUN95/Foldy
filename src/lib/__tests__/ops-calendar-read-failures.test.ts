import { describe, expect, it } from "vitest";
import { opsCalendarReadFailedText, opsCalendarReadFailures } from "@/lib/ops-calendar-read-failures";

/**
 * 판매 캘린더가 차단 · 요금 읽기에 실패하면 격자가 조용히 비어 「막힌 날 없음 · 가격 없음」처럼 보였다(2026-12-07 점검).
 * 어느 읽기가 실패했는지 데이터에 싣고, 화면은 그걸로 경고 문구를 고른다.
 */
const copy = {
  readFailedBlocks: "B",
  readFailedBoth: "RB",
};

describe("opsCalendarReadFailures", () => {
  it("둘 다 성공이면 빈 목록", () => {
    expect(opsCalendarReadFailures({ blocksError: null, ratesError: null })).toEqual([]);
  });

  it("실패한 읽기만 적는다", () => {
    expect(opsCalendarReadFailures({ blocksError: { message: "x" }, ratesError: null })).toEqual(["blocks"]);
    expect(opsCalendarReadFailures({ blocksError: null, ratesError: { message: "x" } })).toEqual(["rates"]);
    expect(opsCalendarReadFailures({ blocksError: { message: "x" }, ratesError: { message: "y" } })).toEqual([
      "rates",
      "blocks",
    ]);
  });
});

describe("opsCalendarReadFailedText", () => {
  it("요금만 실패해도 차단까지 빠졌을 수 있다고 알린다 — Beds24 판매 중지 칸이 요금 줄에서 나온다", () => {
    expect(opsCalendarReadFailedText(["rates"], copy)).toBe("RB");
  });

  it("실패가 없으면 null — 경고를 그리지 않는다", () => {
    expect(opsCalendarReadFailedText([], copy)).toBeNull();
  });

  it("실패한 읽기에 맞는 문구를 고른다", () => {
    expect(opsCalendarReadFailedText(["blocks"], copy)).toBe("B");
    expect(opsCalendarReadFailedText(["rates", "blocks"], copy)).toBe("RB");
  });
});
