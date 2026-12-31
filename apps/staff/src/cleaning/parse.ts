// 「오늘 내 방」 응답 읽기 — 구역마다 따로 본다. 모양이 틀린 구역 · 모르는 `status` 는 `error` 다(「배정 없음」 · 「대기」로 바꾸지 않는다 — 계약의 약속).
import type { AppCleaningLive, AppCleaningRefusal, AppMyRoom, AppMyRoomSession, AppMyRoomsDay, AppMyRoomsStale, AppMyRoomsSuccess } from '../core/contract';
import { all, isCount, record, section, text, timeOrNull } from '../home/parse';
import { liveOf } from './boardParse';

/** `live` — 서버가 준 실시간 주제. 없거나(옛 서버) 모양이 틀리면 null — 앱이 같은 이름을 만든다(`store.ts` 의 `listen`). */
export type MyRoomsData = Omit<AppMyRoomsSuccess, 'ok' | 'live'> & { live: AppCleaningLive | null };
export type DayState = AppMyRoomsDay['state'];

const DAY_STATES = ['assigned', 'waiting', 'none', 'worked', 'free', 'past'] as const satisfies readonly DayState[];
const ROOM_STATUS = ['pending', 'progress', 'done'] as const satisfies readonly AppMyRoom['status'][];
const TASKS = ['checkout', 'simple', 'long_stay'] as const satisfies readonly AppMyRoom['taskKey'][];
const SKIPS = ['booking', 'held', 'resolved'] as const satisfies readonly NonNullable<AppMyRoom['skipReason']>[];
const REFUSALS = [
  'not_allowed',
  'invalid_selection',
  'already_processed_today',
  'already_active',
  'start_failed',
  'room_held',
  'room_resolved',
  'active_not_found',
  'complete_failed',
  'undo_failed',
  'close_failed',
  'state_changed',
] as const satisfies readonly AppCleaningRefusal[];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const oneOf = <T extends string>(known: readonly T[], value: unknown): T | null => known.find((item) => item === value) ?? null;
const names = (value: unknown): string[] | null => (Array.isArray(value) && value.every((item) => typeof item === 'string' && item) ? (value as string[]) : null);

/** 기록이 없으면 null, 모양이 틀리면 `false` — 틀린 기록으로 단추(끝내기)를 그리지 않게 방 전체를 못 읽은 것으로 한다. */
function sessionOf(value: unknown): AppMyRoomSession | null | false {
  if (value === null || value === undefined) return null;
  const source = record(value);
  const startedAt = timeOrNull(source?.startedAt);
  if (!source || !text(source.id) || !startedAt || typeof source.mine !== 'boolean') return false;
  if (source.status !== 'in_progress' && source.status !== 'completed') return false;
  const duration = source.durationSeconds;
  return {
    id: text(source.id),
    status: source.status,
    mine: source.mine,
    startedAt,
    startedTimeLabel: text(source.startedTimeLabel),
    completedAt: timeOrNull(source.completedAt),
    durationSeconds: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : null,
  };
}

function roomOf(source: Record<string, unknown>): AppMyRoom | null {
  const status = oneOf(ROOM_STATUS, source.status);
  const taskKey = oneOf(TASKS, source.taskKey);
  const skipReason = source.skipReason === null ? null : oneOf(SKIPS, source.skipReason);
  const session = sessionOf(source.session);
  const mates = all(source.mates, (row) => {
    const state = row.state === null ? null : oneOf(['progress', 'done'] as const, row.state);
    return text(row.name) && (row.state === null || state) ? { name: text(row.name), trainee: row.trainee === true, state } : null;
  });
  if (!text(source.roomKey) || !text(source.startLabel) || !text(source.roomName) || !status || !taskKey || session === false || !mates) return null;
  // 모르는 까닭을 「청소할 방」으로 그리면 시작 단추가 생긴다 — 방을 못 읽은 것으로 한다.
  if (source.skipReason !== null && !skipReason) return null;
  return {
    roomKey: text(source.roomKey),
    startLabel: text(source.startLabel),
    roomName: text(source.roomName),
    buildingLabel: text(source.buildingLabel),
    status,
    taskKey,
    skipReason,
    checkInText: text(source.checkInText),
    note: text(source.note) || null,
    bigRoom: source.bigRoom === true,
    // 여는 곳(`useOpenOutside`)이 주소를 다시 본다 — 여기서는 https 만 남긴다.
    mapsUrl: text(source.mapsUrl).startsWith('https://') ? text(source.mapsUrl) : null,
    mates,
    session,
  };
}

