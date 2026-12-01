import { describe, expect, it } from "vitest";
import { formatLeaveDays, formatLeaveRange, formatLeaveSubmittedAt } from "../annual-leave-done-format";

describe("formatLeaveSubmittedAt", () => {
  it("UTC 02:00 은 도쿄 11:00 으로", () => {
    expect(formatLeaveSubmittedAt("2026-11-27T02:00:00+00:00", "ko")).toContain("11:00");
    expect(formatLeaveSubmittedAt("2026-11-27T02:00:00Z", "en")).toContain("11:00");
  });
  it("UTC 20:00 은 도쿄에서 다음 날 05:00", () => {
    const t = formatLeaveSubmittedAt("2026-11-27T20:00:00Z", "ko");
    expect(t).toContain("28");
    expect(t).toContain("05:00");
  });
  it("잘못된 값은 빈 문자열", () => {
    expect(formatLeaveSubmittedAt("nope", "ko")).toBe("");
  });
});

describe("formatLeaveRange", () => {
  it("두 날은 대시로 잇는다", () => {
    expect(formatLeaveRange("2026-12-07", "2026-12-08", "ko")).toBe("12월 7일 (월) – 12월 8일 (화)");
  });
  it("같은 날이면 하나만", () => {
    expect(formatLeaveRange("2026-10-21", "2026-10-21", "en")).toBe("Wed, Oct 21");
  });
  it("일본어 요일", () => {
    expect(formatLeaveRange("2026-12-07", "2026-12-07", "ja")).toContain("月");
  });
});

describe("formatLeaveDays", () => {
  it("영어는 1 이면 day, 그 외 days", () => {
    expect(formatLeaveDays(1, "{n} day", "{n} days")).toBe("1 day");
    expect(formatLeaveDays(2, "{n} day", "{n} days")).toBe("2 days");
    expect(formatLeaveDays(0.5, "{n} day", "{n} days")).toBe("0.5 days");
  });
  it("ko 는 같은 문구", () => {
    expect(formatLeaveDays(1, "{n}일", "{n}일")).toBe("1일");
  });
});
