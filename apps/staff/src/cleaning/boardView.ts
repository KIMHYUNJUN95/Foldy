// 「청소 현황」을 무엇으로 그릴지 — 순수 함수. 규칙은 웹(src/lib/cleaning-board.ts · cleaning-assign/room-rules.ts ·
// cleaning-board-view.tsx)과 같고, 같은 결과가 나오는지는 `__tests__/boardView.test.ts` 가 웹 함수와 직접 견준다.
import type { AppCleaningBoardKind, AppCleaningBoardPerson, AppCleaningBoardRefusal, AppCleaningBoardRow, AppCleaningBoardSummary } from '../core/contract';
import type { CleaningCopy, Copy } from '../i18n/copy';

export type BoardFilter = 'all' | AppCleaningBoardKind;
/** 거르기 순서 — 웹과 같다. */
export const BOARD_FILTERS: readonly BoardFilter[] = ['all', 'open', 'progress', 'waiting', 'done'];

/**
 * 하루 몫 규칙 — 웹 `room-rules.ts` 의 `DAILY_CAP` · `roomWeight` 와 같은 값이다(응답에 없어 앱에도 둔다. 시험이 웹 값과 묶는다).
 * 경고일 뿐 막지 않는다 — 넣을 수 있는지는 서버가 판정한다.
 */
export const DAILY_CAP = 3;
const roomWeight = (usualHeadcount: number) => (usualHeadcount >= 2 ? 1.5 : 1);

/** 웹 사전의 `fill` 과 같다 — `{키}` 를 바꾸고 영어 단수를 바로잡는다(「1 rooms」 → 「1 room」). */
export function fillBoard(template: string, values: Record<string, string | number>): string {
  return template
    .replace(/\{(\w+)\}/g, (whole, key: string) => (Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole))
    .replace(/(^|[^\d.])1 (room|guest|day|building)s\b/g, '$11 $2')
    .replace(/(^|[^\d.])1 people\b/g, '$11 person');
}

export const percentDone = (summary: AppCleaningBoardSummary) => (summary.total > 0 ? Math.round((summary.done / summary.total) * 100) : 0);

export const filterCount = (summary: AppCleaningBoardSummary, filter: BoardFilter) => (filter === 'all' ? summary.total : summary[filter]);

export function filterLabel(c: CleaningCopy, filter: BoardFilter): string {
  if (filter === 'all') return c.boardFilterAll;
  if (filter === 'done') return c.boardFilterDone;
  if (filter === 'progress') return c.boardFilterProgress;
  if (filter === 'waiting') return c.boardFilterWaiting;
  return c.boardFilterOpen;
}

export type BoardGroup = { buildingKey: string; buildingLabel: string; rows: AppCleaningBoardRow[]; total: number; done: number };

/**
 * 건물별 묶음 — 건물은 처음 나온 순서, 안에서는 담당 없는 방 먼저 · 나머지는 받은 순서.
 * `total` · `done` 은 거르기 전 전체 수다. 거른 뒤 방이 없는 건물은 빠진다.
 */
export function groupBoard(rows: readonly AppCleaningBoardRow[], filter: BoardFilter): BoardGroup[] {
  const groups = new Map<string, BoardGroup>();
  for (const row of rows) {
    let group = groups.get(row.buildingKey);
    if (!group) groups.set(row.buildingKey, (group = { buildingKey: row.buildingKey, buildingLabel: row.buildingLabel, rows: [], total: 0, done: 0 }));
    group.total += 1;
    if (row.kind === 'done') group.done += 1;
    if (filter === 'all' || row.kind === filter) group.rows.push(row);
  }
  return [...groups.values()]
    .filter((group) => group.rows.length > 0)
    .map((group) => ({ ...group, rows: [...group.rows.filter((row) => row.kind === 'open'), ...group.rows.filter((row) => row.kind !== 'open')] }));
}

/** 건물 이름과 방 이름이 같으면(독채) 한 번만 읽는다. */
export const fullRoomName = (row: Pick<AppCleaningBoardRow, 'buildingLabel' | 'roomName'>) => (row.roomName === row.buildingLabel ? row.roomName : `${row.buildingLabel} ${row.roomName}`);

