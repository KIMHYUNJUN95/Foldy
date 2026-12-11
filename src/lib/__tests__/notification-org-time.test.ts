import { describe, expect, it } from "vitest";
import { minutesOfDayIn, timeToMinutes } from "@/lib/notifications/org-time";

describe("알림 · 회사 시간대 분 단위 시각", () => {
  it("회사 시간대 벽시계로 분을 센다(UTC 와 다름)", () => {
    // 2026-12-10T09:30:00Z = 도쿄 18:30, 뉴욕 04:30
    const at = new Date("2026-12-10T09:30:00Z");
    expect(minutesOfDayIn("Asia/Tokyo", at)).toBe(18 * 60 + 30);
    expect(minutesOfDayIn("America/New_York", at)).toBe(4 * 60 + 30);
    expect(minutesOfDayIn("UTC", at)).toBe(9 * 60 + 30);
  });

  it("자정은 0 분(24:00 으로 나오지 않음)", () => {
    expect(minutesOfDayIn("Asia/Tokyo", new Date("2026-12-10T15:00:00Z"))).toBe(0);
  });

  it("HH:MM · HH:MM:SS 를 분으로, 잘못된 값은 null", () => {
    expect(timeToMinutes("18:30")).toBe(1110);
    expect(timeToMinutes("09:00:00")).toBe(540);
    expect(timeToMinutes("24:00")).toBeNull();
    expect(timeToMinutes("abc")).toBeNull();
    expect(timeToMinutes(null)).toBeNull();
  });
});
