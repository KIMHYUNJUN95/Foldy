/**
 * 그날 근무 시작 기준 — **판정 한 곳**(24 「이른 출근 막기」). 출근 늦음 알림 · 내 일정 · 출근 막기가 같은 순서를 쓴다.
 *
 * 순서: ① 그날 근무 신청 시각 → ② 그날 배정 담당이 정한 그 사람 시작 → ③ 근무 조건(소속 지점 → 회사, 팀 종류) → ④ 09:00.
 * ③ · ④ 는 `resolveFirstStart`(work-conditions)가 정한다. 순수 모듈 — 시계 · DB 를 읽지 않는다(읽기는 `attendance-first-start-server`).
 */
import { resolveFirstStart, type WorkConditions, type TeamKind } from "@/lib/work-conditions";

/** 기준 시각이 어디서 왔는지 — `attendance_sessions.first_start_source` 에 그대로 저장한다. */
export const DAY_START_SOURCES = ["application", "assignment", "work_conditions", "default"] as const;
export type DayStartSource = (typeof DAY_START_SOURCES)[number];
export type DayStart = { minutes: number; source: DayStartSource };

export function isDayStartSource(value: unknown): value is DayStartSource {
  return DAY_START_SOURCES.includes(value as DayStartSource);
}

export type DayStartInputs = {
  /** ① 그날 신청 시각(분). 없으면 null. */
  applicationMinutes: number | null | undefined;
  /** ② 그날 배정 담당이 정한 그 사람 시작(분). 없으면 null. */
  personMinutes: number | null | undefined;
};

/** 순서의 뼈대 — 신청이 있으면 신청, 없으면 나머지 단계(`rest`)에 배정 담당 값을 넘긴다. */
export function resolveDayStartWith<T>(input: DayStartInputs, fromApplication: (minutes: number) => T, rest: (personMinutes: number | null) => T): T {
  if (input.applicationMinutes !== null && input.applicationMinutes !== undefined) return fromApplication(input.applicationMinutes);
  return rest(input.personMinutes ?? null);
}

export function resolveDayStart(
  input: DayStartInputs & { teamKind: TeamKind | null; homeSiteId: string | null; conditions: WorkConditions },
): DayStart {
  return resolveDayStartWith<DayStart>(
    input,
    (minutes) => ({ minutes, source: "application" }),
    (personMinutes) => {
      const found = resolveFirstStart({ conditions: input.conditions, homeSiteId: input.homeSiteId, personMinutes, teamKind: input.teamKind });
      const source: DayStartSource = found.source === "person" ? "assignment" : found.source === "default" ? "default" : "work_conditions";
      return { minutes: found.minutes, source };
    },
  );
}

/** ① 그날 신청 시각 — 취소한 신청은 없는 것과 같다. */
export function applicationStartOf(application: { startMinutes: number | null; cancelledAt: string | null } | null | undefined): number | null {
  return application && !application.cancelledAt ? application.startMinutes : null;
}

/**
 * ② 배정 담당을 정하는 줄 — 키(사람 · 날짜)마다 **가장 먼저 만든 배정**, 만든 시각이 같으면 id 순. 이 줄의 만든 사람이 담당이다
 * (비어 있어도 다음 줄로 넘어가지 않는다). 예약이 바뀌어 청소 목록에서 빠진 배정(유령)도 넣고 부른다 — 출근 막기 · 늦음 알림 · 내 일정이 같다.
 */
export function firstAssignments<T>(rows: readonly T[], read: (row: T) => { key: string; createdAt: string; id: string }): Map<string, T> {
  const first = new Map<string, { row: T; createdAt: string; id: string }>();
  for (const row of rows) {
    const { createdAt, id, key } = read(row);
    const prev = first.get(key);
    if (!prev || createdAt < prev.createdAt || (createdAt === prev.createdAt && id < prev.id)) first.set(key, { createdAt, id, row });
  }
  return new Map([...first].map(([key, value]) => [key, value.row]));
}

