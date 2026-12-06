import { describe, expect, it } from "vitest";

import { tokyoDateOf, tokyoDayEndExclusive, tokyoDayStart } from "@/lib/tokyo-date";
import { formatMoney, zonedDateOf, zonedDayEndExclusive, zonedDayStart, zonedToday } from "@/lib/zoned-date";

// PMS 0-E — 시간대를 인자로 받는 도우미. 고정 오프셋 없이 그날 0시의 실제 오프셋을 쓴다.
const TOKYO = "Asia/Tokyo";
const NY = "America/New_York";
const at = (iso: string) => Date.parse(iso);

describe("Asia/Tokyo — 지금 tokyo-date 와 같은 순간", () => {
  it.each(["2026-01-01", "2026-03-08", "2026-06-30", "2026-11-01", "2026-12-31", "2028-02-29"])("%s", (key) => {
    expect(at(zonedDayStart(key, TOKYO))).toBe(at(tokyoDayStart(key)));
    expect(at(zonedDayEndExclusive(key, TOKYO))).toBe(at(tokyoDayEndExclusive(key)));
    expect(zonedDayStart(key, TOKYO)).toBe(tokyoDayStart(key));
  });

  it("zonedDateOf = tokyoDateOf (UTC 15:00 경계)", () => {
    for (const iso of ["2026-12-06T14:59:59Z", "2026-12-06T15:00:00Z", "2026-12-31T23:00:00Z"]) {
      expect(zonedDateOf(iso, TOKYO)).toBe(tokyoDateOf(iso));
    }
  });
});

describe("America/New_York — 일광절약 전환일", () => {
  it("3월 전환일(2026-03-08): 0시는 -05:00, 다음 날 0시는 -04:00 → 하루가 23시간", () => {
    expect(zonedDayStart("2026-03-08", NY)).toBe("2026-03-08T00:00:00-05:00");
    expect(zonedDayEndExclusive("2026-03-08", NY)).toBe("2026-03-09T00:00:00-04:00");
    expect(at(zonedDayEndExclusive("2026-03-08", NY)) - at(zonedDayStart("2026-03-08", NY))).toBe(23 * 3600_000);
  });

  it("11월 전환일(2026-11-01): 0시는 -04:00, 다음 날 0시는 -05:00 → 하루가 25시간", () => {
    expect(zonedDayStart("2026-11-01", NY)).toBe("2026-11-01T00:00:00-04:00");
    expect(zonedDayEndExclusive("2026-11-01", NY)).toBe("2026-11-02T00:00:00-05:00");
    expect(at(zonedDayEndExclusive("2026-11-01", NY)) - at(zonedDayStart("2026-11-01", NY))).toBe(25 * 3600_000);
  });

  it("zonedDateOf: 같은 순간이 뉴욕에선 전날", () => {
    expect(zonedDateOf("2026-12-07T03:00:00Z", NY)).toBe("2026-12-06");
  });
});

describe("다른 오프셋", () => {
  it("Pacific/Kiritimati(+14:00)", () => {
    expect(zonedDayStart("2026-12-07", "Pacific/Kiritimati")).toBe("2026-12-07T00:00:00+14:00");
    expect(zonedDateOf("2026-12-06T10:00:00Z", "Pacific/Kiritimati")).toBe("2026-12-07");
  });

  it("Asia/Kolkata(+05:30)", () => {
    expect(zonedDayStart("2026-12-07", "Asia/Kolkata")).toBe("2026-12-07T00:00:00+05:30");
    expect(zonedDayEndExclusive("2026-12-31", "Asia/Kolkata")).toBe("2027-01-01T00:00:00+05:30");
  });

  it("UTC(+00:00)", () => {
    expect(zonedDayStart("2026-12-07", "UTC")).toBe("2026-12-07T00:00:00+00:00");
  });

  it("0시가 없는 날(America/Santiago 2026-09-06 봄 전환) → 그날 첫 순간 01:00 -03:00", () => {
    const start = zonedDayStart("2026-09-06", "America/Santiago");
    expect(zonedDateOf(start, "America/Santiago")).toBe("2026-09-06");
    expect(zonedDateOf(at(start) - 1, "America/Santiago")).toBe("2026-09-05");
  });
});

describe("zonedToday", () => {
  it("같은 순간도 시간대마다 날짜가 다르다", () => {
    const now = new Date("2026-12-06T20:00:00Z");
    expect(zonedToday(TOKYO, now)).toBe("2026-12-07");
    expect(zonedToday(NY, now)).toBe("2026-12-06");
    expect(zonedToday(TOKYO, now.getTime())).toBe("2026-12-07");
  });

  it("잘못된 입력", () => {
    expect(zonedDateOf(null, TOKYO)).toBeNull();
    expect(zonedDateOf("not a date", TOKYO)).toBeNull();
    expect(() => zonedDayStart("2026/12/07", TOKYO)).toThrow(/invalid_date_key/);
  });

  it("날짜만 있는 문자열은 순간이 아니다 — 뉴욕에서 전날로 읽히지 않게 오류", () => {
    expect(() => zonedDateOf("2026-03-08", NY)).toThrow(/date_only_not_instant/);
    expect(() => zonedDateOf("2026-03-08", TOKYO)).toThrow(/date_only_not_instant/);
    expect(zonedDateOf("2026-03-08T00:00:00-05:00", NY)).toBe("2026-03-08");
  });

  it.each(["2026-02-31", "2026-13-01", "2026-00-10", "2026-04-31", "2027-02-29", "0000-01-01"])(
    "달력에 없는 날 %s → invalid_date_key",
    (key) => {
      expect(() => zonedDayStart(key, TOKYO)).toThrow(/invalid_date_key/);
      expect(() => zonedDayEndExclusive(key, NY)).toThrow(/invalid_date_key/);
    },
  );

  it("9999-12-31 의 끝 경계는 적을 수 없어 invalid_date_key", () => {
    expect(() => zonedDayEndExclusive("9999-12-31", TOKYO)).toThrow(/invalid_date_key/);
    expect(zonedDayStart("9999-12-31", TOKYO)).toBe("9999-12-31T00:00:00+09:00");
  });

  it("윤년 2월 29일 · 해 넘김", () => {
    expect(zonedDayEndExclusive("2028-02-29", TOKYO)).toBe("2028-03-01T00:00:00+09:00");
    expect(zonedDayEndExclusive("2026-12-31", NY)).toBe("2027-01-01T00:00:00-05:00");
  });
});

describe("formatMoney", () => {
  it("JPY 는 소수 0자리", () => {
    expect(formatMoney(1234.5, "JPY", "en")).toBe("¥1,235");
  });

  it("USD 는 소수 2자리", () => {
    expect(formatMoney(1234.5, "USD", "en")).toBe("$1,234.50");
  });

  it("화면 언어를 따른다(ko)", () => {
    expect(formatMoney(1000, "KRW", "ko")).toBe("₩1,000");
  });
});
