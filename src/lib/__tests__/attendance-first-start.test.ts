// 이른 출근 막기 — 순수 판정(24 「이른 출근 막기」).
import { describe, expect, it } from "vitest";
import {
  applicationStartOf,
  clockOpensAtIso,
  firstAssignments,
  storedDayStart,
  clockInOpensAt,
  DEFAULT_EARLY_CLOCK_IN_SETTINGS,
  earlyByMinutes,
  isTooEarlyToClockIn,
  lateByMinutes,
  minutesOnDay,
  pickDayStartInputs,
  resolveDayStart,
} from "@/lib/attendance-first-start";

const conditions = { company: { field: 525 }, sites: { s1: { field: 510 } } };
const base = { applicationMinutes: null, personMinutes: null, teamKind: "field" as const, homeSiteId: "s1", conditions };

describe("그날 기준 시각 — 순서와 출처", () => {
  it("신청이 모두보다 먼저", () => {
    expect(resolveDayStart({ ...base, applicationMinutes: 600, personMinutes: 480 })).toEqual({ minutes: 600, source: "application" });
  });
  it("배정 담당이 정한 사람별 시각이 근무 조건보다 먼저", () => {
    expect(resolveDayStart({ ...base, personMinutes: 480 })).toEqual({ minutes: 480, source: "assignment" });
  });
  it("근무 조건 — 지점 · 회사 모두 work_conditions", () => {
    expect(resolveDayStart(base)).toEqual({ minutes: 510, source: "work_conditions" });
    expect(resolveDayStart({ ...base, homeSiteId: null })).toEqual({ minutes: 525, source: "work_conditions" });
  });
  it("근무 조건이 없으면 09:00", () => {
    expect(resolveDayStart({ ...base, conditions: { company: {}, sites: {} } })).toEqual({ minutes: 540, source: "default" });
    expect(resolveDayStart({ ...base, teamKind: null })).toEqual({ minutes: 540, source: "default" });
  });
  it("0시 신청도 값이다(빈 값으로 보지 않는다)", () => {
    expect(resolveDayStart({ ...base, applicationMinutes: 0 })).toEqual({ minutes: 0, source: "application" });
  });
  it("담당이 없으면(created_by 없음) 사람별 값을 보지 않는다", () => {
    const maps = { applicationStart: new Map<string, number>(), ownerOf: new Map([["a", null]]), ownerProfileStart: new Map([["null|a", 400]]) };
    expect(pickDayStartInputs("a", maps)).toEqual({ applicationMinutes: null, personMinutes: null });
  });
});

describe("여는 시각 · 아직 이른지", () => {
  it("기본값 — 꺼짐 · 1분 · 0분", () => {
    expect(DEFAULT_EARLY_CLOCK_IN_SETTINGS).toEqual({ enabled: false, openMinutes: 1, graceMinutes: 0 });
  });
  it("09:00 · 1분 전 — 08:58 은 막고 08:59 부터 연다", () => {
    expect(clockInOpensAt(540, 1)).toBe(539);
    expect(isTooEarlyToClockIn(538, 540, 1)).toBe(true);
    expect(isTooEarlyToClockIn(539, 540, 1)).toBe(false);
    expect(isTooEarlyToClockIn(540, 540, 1)).toBe(false);
    expect(isTooEarlyToClockIn(539, 540, 0)).toBe(true);
  });
  it("여는 시각은 00:00 보다 앞으로 가지 않는다", () => {
    expect(clockInOpensAt(20, 60)).toBe(0);
  });
});

describe("늦은 분 · 이른 분", () => {
  it("1분부터 늦음, 같은 분은 아니다", () => {
    expect(lateByMinutes(540, 540, 0)).toBe(0);
    expect(lateByMinutes(541, 540, 0)).toBe(1);
  });
  it("봐주는 시간까지는 0, 넘으면 기준부터 전체 분", () => {
    expect(lateByMinutes(545, 540, 5)).toBe(0);
    expect(lateByMinutes(546, 540, 5)).toBe(6);
  });
  it("기준보다 이르면 그 차이, 아니면 0", () => {
    expect(earlyByMinutes(513, 540)).toBe(27);
    expect(earlyByMinutes(540, 540)).toBe(0);
    expect(earlyByMinutes(600, 540)).toBe(0);
  });
  it("다른 날 시각은 그 근무일 기준 분으로 옮긴다", () => {
    expect(minutesOnDay("2026-12-17", { date: "2026-12-17", minutes: 10 })).toBe(10);
    expect(minutesOnDay("2026-12-17", { date: "2026-12-16", minutes: 1430 })).toBe(-10);
    expect(minutesOnDay("2026-12-17", { date: "2026-12-18", minutes: 10 })).toBe(1450);
  });
});

describe("저장된 기준 · 여는 절대 시각", () => {
  it("두 칸이 모두 있어야 저장된 기준으로 본다", () => {
    expect(storedDayStart({ first_start_minutes: 540, first_start_source: "default" })).toEqual({ minutes: 540, source: "default" });
    expect(storedDayStart({ first_start_minutes: 0, first_start_source: "application" })).toEqual({ minutes: 0, source: "application" });
    expect(storedDayStart({ first_start_minutes: null, first_start_source: null })).toBeNull();
    expect(storedDayStart({ first_start_minutes: 540, first_start_source: "person" })).toBeNull();
    // 새 칸이 아직 없는 DB 의 줄
    expect(storedDayStart({})).toBeNull();
  });

  it("여는 시각은 지금 분을 내림한 뒤 남은 분만큼 뒤", () => {
    expect(clockOpensAtIso(new Date("2026-12-16T23:57:41.500Z"), 8 * 60 + 57, 8 * 60 + 59)).toBe("2026-12-16T23:59:00.000Z");
    expect(clockOpensAtIso(new Date("2026-12-17T00:10:30Z"), 9 * 60 + 10, 8 * 60 + 59)).toBe("2026-12-16T23:59:00.000Z");
  });
});

describe("공용 판정 — 신청 시각 · 배정 담당", () => {
  it("취소한 신청은 없는 것과 같다", () => {
    expect(applicationStartOf({ cancelledAt: null, startMinutes: 420 })).toBe(420);
    expect(applicationStartOf({ cancelledAt: "2026-12-16T00:00:00Z", startMinutes: 420 })).toBeNull();
    expect(applicationStartOf(undefined)).toBeNull();
  });

  it("키마다 가장 먼저 만든 줄, 같은 시각이면 id 순 — 읽은 순서와 상관없고 담당이 비어도 그 줄이다", () => {
    const rows = [
      { by: "late", createdAt: "2026-12-02T00:00:00.5+00:00", id: "0", key: "a" },
      { by: "tie", createdAt: "2026-12-02T00:00:00+00:00", id: "2", key: "a" },
      { by: null, createdAt: "2026-12-02T00:00:00+00:00", id: "1", key: "a" },
      { by: "b", createdAt: "2026-12-03T00:00:00+00:00", id: "3", key: "b" },
    ];
    for (const list of [rows, [...rows].reverse()]) {
      const first = firstAssignments(list, (row) => row);
      expect([first.get("a")?.by, first.get("b")?.by]).toEqual([null, "b"]);
    }
  });
});
