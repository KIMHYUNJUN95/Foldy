import { describe, expect, it } from "vitest";

import { zonedClock, zonedInstant } from "@/lib/zoned-date";

// ⓐ 자동화 시간대(2026-12-22) — 「날짜 + HH:MM + 시간대 → 그 순간」 · 「순간 → 그 시간대 날짜 · 분 · 요일」.
// 도메인 계약: docs/product/36-automation-control.md 「보내는 시각」.
const TOKYO = "Asia/Tokyo";
const SEOUL = "Asia/Seoul";
const LA = "America/Los_Angeles";
const iso = (date: Date) => date.toISOString();

describe("zonedInstant — 일광절약 없는 시간대", () => {
  it.each(["2026-01-01", "2026-03-08", "2026-11-01", "2028-02-29"])("Asia/Tokyo %s 는 고정 +9시간과 같은 순간", (key) => {
    for (const hhmm of ["00:00", "02:30", "06:30", "09:00", "23:59"]) {
      expect(zonedInstant(key, hhmm, TOKYO).getTime()).toBe(Date.parse(`${key}T${hhmm}:00+09:00`));
    }
  });

  it("Asia/Seoul 06:30 = UTC 전날 21:30", () => {
    expect(iso(zonedInstant("2026-12-22", "06:30", SEOUL))).toBe("2026-12-21T21:30:00.000Z");
  });
});

describe("zonedInstant — America/Los_Angeles 일광절약", () => {
  it("보통 날: 겨울 -08:00 · 여름 -07:00", () => {
    expect(iso(zonedInstant("2026-01-15", "06:30", LA))).toBe("2026-01-15T14:30:00.000Z");
    expect(iso(zonedInstant("2026-07-15", "06:30", LA))).toBe("2026-07-15T13:30:00.000Z");
  });

  it("시작일(2026-03-08): 없는 02:30 → 그 뒤 처음 오는 03:00(PDT)", () => {
    const at = zonedInstant("2026-03-08", "02:30", LA);
    expect(iso(at)).toBe("2026-03-08T10:00:00.000Z");
    expect(zonedClock(at, LA)).toEqual({ date: "2026-03-08", minutes: 180, weekday: 7 });
    // 없는 구간의 처음 · 끝도 같은 순간으로 모인다.
    expect(iso(zonedInstant("2026-03-08", "02:00", LA))).toBe("2026-03-08T10:00:00.000Z");
    expect(iso(zonedInstant("2026-03-08", "02:59", LA))).toBe("2026-03-08T10:00:00.000Z");
  });

  it("시작일: 전환 앞 · 뒤 시각은 그대로", () => {
    expect(iso(zonedInstant("2026-03-08", "01:59", LA))).toBe("2026-03-08T09:59:00.000Z");
    expect(iso(zonedInstant("2026-03-08", "03:00", LA))).toBe("2026-03-08T10:00:00.000Z");
    expect(iso(zonedInstant("2026-03-08", "06:30", LA))).toBe("2026-03-08T13:30:00.000Z");
  });

  it("끝나는 날(2026-11-01): 두 번 오는 01:30 → 앞의 것(PDT)", () => {
    const at = zonedInstant("2026-11-01", "01:30", LA);
    expect(iso(at)).toBe("2026-11-01T08:30:00.000Z");
    expect(zonedClock(at, LA).minutes).toBe(90);
    // 한 시간 뒤(PST 01:30)도 벽시계는 같다 — 그래서 「앞의 것」을 명시적으로 고른다.
    expect(zonedClock(at.getTime() + 3600_000, LA).minutes).toBe(90);
    expect(iso(zonedInstant("2026-11-01", "00:59", LA))).toBe("2026-11-01T07:59:00.000Z");
    expect(iso(zonedInstant("2026-11-01", "02:00", LA))).toBe("2026-11-01T10:00:00.000Z");
  });
});

describe("zonedInstant — 0시가 없는 날 · 30분 전환 · 잘못된 입력", () => {
  it("0시가 없는 날(America/Santiago 2026-09-06): 00:30 → 그날 첫 순간 01:00", () => {
    const at = zonedInstant("2026-09-06", "00:30", "America/Santiago");
    expect(zonedClock(at, "America/Santiago")).toMatchObject({ date: "2026-09-06", minutes: 60 });
  });

  it("30분 전환(Australia/Lord_Howe 2026-10-04): 없는 02:15 → 02:30", () => {
    const at = zonedInstant("2026-10-04", "02:15", "Australia/Lord_Howe");
    expect(zonedClock(at, "Australia/Lord_Howe")).toMatchObject({ date: "2026-10-04", minutes: 150 });
  });

  it("형식이 틀리면 오류", () => {
    expect(() => zonedInstant("2026-13-01", "06:30", TOKYO)).toThrow("invalid_date_key");
    expect(() => zonedInstant("2026-12-22", "24:00", TOKYO)).toThrow("invalid_time");
    expect(() => zonedInstant("2026-12-22", "630", TOKYO)).toThrow("invalid_time");
  });
});

describe("zonedClock", () => {
  it("Asia/Tokyo — UTC 15:00 에 날짜가 넘어간다 · 요일은 ISO(월=1 … 일=7)", () => {
    expect(zonedClock(new Date("2026-12-02T23:33:00Z"), TOKYO)).toEqual({ date: "2026-12-03", minutes: 8 * 60 + 33, weekday: 4 });
    expect(zonedClock(new Date("2026-12-05T14:59:00Z"), TOKYO)).toEqual({ date: "2026-12-05", minutes: 23 * 60 + 59, weekday: 6 });
    expect(zonedClock(new Date("2026-12-05T15:00:00Z"), TOKYO)).toEqual({ date: "2026-12-06", minutes: 0, weekday: 7 });
  });

  it("같은 순간이 시간대마다 다른 날 · 다른 분", () => {
    const now = new Date("2026-12-22T00:30:00Z");
    expect(zonedClock(now, SEOUL)).toEqual({ date: "2026-12-22", minutes: 9 * 60 + 30, weekday: 2 });
    expect(zonedClock(now, LA)).toEqual({ date: "2026-12-21", minutes: 16 * 60 + 30, weekday: 1 });
  });

  it("zonedInstant 와 왕복한다", () => {
    for (const tz of [TOKYO, SEOUL, LA, "Asia/Kolkata"]) {
      const at = zonedInstant("2026-06-30", "17:45", tz);
      expect(zonedClock(at, tz)).toMatchObject({ date: "2026-06-30", minutes: 17 * 60 + 45 });
    }
  });
});