/** 청소 중 — 흐른 분. 시작 시각이 있으면 서버 시각과의 차이, 없으면 서버가 센 값. */
export function elapsedOf(row: AppCleaningBoardRow, nowMs: number): number | null {
  if (row.startedAt) return Math.max(0, Math.floor((nowMs - Date.parse(row.startedAt)) / 60_000));
  return row.elapsedMinutes;
}

/** 줄 오른쪽 글 — 담당 없는 방은 「넣기」 단추(바꿀 수 없으면 빈 글). */
export function stateText(row: AppCleaningBoardRow, nowMs: number, c: CleaningCopy): string {
  if (row.kind === 'done') return row.completedTimeLabel ?? c.boardFilterDone;
  if (row.kind === 'progress') {
    if (row.partial) return fillBoard(c.statusPartial, row.partial);
    const minutes = elapsedOf(row, nowMs);
    return minutes === null ? c.boardFilterProgress : fillBoard(c.boardMinutes, { n: minutes });
  }
  if (row.kind === 'open') return row.editable ? c.boardAdd : '';
  return c.boardWaiting;
}

/** 고리가 찬 정도(0~1) — 한 시간에 한 바퀴, 「1/2 끝남」은 끝낸 몫만큼. */
export function ringOf(row: AppCleaningBoardRow, nowMs: number): number {
  if (row.partial) return Math.min(row.partial.done / row.partial.need, 0.999);
  return Math.min((elapsedOf(row, nowMs) ?? 0) / 60, 0.999);
}

/** 시계가 필요한가 — 시작 시각으로 분을 세는 줄이 있을 때만 돈다. */
export const needsClock = (rows: readonly AppCleaningBoardRow[]) => rows.some((row) => row.kind === 'progress' && !row.partial && !!row.startedAt);

export const whoText = (row: AppCleaningBoardRow, c: CleaningCopy) => (row.people.length ? row.people.map((person) => person.name).join(' · ') : c.boardFilterOpen);

/** 화면 읽기용 한 줄 — 방 · 담당 · 상태 · (담당 없는 방은) 체크인. */
export function rowLabel(row: AppCleaningBoardRow, nowMs: number, c: CleaningCopy): string {
  const state = row.kind === 'open' ? '' : stateText(row, nowMs, c);
  return [fullRoomName(row), whoText(row, c), state, row.kind === 'open' ? row.checkInText : ''].filter(Boolean).join(', ');
}

export type Candidates = { today: AppCleaningBoardPerson[]; others: AppCleaningBoardPerson[] };

/**
 * 시트의 사람 순서 — 웹 `orderAssignCandidates` 와 같은 결과다.
 * 위 = 오늘 나오는 사람(`working`)과 이미 이 방에 든 사람, 그 방 건물에 방이 있는 사람 먼저 → 방이 적은 사람 → 이름.
 * 접어 둔 목록 = 위에 없는 미신청(`notApplied`). 시작한 방(`canAdd` 거짓)은 지금 든 사람만 보인다.
 * 사람 목록에 없는 담당자(목록을 읽은 뒤 바뀜)는 뺄 수 있게 줄을 만들어 넣는다.
 */
export function orderCandidates(people: readonly AppCleaningBoardPerson[], row: AppCleaningBoardRow): Candidates {
  const inRoom = new Set(row.people.map((person) => person.userId));
  const known = new Set(people.map((person) => person.userId));
  const missing = row.people.filter((seat) => !known.has(seat.userId)).map((seat): AppCleaningBoardPerson => ({ userId: seat.userId, name: seat.name, working: true, cancelled: false, notApplied: false, load: 0, rooms: [] }));
  const pool = [...(row.canAdd ? people : people.filter((person) => inRoom.has(person.userId))), ...missing];
  const working = (person: AppCleaningBoardPerson) => person.working || inRoom.has(person.userId);
  const same = (person: AppCleaningBoardPerson) => person.rooms.some((room) => room.buildingKey === row.buildingKey);
  const today = pool.filter(working).sort((a, b) => Number(same(b)) - Number(same(a)) || a.rooms.length - b.rooms.length || a.name.localeCompare(b.name));
  const others = pool.filter((person) => person.notApplied && !working(person)).sort((a, b) => a.name.localeCompare(b.name));
  return { today, others };
}

