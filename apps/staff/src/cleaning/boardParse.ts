// 「청소 현황」 응답 읽기 — 구역마다 따로 본다. 모양이 틀린 구역 · 모르는 상태는 `error` 다(「방 없음」 · 「담당 없음」 · 「대기」로 바꾸지 않는다 — 계약의 약속).
import type {
  AppCleaningBoard,
  AppCleaningBoardKind,
  AppCleaningBoardPerson,
  AppCleaningBoardRefusal,
  AppCleaningBoardRow,
  AppCleaningBoardSuccess,
  AppCleaningLive,
} from '../core/contract';
import { all, isCount, record, section, text, timeOrNull } from '../home/parse';

/** 화면이 쓰는 자료. `live` 를 못 읽으면 null — 실시간 없이도 다시 읽기로 돌아간다. */
export type BoardData = Omit<AppCleaningBoardSuccess, 'ok' | 'live'> & { live: AppCleaningLive | null };

const KINDS = ['done', 'progress', 'waiting', 'open'] as const satisfies readonly AppCleaningBoardKind[];
const REFUSALS = ['stale', 'cancelled', 'conflict', 'has_record', 'forbidden', 'invalid', 'busy'] as const satisfies readonly AppCleaningBoardRefusal[];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 실시간 정보 — 주제 · 이벤트가 없으면 null. 종류(`kinds`)는 글자만 남긴다. */
export function liveOf(value: unknown): AppCleaningLive | null {
  const source = record(value);
  if (!source || !text(source.topic) || !text(source.event) || !Array.isArray(source.kinds)) return null;
  return { topic: text(source.topic), event: text(source.event), kinds: source.kinds.filter((kind): kind is string => typeof kind === 'string' && kind !== '') };
}

const countOrNull = (value: unknown): number | null | false => (value === null || value === undefined ? null : isCount(value) ? value : false);

function rowOf(source: Record<string, unknown>): AppCleaningBoardRow | null {
  const kind = KINDS.find((item) => item === source.kind);
  const people = all(source.people, (row) => (text(row.userId) && text(row.name) && typeof row.removable === 'boolean' ? { userId: text(row.userId), name: text(row.name), removable: row.removable } : null));
  const elapsedMinutes = countOrNull(source.elapsedMinutes);
  const arrivingGuests = countOrNull(source.arrivingGuests);
  // 모르는 상태를 「대기」로, 틀린 담당 줄을 「담당 없음」으로 그리지 않는다 — 방 목록 전체를 못 읽은 것으로 한다.
  if (!text(source.roomKey) || !text(source.buildingKey) || !text(source.roomName) || !kind || !people) return null;
  if (typeof source.canAdd !== 'boolean' || typeof source.editable !== 'boolean' || elapsedMinutes === false || arrivingGuests === false) return null;
  if (new Set(people.map((person) => person.userId)).size !== people.length) return null;
  let partial: AppCleaningBoardRow['partial'] = null;
  if (source.partial !== null && source.partial !== undefined) {
    const part = record(source.partial);
    if (!part || !isCount(part.done) || !isCount(part.need) || part.need < 1) return null;
    partial = { done: part.done, need: part.need };
  }
  return {
    roomKey: text(source.roomKey),
    buildingKey: text(source.buildingKey),
    buildingLabel: text(source.buildingLabel) || text(source.buildingKey),
    roomName: text(source.roomName),
    kind,
    people,
    startedAt: timeOrNull(source.startedAt),
    startedTimeLabel: text(source.startedTimeLabel) || null,
    elapsedMinutes,
    partial,
    completedAt: timeOrNull(source.completedAt),
    completedTimeLabel: text(source.completedTimeLabel) || null,
    checkInText: text(source.checkInText),
    hasTurnover: source.hasTurnover === true,
    arrivingGuests,
    usualHeadcount: isCount(source.usualHeadcount) && source.usualHeadcount > 0 ? source.usualHeadcount : 1,
    canAdd: source.canAdd,
    editable: source.editable,
  };
}

function boardOf(value: unknown): AppCleaningBoard | null {
  const source = record(value);
  const summary = record(source?.summary);
  const rows = all(source?.rows, rowOf);
  if (!summary || !rows) return null;
  const { total, done, progress, waiting, open } = summary;
  if (!isCount(total) || !isCount(done) || !isCount(progress) || !isCount(waiting) || !isCount(open)) return null;
  // 같은 방 키가 두 번 오면 줄의 키 · 고른 방 · 잠금이 섞인다.
  if (new Set(rows.map((row) => row.roomKey)).size !== rows.length) return null;
  return { summary: { total, done, progress, waiting, open }, rows };
}

function personOf(source: Record<string, unknown>): AppCleaningBoardPerson | null {
  const rooms = all(source.rooms, (row) => (text(row.roomKey) && text(row.buildingKey) ? { roomKey: text(row.roomKey), buildingKey: text(row.buildingKey), buildingLabel: text(row.buildingLabel) || text(row.buildingKey) } : null));
  if (!text(source.userId) || !text(source.name) || !rooms) return null;
  // 「취소됨」을 모르는 채로 넣을 수 있는 사람으로 그리지 않는다.
  if (typeof source.working !== 'boolean' || typeof source.cancelled !== 'boolean' || typeof source.notApplied !== 'boolean') return null;
  if (typeof source.load !== 'number' || !Number.isFinite(source.load) || source.load < 0) return null;
  return { userId: text(source.userId), name: text(source.name), working: source.working, cancelled: source.cancelled, notApplied: source.notApplied, load: source.load, rooms };
}

function peopleOf(value: unknown): AppCleaningBoardPerson[] | null {
  const people = all(value, personOf);
  return people && new Set(people.map((person) => person.userId)).size === people.length ? people : null;
}

/** 머리(서버 시각 · 오늘 운영일)가 틀리면 화면 전체를 못 읽은 것 — 오늘 날짜 없이는 넣기 · 빼기를 보낼 수 없다. */
export function parseBoard(body: unknown): BoardData | null {
  const source = record(body);
  const serverNow = timeOrNull(source?.serverNow);
  if (!source || !serverNow || !DATE.test(text(source.today))) return null;
  return {
    serverNow,
    today: text(source.today),
    todayLabel: text(source.todayLabel),
    board: section(source.board, boardOf),
    people: section(source.people, peopleOf),
    live: liveOf(source.live),
  };
}

/** 넣기 · 빼기의 답. 모르는 `kind` · 까닭은 `unknown`(계약: 일반 오류로 다루고 다시 읽는다). */
export type ChangeAnswer = { kind: 'recorded' | 'already_recorded' } | { kind: 'refused'; reason: AppCleaningBoardRefusal } | { kind: 'unknown' };

export function parseBoardChange(body: unknown, key: 'assign' | 'unassign'): ChangeAnswer {
  const answer = record(record(body)?.[key]);
  if (answer?.kind === 'recorded' || answer?.kind === 'already_recorded') return { kind: answer.kind };
  if (answer?.kind === 'refused') {
    const reason = REFUSALS.find((item) => item === answer.reason);
    return reason ? { kind: 'refused', reason } : { kind: 'unknown' };
  }
  return { kind: 'unknown' };
}
