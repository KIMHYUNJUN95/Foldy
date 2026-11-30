import { describe, expect, it } from "vitest";
import {
  WORLD_CLOCK_ZONES,
  formatOffset,
  guestClockPlan,
  isNightHour,
  readGuestClock,
  readZone,
  type OffsetCopy,
} from "@/lib/world-clock";

/** 세계 시각 · 손님 현지 시각. 계약: `src/lib/world-clock.ts`. 모든 시각은 고정 Date. */

const KO: OffsetCopy = {
  offsetHours: "{sign}{h}시간",
  offsetHoursMinutes: "{sign}{h}시간 {m}분",
  offsetBase: "기준",
  dayTomorrow: "내일",
  dayYesterday: "어제",
};

// 도쿄 2026-11-29 23:01 (일요일 밤)
const NOV = new Date("2026-11-29T14:01:00Z");

describe("readZone", () => {
  it("도쿄 23:01 기준 — 12줄 시각 · 시차 · 날짜", () => {
    const rows = Object.fromEntries(
      WORLD_CLOCK_ZONES.map((zone) => {
        const r = readZone(NOV, zone.timeZone);
        return [zone.key, `${r.time} ${formatOffset(r, KO)}`];
      }),
    );
    expect(rows).toEqual({
      koreaJapan: "23:01 기준",
      auckland: "03:01 +4시간 · 내일",
      sydney: "01:01 +2시간 · 내일",
      taipei: "22:01 −1시간",
      bangkok: "21:01 −2시간",
      india: "19:31 −3시간 30분",
      israel: "16:01 −7시간",
      paris: "15:01 −8시간",
      london: "14:01 −9시간",
      newYork: "09:01 −14시간",
      losAngeles: "06:01 −17시간",
      hawaii: "04:01 −19시간",
    });
  });

  it("30분 시차 — 인도 −3시간 30분, 애들레이드 +1시간 30분", () => {
    expect(formatOffset(readZone(NOV, "Asia/Kolkata"), KO)).toBe("−3시간 30분");
    expect(readZone(NOV, "Asia/Kolkata").time).toBe("19:31");
    expect(formatOffset(readZone(NOV, "Australia/Adelaide"), KO)).toBe("+1시간 30분 · 내일");
  });

  it("도쿄가 이미 다음 날이면 어제", () => {
    // 도쿄 11/30 01:00 · LA 11/29 08:00
    const r = readZone(new Date("2026-11-29T16:00:00Z"), "America/Los_Angeles");
    expect(r.time).toBe("08:00");
    expect(r.dayShift).toBe(-1);
    expect(formatOffset(r, KO)).toBe("−17시간 · 어제");
  });

  it("서머타임 시작 — 뉴욕 2026-03-08 02:00 에 −14시간 → −13시간", () => {
    const before = readZone(new Date("2026-03-08T06:59:00Z"), "America/New_York");
    const after = readZone(new Date("2026-03-08T07:00:00Z"), "America/New_York");
    expect(before.time).toBe("01:59");
    expect(before.offsetMinutes).toBe(-14 * 60);
    expect(after.time).toBe("03:00");
    expect(after.offsetMinutes).toBe(-13 * 60);
  });

  it("서머타임 끝 — 시드니 2026-04-05 03:00 에 +2시간 → +1시간", () => {
    const before = readZone(new Date("2026-04-04T15:59:00Z"), "Australia/Sydney");
    const after = readZone(new Date("2026-04-04T16:00:00Z"), "Australia/Sydney");
    expect(before.time).toBe("02:59");
    expect(before.offsetMinutes).toBe(120);
    expect(after.time).toBe("02:00");
    expect(after.offsetMinutes).toBe(60);
  });

  it("45분 시차 — 네팔 −3시간 15분", () => {
    const r = readZone(NOV, "Asia/Kathmandu");
    expect(r.time).toBe("19:46");
    expect(r.offsetMinutes).toBe(-195);
    expect(formatOffset(r, KO)).toBe("−3시간 15분");
  });

  it("도쿄 자정 직전 · 직후 — 런던은 같은 날 → 어제", () => {
    expect(readZone(new Date("2026-11-29T14:59:00Z"), "Europe/London").dayShift).toBe(0);
    expect(readZone(new Date("2026-11-29T15:00:00Z"), "Europe/London").dayShift).toBe(-1);
  });

  it("시드니 자정 직전 · 직후 — 같은 날 → 내일", () => {
    const before = readZone(new Date("2026-11-29T12:59:00Z"), "Australia/Sydney");
    const after = readZone(new Date("2026-11-29T13:00:00Z"), "Australia/Sydney");
    expect([before.time, before.dayShift]).toEqual(["23:59", 0]);
    expect([after.time, after.dayShift]).toEqual(["00:00", 1]);
  });

  it("가을 서머타임 끝 — 뉴욕 2026-11-01 02:00 에 −13시간 → −14시간", () => {
    const before = readZone(new Date("2026-11-01T05:59:00Z"), "America/New_York");
    const after = readZone(new Date("2026-11-01T06:00:00Z"), "America/New_York");
    expect([before.time, before.offsetMinutes]).toEqual(["01:59", -13 * 60]);
    expect([after.time, after.offsetMinutes]).toEqual(["01:00", -14 * 60]);
  });

  it("가을 서머타임 끝 — 런던 2026-10-25 02:00 에 −8시간 → −9시간", () => {
    const before = readZone(new Date("2026-10-25T00:59:00Z"), "Europe/London");
    const after = readZone(new Date("2026-10-25T01:00:00Z"), "Europe/London");
    expect([before.time, before.offsetMinutes]).toEqual(["01:59", -8 * 60]);
    expect([after.time, after.offsetMinutes]).toEqual(["01:00", -9 * 60]);
  });

  it("애들레이드 서머타임 — 4월 끝 +1시간 30분 → +30분, 10월 시작 +30분 → +1시간 30분", () => {
    const aprBefore = readZone(new Date("2026-04-04T16:29:00Z"), "Australia/Adelaide");
    const aprAfter = readZone(new Date("2026-04-04T16:30:00Z"), "Australia/Adelaide");
    expect([aprBefore.time, aprBefore.offsetMinutes]).toEqual(["02:59", 90]);
    expect([aprAfter.time, aprAfter.offsetMinutes]).toEqual(["02:00", 30]);
    const octBefore = readZone(new Date("2026-10-03T16:29:00Z"), "Australia/Adelaide");
    const octAfter = readZone(new Date("2026-10-03T16:30:00Z"), "Australia/Adelaide");
    expect([octBefore.time, octBefore.offsetMinutes]).toEqual(["01:59", 30]);
    expect([octAfter.time, octAfter.offsetMinutes]).toEqual(["03:00", 90]);
  });

  it("밤 경계 정각 — 21:00 밤 · 07:59 밤 · 08:00 낮", () => {
    expect(readZone(new Date("2026-11-29T12:00:00Z"), "Asia/Tokyo")).toMatchObject({ time: "21:00", isNight: true });
    expect(readZone(new Date("2026-11-29T11:59:00Z"), "Asia/Tokyo")).toMatchObject({ time: "20:59", isNight: false });
    expect(readZone(new Date("2026-11-29T22:59:00Z"), "Asia/Tokyo")).toMatchObject({ time: "07:59", isNight: true });
    expect(readZone(new Date("2026-11-29T23:00:00Z"), "Asia/Tokyo")).toMatchObject({ time: "08:00", isNight: false });
  });

  it("초는 버린다 — 59초여도 같은 분", () => {
    expect(readZone(new Date("2026-11-29T14:01:59Z"), "Asia/Tokyo").time).toBe("23:01");
  });
});