/** 고를 수 없는 사람 — `record` 청소 기록이 있어 못 뺀다 · `cancelled` 그날 일정이 취소돼 새로 못 넣는다. */
export function personLock(person: AppCleaningBoardPerson, row: AppCleaningBoardRow): 'record' | 'cancelled' | null {
  const seat = row.people.find((item) => item.userId === person.userId);
  if (seat) return seat.removable ? null : 'record';
  return person.cancelled ? 'cancelled' : null;
}

/** 사람 줄의 작은 글 — 잠긴 까닭, 아니면 오늘 맡은 건물과 방 수. */
export function personSub(person: AppCleaningBoardPerson, row: AppCleaningBoardRow, c: CleaningCopy): string {
  const lock = personLock(person, row);
  if (lock === 'record') return c.boardHasRecordTag;
  if (lock === 'cancelled') return c.boardCancelledTag;
  const places = [...new Set(person.rooms.map((room) => room.buildingLabel))].join(' · ');
  return [places, person.rooms.length > 0 ? fillBoard(c.boardRoomsN, { n: person.rooms.length }) : c.boardNoRooms].filter(Boolean).join(' · ');
}

export type Change = { add: string[]; remove: string[] };

/** 고른 사람과 지금 담당의 차이만 보낸다 — 넣기는 고른 순서, 빼기는 지금 담당 순서. */
export function changeOf(row: AppCleaningBoardRow, picked: readonly string[]): Change {
  const before = row.people.map((person) => person.userId);
  return { add: picked.filter((id) => !before.includes(id)), remove: before.filter((id) => !picked.includes(id)) };
}

export const changed = (change: Change) => change.add.length > 0 || change.remove.length > 0;

export type Warning = { total: number; overCapNames: string[]; overHeadcount: boolean };

/** 보통 인원 · 하루 몫을 넘는가 — 웹 `directAddWarnings` 와 같은 결과다. 넘어도 막지 않고 확인 창을 띄운다. */
export function warningOf(row: AppCleaningBoardRow, change: Change, people: readonly AppCleaningBoardPerson[]): Warning {
  const adds = people.filter((person) => change.add.includes(person.userId));
  const total = row.people.length - change.remove.length + adds.length;
  return {
    total,
    overCapNames: adds.filter((person) => person.load + roomWeight(row.usualHeadcount) > DAILY_CAP).map((person) => person.name),
    overHeadcount: adds.length > 0 && total > Math.max(1, row.usualHeadcount),
  };
}

export const needsConfirm = (warning: Warning) => warning.overHeadcount || warning.overCapNames.length > 0;

/** 확인 창의 글 — 웹 `addWarningText` 와 같다. 인원 초과가 있으면 그게 제목, 몫 초과는 보조 줄. */
export function warningText(c: CleaningCopy, warning: Warning, row: AppCleaningBoardRow): { title: string; body: string; confirm: string } {
  const cap = warning.overCapNames.length ? fillBoard(c.capManyBody, { cap: DAILY_CAP, names: warning.overCapNames.join(' · ') }) : null;
  if (warning.overHeadcount) {
    const body = fillBoard(c.overManyBody, { total: warning.total });
    return { title: fillBoard(c.overTitle, { n: Math.max(1, row.usualHeadcount), room: row.roomName }), body: cap ? `${body} ${cap}` : body, confirm: fillBoard(c.overConfirm, { total: warning.total }) };
  }
  return { title: c.capManyTitle, body: cap ?? '', confirm: c.capConfirm };
}

/** 저장 단추의 글 — 그대로 · 한 사람 넣기 · 그 밖의 바꾸기. (네 번째 글은 확인 창의 「N명으로 넣기」다.) */
export function saveLabel(c: CleaningCopy, row: AppCleaningBoardRow, change: Change, people: readonly AppCleaningBoardPerson[]): string {
  if (!changed(change)) return c.boardUnchanged;
  const only = change.add.length === 1 && change.remove.length === 0 ? people.find((person) => person.userId === change.add[0]) : undefined;
  return only ? fillBoard(c.boardSaveOne, { name: only.name, room: row.roomName }) : fillBoard(c.boardSaveMany, { room: row.roomName });
}

