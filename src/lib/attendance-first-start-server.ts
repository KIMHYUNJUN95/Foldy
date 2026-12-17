import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  applicationStartOf,
  clockInOpensAt,
  clockOpensAtIso,
  DEFAULT_EARLY_CLOCK_IN_SETTINGS,
  earlyByMinutes,
  firstAssignments,
  isTooEarlyToClockIn,
  lateByMinutes,
  minutesOnDay,
  pickDayStartInputs,
  resolveDayStart,
  storedDayStart,
  type DayStart,
  type DayStartSource,
  type EarlyClockInSettings,
} from "@/lib/attendance-first-start";
import { attendanceOperatingClock } from "@/lib/attendance-operating-date";
import { timeToMinutes } from "@/lib/cleaning-assign/day-state";
import { NO_MEMBER_CONTEXT, type MemberWorkContext } from "@/lib/work-conditions";
import { loadMemberWorkContexts, loadWorkConditions } from "@/lib/work-conditions-server";
import type { Database } from "@/types/database";

/**
 * 이른 출근 막기 — 읽기 층(24). 순서 판정은 `attendance-first-start`, 여기는 회사 안에서만 읽는다.
 * 읽기 실패는 **던진다**. 출근을 허용할지(scan) · 화면을 비울지(홈 · 명단 · 정정)는 부르는 쪽이 정한다.
 */
type Service = SupabaseClient<Database>;