describe("WORLD_CLOCK_ZONES 순서와 새 줄", () => {
  it.each([
    ["겨울", new Date("2026-11-30T03:00:00Z")],
    ["여름", new Date("2026-07-01T03:00:00Z")],
  ])("%s — 기준(도쿄) 다음부터 동 → 서로 엄격히 내려간다", (_label, date) => {
    const offsets = WORLD_CLOCK_ZONES.map((zone) => readZone(date, zone.timeZone).offsetMinutes);
    expect(WORLD_CLOCK_ZONES).toHaveLength(12);
    // 첫 줄은 기준이라 따로 둔다(오클랜드가 도쿄보다 동쪽).
    for (let i = 2; i < offsets.length; i++) expect(offsets[i]).toBeLessThan(offsets[i - 1]);
  });

  it("인도 −210분 · 「−3시간 30분」", () => {
    const r = readZone(NOV, "Asia/Kolkata");
    expect(r.offsetMinutes).toBe(-210);
    expect(formatOffset(r, KO)).toBe("−3시간 30분");
  });

  it("오클랜드 서머타임 — 11월 +4시간, 7월 +3시간", () => {
    expect(readZone(NOV, "Pacific/Auckland").offsetMinutes).toBe(240);
    expect(readZone(new Date("2026-07-01T03:00:00Z"), "Pacific/Auckland").offsetMinutes).toBe(180);
  });

  it("하와이 −19시간 · 도쿄 15:00 이면 전날 20:00", () => {
    const r = readZone(new Date("2026-11-30T06:00:00Z"), "Pacific/Honolulu");
    expect(r).toMatchObject({ time: "20:00", offsetMinutes: -19 * 60, dayShift: -1 });
  });
});