/** 시트 머리 — 작은 글 · 제목 · 본문. 손님 이름은 응답에 없다(체크인 한 줄만 — 의도된 차이). */
export function sheetHead(row: AppCleaningBoardRow, c: CleaningCopy): { cap: string; warn: boolean; title: string; body: string } {
  const open = row.kind === 'open';
  return {
    cap: `${open ? c.boardFilterOpen : fillBoard(c.boardSheetEdit, { room: row.roomName })} · ${row.buildingLabel}`,
    warn: open,
    title: fillBoard(c.boardSheetQ, { room: row.roomName }),
    body: row.canAdd ? row.checkInText || c.boardNoIn : c.boardCantAdd,
  };
}

/** 저장이 멈춘 까닭. `network` = 응답을 못 받았고 다시 읽어 보니 저장되지 않았다 · `generic` = 서버 오류 · 모르는 답. */
export type BoardProblem = AppCleaningBoardRefusal | 'network' | 'generic';

/** 까닭 → 글. 웹 현황판과 같은 고르기다(먼저 바꿈 · 일정 취소 · 기록 있음 · 방이 바뀜, 그 밖은 일반 문구). */
export function problemText(why: BoardProblem, c: CleaningCopy, t: Copy): string {
  if (why === 'conflict') return c.boardConflict;
  if (why === 'cancelled') return c.boardDayCancelled;
  if (why === 'has_record') return c.errHasRecord;
  if (why === 'stale') return c.errRoomChanged;
  if (why === 'network') return t.errNetwork;
  return c.boardFailed;
}

/**
 * 저장의 끝을 화면이 말하는 글.
 * - 다 됨: 한 사람만 넣었으면 「…에 … 님을 넣었어요」, 아니면 「… 담당을 바꿨어요」. 빼려던 사람이 이미 빠져 있기만 했으면
 *   (이번 요청이 뺀 것이 아니다) 「뺐다」고 하지 않는다.
 * - 멈춤: 까닭, 앞의 것이 저장됐으면 「일부 저장됨」을 붙인다.
 */
export type SaveEnd =
  | { kind: 'done'; roomKey: string; roomName: string; added: { userId: string; name: string }[]; removed: { userId: string; name: string }[]; gone: number; had: number; canUndo: boolean }
  | { kind: 'stopped'; why: BoardProblem; saved: number }
  | { kind: 'unsure'; saved: number }
  | { kind: 'dropped' };

/** 폭(여백을 뺀 목록 폭) → 건물 묶음의 열 수. 웹의 `.cbd-col` 컨테이너 규칙(720 이상에서만 두 열)과 같다 — 좁으면 담당 이름이 들어가지 않는다. */
export const BOARD_TWO_COLUMNS = 720;
export const boardColumns = (innerWidth: number, groups: number): 1 | 2 => (innerWidth >= BOARD_TWO_COLUMNS && groups > 1 ? 2 : 1);

export function endText(end: Exclude<SaveEnd, { kind: 'dropped' }>, c: CleaningCopy, t: Copy): string {
  if (end.kind === 'unsure') return end.saved > 0 ? `${t.roomsUnsureTitle} · ${c.boardPartlySaved}` : t.roomsUnsureTitle;
  if (end.kind === 'stopped') {
    const reason = problemText(end.why, c, t);
    return end.saved > 0 ? `${reason} · ${c.boardPartlySaved}` : reason;
  }
  if (end.added.length === 0 && end.removed.length === 0) return end.had > 0 ? t.boardAlreadyIn : t.boardAlreadyGone;
  if (end.added.length === 1 && end.removed.length === 0 && end.gone === 0 && end.had === 0) return fillBoard(c.boardSavedOne, { name: end.added[0].name, room: end.roomName });
  return fillBoard(c.boardSavedMany, { room: end.roomName });
}
