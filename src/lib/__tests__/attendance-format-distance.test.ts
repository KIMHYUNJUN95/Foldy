import { describe, expect, it } from "vitest";
import { formatAttendanceDistance } from "../attendance-format-distance";

describe("formatAttendanceDistance", () => {
  it("1km 미만은 m", () => {
    expect(formatAttendanceDistance(0)).toBe("0m");
    expect(formatAttendanceDistance(433)).toBe("433m");
    expect(formatAttendanceDistance(999)).toBe("999m");
  });
  it("1km 이상 10km 미만은 소수 한 자리", () => {
    expect(formatAttendanceDistance(1000)).toBe("1km");
    expect(formatAttendanceDistance(1500)).toBe("1.5km");
    expect(formatAttendanceDistance(9400)).toBe("9.4km");
  });
  it("10km 이상은 정수 · 천 단위 구분", () => {
    expect(formatAttendanceDistance(12600)).toBe("13km");
    expect(formatAttendanceDistance(433447)).toBe("433km");
    expect(formatAttendanceDistance(1234567)).toBe("1,235km");
  });
});