describe("isNightHour", () => {
  it("밤 = 21:00 ~ 08:00", () => {
    expect(isNightHour(20)).toBe(false);
    expect(isNightHour(21)).toBe(true);
    expect(isNightHour(0)).toBe(true);
    expect(isNightHour(7)).toBe(true);
    expect(isNightHour(8)).toBe(false);
  });
});

describe("guestClockPlan", () => {
  it("한국 · 일본 · 모름 · 표에 없는 나라는 숨긴다", () => {
    expect(guestClockPlan("KR")).toBeNull();
    expect(guestClockPlan("JP")).toBeNull();
    expect(guestClockPlan(null)).toBeNull();
    expect(guestClockPlan("RU")).toBeNull();
  });

  it("호주는 시드니 기준, 그 밖엔 대표 시간대", () => {
    expect(guestClockPlan("AU")).toEqual({ kind: "single", timeZone: "Australia/Sydney", basisCity: "sydney" });
    expect(guestClockPlan("tw")).toEqual({ kind: "single", timeZone: "Asia/Taipei", basisCity: null });
    expect(readGuestClock(guestClockPlan("GG")!, NOV)).toMatchObject({ time: "14:01" });
  });

  it("미국 · 캐나다는 동부 · 서부 두 시각", () => {
    const us = guestClockPlan("US");
    expect(us?.kind).toBe("dual");
    expect(readGuestClock(us!, NOV)).toEqual({
      kind: "dual",
      entries: [
        { city: "newYork", time: "09:01", isNight: false },
        { city: "losAngeles", time: "06:01", isNight: true },
      ],
      isNight: false,
    });
    expect(guestClockPlan("CA")?.kind).toBe("dual");
  });

  it("한 시각 읽기 — 시드니 01:01 은 밤", () => {
    expect(readGuestClock(guestClockPlan("AU")!, NOV)).toEqual({
      kind: "single",
      time: "01:01",
      isNight: true,
      basisCity: "sydney",
    });
  });

  it("두 시각이 다 밤이면 밤", () => {
    // 도쿄 18:00 → 뉴욕 04:00 · LA 01:00
    expect(readGuestClock(guestClockPlan("US")!, new Date("2026-11-29T09:00:00Z")).isNight).toBe(true);
  });
});