function dayOf(value: unknown): AppMyRoomsDay | null {
  const source = record(value);
  const state = oneOf(DAY_STATES, source?.state);
  const tomorrow = record(source?.tomorrow);
  const tomorrowState = oneOf(DAY_STATES, tomorrow?.state);
  if (!source || !state || typeof source.cancelled !== 'boolean' || !tomorrow || !tomorrowState || !isCount(tomorrow.rooms)) return null;
  const rooms = all(source.rooms, roomOf);
  const mates = all(source.mates, (row) => {
    const roomNames = names(row.roomNames);
    return text(row.name) && roomNames ? { name: text(row.name), roomNames } : null;
  });
  const changedLastNight = all(source.changedLastNight, (row) => {
    const roomNames = names(row.roomNames);
    return text(row.at) && roomNames ? { at: text(row.at), timeLabel: text(row.timeLabel), roomNames } : null;
  });
  if (!rooms || !mates || !changedLastNight) return null;
  // 같은 방 키가 두 번 오면 줄의 키 · 시작 잠금이 섞인다.
  if (new Set(rooms.map((room) => room.roomKey)).size !== rooms.length) return null;
  return {
    state,
    cancelled: source.cancelled,
    startLabel: text(source.startLabel),
    rooms,
    mates,
    changedLastNight,
    tomorrow: { date: text(tomorrow.date), dateLabel: text(tomorrow.dateLabel), state: tomorrowState, rooms: tomorrow.rooms },
  };
}

function staleOf(value: unknown): AppMyRoomsStale | null {
  const source = record(value);
  if (!source || !text(source.sessionId) || !text(source.roomName)) return null;
  return {
    sessionId: text(source.sessionId),
    roomName: text(source.roomName),
    cleaningDate: text(source.cleaningDate),
    dateLabel: text(source.dateLabel),
    startedAt: text(source.startedAt),
    startedTimeLabel: text(source.startedTimeLabel),
  };
}

/** 머리(서버 시각 · 오늘 운영일)가 틀리면 화면 전체를 못 읽은 것 — 오늘 날짜 없이는 시작을 보낼 수 없다. */
export function parseMyRooms(body: unknown): MyRoomsData | null {
  const source = record(body);
  const serverNow = timeOrNull(source?.serverNow);
  if (!source || !serverNow || !DATE.test(text(source.today))) return null;
  const day = section(source.day, dayOf);
  return {
    serverNow,
    today: text(source.today),
    todayLabel: text(source.todayLabel),
    // 계약: `day` 는 `empty` 를 쓰지 않는다 — 오면 모르는 답이다(「배정 없음」이 아니다).
    day: day.status === 'empty' ? { status: 'error' } : day,
    stale: section(source.stale, staleOf),
    live: liveOf(source.live),
  };
}

/** 출입 번호의 답. 모르는 모양은 `unknown`(번호 없음이 아니다). */
export type CodeAnswer = { kind: 'ok'; roomKey: string; doorCode: string } | { kind: 'none' } | { kind: 'refused'; reason: 'not_assigned' | 'support_mode' } | { kind: 'unknown' };

export function parseCode(body: unknown): CodeAnswer {
  const code = record(record(body)?.code);
  if (code?.kind === 'none') return { kind: 'none' };
  if (code?.kind === 'ok' && text(code.roomKey) && text(code.doorCode)) return { kind: 'ok', roomKey: text(code.roomKey), doorCode: text(code.doorCode) };
  if (code?.kind === 'refused' && (code.reason === 'not_assigned' || code.reason === 'support_mode')) return { kind: 'refused', reason: code.reason };
  return { kind: 'unknown' };
}

/** 쓰기의 답 — `key` = `start` · `finish` · `undo` · `staleClose`. 모르는 `kind` · 까닭은 `unknown`(계약: 일반 오류로 다룬다). */
export type WriteAnswer =
  | { kind: 'recorded' | 'already_recorded'; sessionId: string; startedTimeLabel: string; noClockIn: boolean; durationSeconds: number | null }
  | { kind: 'refused'; reason: AppCleaningRefusal }
  | { kind: 'unknown' };

export function parseWrite(body: unknown, key: 'start' | 'finish' | 'undo' | 'staleClose'): WriteAnswer {
  const answer = record(record(body)?.[key]);
  if (answer?.kind === 'refused') {
    const reason = oneOf(REFUSALS, answer.reason);
    return reason ? { kind: 'refused', reason } : { kind: 'unknown' };
  }
  if ((answer?.kind !== 'recorded' && answer?.kind !== 'already_recorded') || !text(answer.sessionId)) return { kind: 'unknown' };
  const duration = answer.durationSeconds;
  return {
    kind: answer.kind,
    sessionId: text(answer.sessionId),
    startedTimeLabel: text(answer.startedTimeLabel),
    noClockIn: answer.noClockIn === true,
    durationSeconds: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : null,
  };
}