export type DayStartMaps = {
  applicationStart: ReadonlyMap<string, number>;
  /** 배정 담당 = 그날 그 사람의 첫 배정을 넣은 사람. */
  ownerOf: ReadonlyMap<string, string | null>;
  /** 키 `담당|사람`. */
  ownerProfileStart: ReadonlyMap<string, number>;
};

/** 하루치 지도에서 한 사람의 ① · ② 값을 꺼낸다. */
export function pickDayStartInputs(userId: string, maps: DayStartMaps): { applicationMinutes: number | null; personMinutes: number | null } {
  const owner = maps.ownerOf.get(userId);
  return {
    applicationMinutes: maps.applicationStart.get(userId) ?? null,
    personMinutes: owner ? (maps.ownerProfileStart.get(`${owner}|${userId}`) ?? null) : null,
  };
}

/** 회사 설정(`attendance_org_settings`). 줄이 없으면 꺼짐. */
export type EarlyClockInSettings = { enabled: boolean; openMinutes: number; graceMinutes: number };
export const DEFAULT_EARLY_CLOCK_IN_SETTINGS: EarlyClockInSettings = { enabled: false, graceMinutes: 0, openMinutes: 1 };
/** DB check 와 같은 범위. */
export const EARLY_CLOCK_IN_OPEN_MINUTES_MAX = 60;
export const LATE_GRACE_MINUTES_MAX = 120;

/** 출근이 열리는 시각(분) = 기준 − 몇 분 전. 00:00 보다 앞으로 가지 않는다. */
export function clockInOpensAt(startMinutes: number, openMinutes: number): number {
  return Math.max(0, startMinutes - openMinutes);
}

/** 지금 **분**이 여는 시각보다 앞인가(초는 보지 않는다 — 08:59:00 부터 열린다). */
export function isTooEarlyToClockIn(nowMinutes: number, startMinutes: number, openMinutes: number): boolean {
  return nowMinutes < clockInOpensAt(startMinutes, openMinutes);
}

/** 늦은 분 — 봐주는 시간까지는 0, 넘으면 기준부터 센 전체 분. */
export function lateByMinutes(clockInMinutes: number, startMinutes: number, graceMinutes: number): number {
  const late = clockInMinutes - startMinutes;
  return late >= 1 && late > graceMinutes ? late : 0;
}

/** 기준보다 몇 분 이른가 — 이르지 않으면 0. */
export function earlyByMinutes(clockInMinutes: number, startMinutes: number): number {
  return Math.max(0, startMinutes - clockInMinutes);
}

/** 근태 시계(날짜 · 분)를 그 근무일의 분으로 — 전날이면 음수, 다음 날이면 1440 이상. */
export function minutesOnDay(dayKey: string, clock: { date: string; minutes: number }): number {
  const days = Math.round((Date.parse(`${clock.date}T00:00:00Z`) - Date.parse(`${dayKey}T00:00:00Z`)) / 86_400_000);
  return days * 1440 + clock.minutes;
}

/** 분 → `HH:MM`. */
export function dayMinutesLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** 출근할 때 함께 저장해 둔 기준 — 두 칸이 모두 있어야 쓴다(옛 줄 · 칸이 없는 DB · 모르는 출처는 null). */
export function storedDayStart(row: { first_start_minutes?: number | null; first_start_source?: string | null }): DayStart | null {
  const minutes = row.first_start_minutes;
  const source = row.first_start_source;
  return typeof minutes === "number" && isDayStartSource(source) ? { minutes, source } : null;
}

/** 여는 시각(분)의 절대 시각 — 지금 순간과 같은 시계의 지금 분에서 센다(시간대를 여기서 다시 계산하지 않는다). */
export function clockOpensAtIso(now: Date, nowMinutes: number, opensAtMinutes: number): string {
  const minuteStart = Math.floor(now.getTime() / 60_000) * 60_000;
  return new Date(minuteStart + (opensAtMinutes - nowMinutes) * 60_000).toISOString();
}