const PAGE_SIZE = 1000;
/** `in (…)` 한 번에 넣는 사람 수 — 주소 길이 상한. */
const USER_CHUNK = 100;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** 1,000줄 상한을 넘어 끝까지 읽는다. 정렬은 부르는 쪽이 유일하게 정해 준다. */
async function readAll<T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${what}: ${error.message}`);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE_SIZE) return out;
  }
}

/** 회사 설정. 줄이 없으면 꺼짐 · 1분 · 0분. */
export async function loadEarlyClockInSettings(service: Service, organizationId: string): Promise<EarlyClockInSettings> {
  const { data, error } = await service
    .from("attendance_org_settings")
    .select("early_clock_in_block_enabled, early_clock_in_open_minutes, late_grace_minutes")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`attendance_org_settings: ${error.message}`);
  if (!data) return DEFAULT_EARLY_CLOCK_IN_SETTINGS;
  return { enabled: data.early_clock_in_block_enabled, graceMinutes: data.late_grace_minutes, openMinutes: data.early_clock_in_open_minutes };
}

export type DayStartPair = { userId: string; date: string };
export const dayStartKey = ({ userId, date }: DayStartPair): string => `${date}|${userId}`;

async function loadContexts(service: Service, organizationId: string, userIds: readonly string[]): Promise<Map<string, MemberWorkContext>> {
  const parts = await Promise.all(chunks(userIds, USER_CHUNK).map((ids) => loadMemberWorkContexts(service, organizationId, ids)));
  return new Map(parts.flatMap((part) => [...part]));
}

/**
 * 여러 (사람, 날짜)의 기준 — 결과 키는 `dayStartKey`. 읽기는 쌍마다가 아니라 사람 100명 묶음마다 한 번.
 * 배정 담당 · 취소한 신청은 공용 판정(`firstAssignments` · `applicationStartOf`)이 정한다.
 */
export async function loadDayStartsForPairs(service: Service, organizationId: string, pairs: readonly DayStartPair[]): Promise<Map<string, DayStart>> {
  const out = new Map<string, DayStart>();
  if (pairs.length === 0) return out;
  const userIds = [...new Set(pairs.map((pair) => pair.userId))];
  const dates = [...new Set(pairs.map((pair) => pair.date))];
  const groups = chunks(userIds, USER_CHUNK);
  const eachGroup = async <T>(read: (ids: string[]) => Promise<T[]>): Promise<T[]> => (await Promise.all(groups.map(read))).flat();

  const [applications, assignments, conditions, contexts] = await Promise.all([
    eachGroup((ids) =>
      readAll("cleaning_shift_applications", (from, to) =>
        service.from("cleaning_shift_applications").select("user_id, work_date, start_time, cancelled_at")
          .eq("organization_id", organizationId).in("user_id", ids).in("work_date", dates).order("user_id").order("work_date").range(from, to)),
    ),
    eachGroup((ids) =>
      readAll("cleaning_assignments", (from, to) =>
        service.from("cleaning_assignments").select("id, user_id, work_date, created_by, created_at")
          .eq("organization_id", organizationId).in("user_id", ids).in("work_date", dates).order("created_at").order("id").range(from, to)),
    ),
    loadWorkConditions(service, organizationId),
    loadContexts(service, organizationId, userIds),
  ]);

  const applicationStart = new Map<string, number>();
  for (const row of applications) {
    const minutes = applicationStartOf({ cancelledAt: row.cancelled_at, startMinutes: timeToMinutes(row.start_time) });
    if (minutes !== null) applicationStart.set(dayStartKey({ date: row.work_date, userId: row.user_id }), minutes);
  }
  const firstRows = firstAssignments(assignments, (row) => ({ createdAt: row.created_at, id: row.id, key: dayStartKey({ date: row.work_date, userId: row.user_id }) }));
  const ownerOf = new Map([...firstRows].map(([key, row]) => [key, row.created_by]));
  const owners = [...new Set([...ownerOf.values()].filter((id): id is string => Boolean(id)))];
  const ownerProfileStart = new Map<string, number>();
  if (owners.length > 0) {
    const profiles = (await Promise.all(chunks(owners, USER_CHUNK).map((ownerIds) =>
      eachGroup((ids) =>
        readAll("cleaning_staff_profiles", (from, to) =>
          service.from("cleaning_staff_profiles").select("owner_id, user_id, default_start_time")
            .eq("organization_id", organizationId).in("owner_id", ownerIds).in("user_id", ids).order("owner_id").order("user_id").range(from, to)),
      ),
    ))).flat();
    for (const row of profiles) {
      const minutes = timeToMinutes(row.default_start_time);
      if (minutes !== null) ownerProfileStart.set(`${row.owner_id}|${row.user_id}`, minutes);
    }
  }

  for (const pair of pairs) {
    const key = dayStartKey(pair);
    const owner = ownerOf.get(key) ?? null;
    const inputs = pickDayStartInputs(pair.userId, {
      applicationStart: new Map(applicationStart.has(key) ? [[pair.userId, applicationStart.get(key)!]] : []),
      ownerOf: new Map([[pair.userId, owner]]),
      ownerProfileStart,
    });
    out.set(key, resolveDayStart({ ...inputs, ...(contexts.get(pair.userId) ?? NO_MEMBER_CONTEXT), conditions }));
  }
  return out;
}

/** 여러 사람 × 한 날짜 — 결과 키는 사람 id. */
export async function loadDayStarts(service: Service, organizationId: string, date: string, userIds: readonly string[]): Promise<Map<string, DayStart>> {
  const found = await loadDayStartsForPairs(service, organizationId, userIds.map((userId) => ({ date, userId })));
  return new Map([...new Set(userIds)].map((userId) => [userId, found.get(dayStartKey({ date, userId }))!]));
}

/** 한 사람 한 날짜. */
export async function loadDayStart(service: Service, organizationId: string, userId: string, date: string): Promise<DayStart> {
  return (await loadDayStarts(service, organizationId, date, [userId])).get(userId)!;
}

export type DefaultStartMember = { userId: string; name: string; startMinutes: number };

/**
 * 근무 조건이 비어 09:00(default)으로 막히는 **재직자** — 설정 화면 안내용. 날마다 바뀌는 신청 · 배정은 보지 않는다.
 * 이름순.
 */
export async function loadDefaultStartMembers(service: Service, organizationId: string): Promise<DefaultStartMember[]> {
  const members = await readAll("memberships", (from, to) =>
    service.from("memberships").select("user_id").eq("organization_id", organizationId).eq("status", "active").order("user_id").range(from, to));
  const userIds = [...new Set(members.map((row) => row.user_id))];
  if (userIds.length === 0) return [];
  const [conditions, contexts] = await Promise.all([loadWorkConditions(service, organizationId), loadContexts(service, organizationId, userIds)]);
  const starts = new Map<string, number>();
  for (const userId of userIds) {
    const start = resolveDayStart({ applicationMinutes: null, personMinutes: null, ...(contexts.get(userId) ?? NO_MEMBER_CONTEXT), conditions });
    if (start.source === "default") starts.set(userId, start.minutes);
  }
  const names = (await Promise.all(chunks([...starts.keys()], USER_CHUNK).map(async (ids) => {
    const { data, error } = await service.from("profiles").select("id, name").in("id", ids);
    if (error) throw new Error(`profiles: ${error.message}`);
    return data ?? [];
  }))).flat();
  const nameOf = new Map(names.map((row) => [row.id, row.name]));
  return [...starts]
    .map(([userId, startMinutes]) => ({ name: nameOf.get(userId) ?? "", startMinutes, userId }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));
}

export type MobileClockInGate = {
  /** 근태 운영일(YYYY-MM-DD). */
  date: string;
  /** 서버 지금 — 화면은 기기 시계 대신 이 값과의 차이로 센다. */
  nowIso: string;
  opensAtIso: string;
  startMinutes: number;
  source: DayStartSource;
  openMinutes: number;
  graceMinutes: number;
  /** 오늘 첫 근무(무효 제외). 출근 전이면 null. 늦은 분 0 = 제시간. */
  firstShift: { sessionId: string; startMinutes: number; source: DayStartSource; lateMinutes: number } | null;
};

/** 그날 그 사람의 첫 근무(무효 제외, 출근 시각이 가장 이른 것). 출근 막기 · 모바일 홈이 같이 쓴다. 읽기 실패는 던진다. */
async function loadFirstShift(service: Service, organizationId: string, userId: string, date: string) {
  const { data, error } = await service.from("attendance_sessions").select("id, clock_in_at, first_start_minutes, first_start_source")
    .eq("organization_id", organizationId).eq("user_id", userId).eq("operating_date", date).is("invalidated_at", null).not("clock_in_at", "is", null)
    .order("clock_in_at").order("id").limit(1).maybeSingle();
  if (error) throw new Error(`attendance_sessions: ${error.message}`);
  return data?.clock_in_at ? { ...data, clock_in_at: data.clock_in_at } : null;
}

/** 모바일 홈 — 꺼진 회사는 null(설정 한 번만 읽음). 읽기 실패도 null(홈을 막지 않는다) + 로그. */
export async function loadMobileClockInGate(service: Service, organizationId: string, userId: string, now: Date = new Date()): Promise<MobileClockInGate | null> {
  try {
    const settings = await loadEarlyClockInSettings(service, organizationId);
    if (!settings.enabled) return null;
    const clock = await attendanceOperatingClock(organizationId, now);
    const [start, first] = await Promise.all([
      loadDayStart(service, organizationId, userId, clock.date),
      loadFirstShift(service, organizationId, userId, clock.date),
    ]);
    let firstShift: MobileClockInGate["firstShift"] = null;
    if (first) {
      const base = storedDayStart(first) ?? start;
      const clockIn = minutesOnDay(clock.date, await attendanceOperatingClock(organizationId, new Date(first.clock_in_at)));
      firstShift = { lateMinutes: lateByMinutes(clockIn, base.minutes, settings.graceMinutes), sessionId: first.id, source: base.source, startMinutes: base.minutes };
    }
    return {
      date: clock.date,
      firstShift,
      graceMinutes: settings.graceMinutes,
      nowIso: now.toISOString(),
      openMinutes: settings.openMinutes,
      opensAtIso: clockOpensAtIso(now, clock.minutes, clockInOpensAt(start.minutes, settings.openMinutes)),
      source: start.source,
      startMinutes: start.minutes,
    };
  } catch (error) {
    logReadFailure("mobile gate", organizationId, error);
    return null;
  }
}

function logReadFailure(what: string, organizationId: string, error: unknown): void {
  console.error(`[early-clock-in] ${what} read failed`, { message: error instanceof Error ? error.message : "unknown", organizationId });
}

export type RosterStart = { startMinutes: number; source: DayStartSource; lateMinutes: number };
type RosterSession = { id: string; user_id: string; clock_in_at: string | null; invalidated_at: string | null };

/** 명단용 회사 설정 — 다른 조회와 함께 읽는다. 실패는 로그를 남기고 null(명단은 그대로 보인다). */
export async function readRosterSettings(service: Service, organizationId: string): Promise<EarlyClockInSettings | null> {
  try {
    return await loadEarlyClockInSettings(service, organizationId);
  } catch (error) {
    logReadFailure("roster", organizationId, error);
    return null;
  }
}

/**
 * 명단 — 그날 각 사람의 **첫 근무**(무효 제외)에만 기준 · 늦은 분. 키는 세션 id.
 * 저장된 기준 → 없으면 오늘만 지금 기준 → 지난날은 없음. 꺼진 회사 · 읽기 실패는 빈 지도(명단은 그대로 보인다).
 * `settings` 는 부르는 쪽이 앞 조회와 함께 읽어 준다(`readRosterSettings`) — 꺼진 회사는 여기서 아무것도 읽지 않는다.
 */
export async function loadRosterStarts(
  service: Service,
  organizationId: string,
  operatingDate: string,
  sessions: readonly RosterSession[],
  settings: EarlyClockInSettings | null,
  now: Date = new Date(),
): Promise<Map<string, RosterStart>> {
  const out = new Map<string, RosterStart>();
  if (!settings?.enabled) return out;
  const firstOf = new Map<string, { id: string; userId: string; clockInAt: string }>();
  for (const row of sessions) {
    if (row.invalidated_at || !row.clock_in_at) continue;
    const prev = firstOf.get(row.user_id);
    if (!prev || Date.parse(row.clock_in_at) < Date.parse(prev.clockInAt)) firstOf.set(row.user_id, { clockInAt: row.clock_in_at, id: row.id, userId: row.user_id });
  }
  if (firstOf.size === 0) return out;
  try {
    const [storedRows, today] = await Promise.all([
      readAll("attendance_sessions", (from, to) =>
        service.from("attendance_sessions").select("id, first_start_minutes, first_start_source")
          .eq("organization_id", organizationId).eq("operating_date", operatingDate).order("id").range(from, to)),
      attendanceOperatingClock(organizationId, now),
    ]);
    const storedOf = new Map(storedRows.map((row) => [row.id, storedDayStart(row)]));
    const firsts = [...firstOf.values()];
    const missing = today.date === operatingDate ? firsts.filter((first) => !storedOf.get(first.id)).map((first) => first.userId) : [];
    const live = await loadDayStarts(service, organizationId, operatingDate, missing);
    for (const first of firsts) {
      const start = storedOf.get(first.id) ?? live.get(first.userId);
      if (!start) continue;
      const clockIn = minutesOnDay(operatingDate, await attendanceOperatingClock(organizationId, new Date(first.clockInAt)));
      out.set(first.id, { lateMinutes: lateByMinutes(clockIn, start.minutes, settings.graceMinutes), source: start.source, startMinutes: start.minutes });
    }
    return out;
  } catch (error) {
    logReadFailure("roster", organizationId, error);
    return new Map();
  }
}

export type CorrectionStart = { startMinutes: number; source: DayStartSource; earlyMinutes: number };
export type CorrectionStartInput = {
  /** 정정 요청 id — 결과 키. */
  id: string;
  userId: string;
  /** 그 근무의 운영일. 모르면 null(결과 없음). */
  date: string | null;
  desiredClockInAt: string | null;
  /** 연결된 근무의 지금 출근 시각. 근무가 없는 요청은 null. */
  recordedClockInAt: string | null;
  /** 연결된 근무에 저장된 기준. */
  stored: DayStart | null;
};

const minuteOf = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
/** 퇴근만 고친 요청도 폼이 원래 출근(분까지)을 함께 보낸다 — 기록과 분까지 같으면 출근을 바꾸는 요청이 아니다. */
const changesClockIn = (desired: string, recorded: string | null) => !recorded || minuteOf(desired) !== minuteOf(recorded);

/** 관리자 정정 목록 — 출근 시각을 바꾸는 요청에만 기준 · 이른 분. 꺼진 회사 · 읽기 실패는 빈 지도. */
export async function loadCorrectionStarts(service: Service, organizationId: string, items: readonly CorrectionStartInput[]): Promise<Map<string, CorrectionStart>> {
  const out = new Map<string, CorrectionStart>();
  const targets = items.flatMap((item) => (item.date && item.desiredClockInAt && changesClockIn(item.desiredClockInAt, item.recordedClockInAt) ? [{ ...item, date: item.date, desiredClockInAt: item.desiredClockInAt }] : []));
  if (targets.length === 0) return out;
  try {
    if (!(await loadEarlyClockInSettings(service, organizationId)).enabled) return out;
    const live = await loadDayStartsForPairs(service, organizationId, targets.filter((item) => !item.stored));
    for (const item of targets) {
      const start = item.stored ?? live.get(dayStartKey(item));
      if (!start) continue;
      const desired = minutesOnDay(item.date, await attendanceOperatingClock(organizationId, new Date(item.desiredClockInAt)));
      out.set(item.id, { earlyMinutes: earlyByMinutes(desired, start.minutes), source: start.source, startMinutes: start.minutes });
    }
    return out;
  } catch (error) {
    logReadFailure("corrections", organizationId, error);
    return new Map();
  }
}

export type ClockInGateResult =
  /** 꺼짐 · 읽기 실패 — 막지 않고 기준도 저장하지 않는다. */
  | { kind: "off" }
  | { kind: "open"; start: DayStart }
  | { kind: "too_early"; start: DayStart; opensAtMinutes: number; opensAtIso: string; minutesLeft: number };

/**
 * 출근 순간의 판정. 꺼진 회사는 설정 한 번만 읽는다. 읽기 실패는 **허용** — 우리 쪽 문제로 일을 못 시작하게 하지 않는다(24).
 * 그날 첫 근무가 이미 있으면 다시 출근할 때 막지 않는다(2026-12-17 결정) — 이를 때만 읽는다. 기준은 다른 근무처럼 `start` 로 저장한다.
 * `clock` 은 같은 `now` 로 만든 근태 시계.
 */
export async function checkClockInGate(service: Service, organizationId: string, userId: string, now: Date, clock: { date: string; minutes: number }): Promise<ClockInGateResult> {
  try {
    const settings = await loadEarlyClockInSettings(service, organizationId);
    if (!settings.enabled) return { kind: "off" };
    const start = await loadDayStart(service, organizationId, userId, clock.date);
    if (!isTooEarlyToClockIn(clock.minutes, start.minutes, settings.openMinutes)) return { kind: "open", start };
    if (await loadFirstShift(service, organizationId, userId, clock.date)) return { kind: "open", start };
    const opensAtMinutes = clockInOpensAt(start.minutes, settings.openMinutes);
    return { kind: "too_early", minutesLeft: opensAtMinutes - clock.minutes, opensAtIso: clockOpensAtIso(now, clock.minutes, opensAtMinutes), opensAtMinutes, start };
  } catch (error) {
    logReadFailure("clock-in", organizationId, error);
    return { kind: "off" };
  }
}
