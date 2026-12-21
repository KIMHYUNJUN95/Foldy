import { describe, expect, it } from "vitest";

import { previewStamp, zonedHhmm, zonedTimeFormat, zonedWallClock } from "@/lib/automation/preview-stamp";

const LA = "America/Los_Angeles";

describe("자동화 미리보기 시각 — 회사 시간대", () => {
  it("로스앤젤레스 회사: 06:30 은 그 회사의 06:30 이다", () => {
    // 1월은 태평양 표준시(UTC-8) → 14:30Z
    expect(zonedWallClock("2027-01-15", "06:30", LA).toISOString()).toBe("2027-01-15T14:30:00.000Z");
    // 7월은 서머타임(UTC-7) → 13:30Z
    expect(zonedWallClock("2027-07-15", "06:30", LA).toISOString()).toBe("2027-07-15T13:30:00.000Z");
  });

  it("서머타임이 시작하는 날에도 벽시계 시각에 맞춘다", () => {
    // 2027-03-14 02:00 에 한 시간 건너뛴다 — 06:30 은 UTC-7 기준 13:30Z
    expect(zonedWallClock("2027-03-14", "06:30", LA).toISOString()).toBe("2027-03-14T13:30:00.000Z");
  });

  it("아직 안 보낸 날은 발송 시각, 보낸 날은 보낸 시각을 회사 시간대로 보인다", () => {
    const pending = previewStamp(null, "06:30", "2027-01-15", LA);
    expect(zonedHhmm(pending, LA)).toBe("06:30");
    expect(zonedTimeFormat("en-US", LA).format(pending)).toMatch(/^6:30\sAM$/);

    const sent = previewStamp("2027-01-15T14:42:00.000Z", "06:30", "2027-01-15", LA);
    expect(zonedHhmm(sent, LA)).toBe("06:42");
    // 같은 순간이라도 시간대가 다른 회사에는 그 회사 시각으로 보인다.
    expect(zonedHhmm(sent, "Europe/Paris")).toBe("15:42");
  });

  it("다른 시간대 회사 — 같은 설정이 다른 순간을 가리킨다", () => {
    expect(zonedWallClock("2027-01-15", "06:30", "Europe/Paris").toISOString()).toBe("2027-01-15T05:30:00.000Z");
    expect(zonedWallClock("2027-01-15", "06:30", "UTC").toISOString()).toBe("2027-01-15T06:30:00.000Z");
  });
});
