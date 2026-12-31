import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AppCleaningBoardPerson, AppCleaningBoardRow } from '../../core/contract.ts';
import { LOCALES, cleaningCopyFor, copyFor } from '../../i18n/copy.ts';
import { parseBoard } from '../boardParse.ts';
import {
  BOARD_FILTERS,
  DAILY_CAP,
  changeOf,
  changed,
  elapsedOf,
  endText,
  fillBoard,
  filterCount,
  groupBoard,
  needsClock,
  needsConfirm,
  orderCandidates,
  percentDone,
  personLock,
  personSub,
  problemText,
  ringOf,
  rowLabel,
  saveLabel,
  sheetHead,
  stateText,
  warningOf,
  warningText,
  whoText,
  type SaveEnd,
  boardColumns,
} from '../boardView.ts';
import { boardResponse, person, row, seat, withRows } from './boardFixtures.ts';
import { NOW, at, ok } from './fixtures.ts';

// 웹의 같은 규칙 — 그 파일을 그대로 가져와 결과를 견준다(앱이 웹과 어긋나면 여기서 실패한다).
type WebWarning = { overHeadcount: boolean; overCapNames: string[]; totalAfter: number };
const web = (path: string) => import(new URL(`../../../../../src/lib/${path}`, import.meta.url).href);
const { addWarningText, fill: webFill, getCleaningAssignCopy } = (await web('cleaning-assign-i18n.ts')) as {
  addWarningText: (copy: unknown, warning: WebWarning, room: { room: string; usual: number }) => { title: string; body: string; hint?: string | null; confirm: string };
  fill: (template: string, values: Record<string, string | number>) => string;
  getCleaningAssignCopy: (locale: string) => unknown;
};
const { directAddWarnings } = (await web('cleaning-assign/room-rules.ts')) as { directAddWarnings: (room: { usualHeadcount: number; assignedCount: number }, adds: readonly { name: string; load: number }[]) => WebWarning };
const { DAILY_CAP: WEB_DAILY_CAP } = (await web('cleaning-assign/suggest.ts')) as { DAILY_CAP: number };
type WebGroup = { propertyName: string; total: number; done: number; rows: { roomKey: string }[] };
type WebPerson = { userId: string; name: string; applied: boolean; cancelled: boolean; notApplied: boolean; rooms: { propertyName: string }[] };
const { groupBoardRows, orderAssignCandidates } = (await web('cleaning-board.ts')) as {
  groupBoardRows: (rows: unknown[], filter: string) => WebGroup[];
  orderAssignCandidates: (people: WebPerson[], propertyName: string, inRoom: readonly string[]) => { today: WebPerson[]; others: WebPerson[] };
};

const c = cleaningCopyFor('ko');
const t = copyFor('ko');
const now = Date.parse(NOW);

function rowsOf(list: ReturnType<typeof row>[]): AppCleaningBoardRow[] {
  const data = parseBoard(withRows(list));
  assert.equal(data?.board.status, 'ok');
  return data?.board.status === 'ok' ? data.board.data.rows : [];
}
function peopleOf(list: ReturnType<typeof person>[]): AppCleaningBoardPerson[] {
  const data = parseBoard(boardResponse({ people: ok(list) }));
  assert.equal(data?.people.status, 'ok');
  return data?.people.status === 'ok' ? data.people.data : [];
}
const at1 = (building: string, key = 'x') => ({ roomKey: key, buildingKey: building, buildingLabel: building.toUpperCase() });

const MIXED = [
  row('a1', { kind: 'waiting', people: [seat('u1')] }),
  row('b1', { buildingKey: 'b2', buildingLabel: 'Two', kind: 'done', people: [seat('u2')], completedTimeLabel: '11:20' }),
  row('a2', { kind: 'open' }),
  row('a3', { kind: 'progress', people: [seat('u1')], startedAt: at(-12) }),
  row('b2', { buildingKey: 'b2', buildingLabel: 'Two', kind: 'open' }),
  row('c1', { buildingKey: 'b3', buildingLabel: 'Three', kind: 'done', people: [seat('u3')] }),
  row('a4', { kind: 'done', people: [seat('u1')] }),
];

test('묶음 · 거르기는 웹 `groupBoardRows` 와 같은 결과다', () => {
  const rows = rowsOf(MIXED);
  const webRows = rows.map((item) => ({ ...item, propertyName: item.buildingKey }));
  for (const filter of BOARD_FILTERS) {
    const mine = groupBoard(rows, filter).map((group) => ({ key: group.buildingKey, total: group.total, done: group.done, rows: group.rows.map((item) => item.roomKey) }));
    const theirs = groupBoardRows(webRows, filter).map((group) => ({ key: group.propertyName, total: group.total, done: group.done, rows: group.rows.map((item) => item.roomKey) }));
    assert.deepEqual(mine, theirs, filter);
  }
  // 담당 없는 방이 건물 안에서 먼저, 건물은 처음 나온 순서. 수는 거르기 전 전체다.
  assert.deepEqual(groupBoard(rows, 'all')[0].rows.map((item) => item.roomKey), ['a2', 'a1', 'a3', 'a4']);
  assert.deepEqual(groupBoard(rows, 'done').map((group) => [group.buildingLabel, group.rows.length, group.total, group.done]), [['Building One', 1, 4, 1], ['Two', 1, 2, 1], ['Three', 1, 1, 1]]);
  assert.deepEqual(groupBoard(rows, 'waiting').map((group) => group.buildingKey), ['b1']);
  assert.deepEqual(groupBoard([], 'all'), []);
});

test('거르기 순서 · 수 · 진행 %', () => {
  assert.deepEqual(BOARD_FILTERS, ['all', 'open', 'progress', 'waiting', 'done']);
  const summary = { total: 7, done: 3, progress: 1, waiting: 1, open: 2 };
  assert.deepEqual(BOARD_FILTERS.map((filter) => filterCount(summary, filter)), [7, 2, 1, 1, 3]);
  assert.equal(percentDone(summary), 43);
  assert.equal(percentDone({ total: 0, done: 0, progress: 0, waiting: 0, open: 0 }), 0);
});

test('사람 순서는 웹 `orderAssignCandidates` 와 같은 결과다', () => {
  const people = peopleOf([
    person('u1', { name: 'Mina', rooms: [at1('b2'), at1('b2', 'y')] }),
    person('u2', { name: 'Aki', rooms: [at1('b1')] }),
    person('u3', { name: 'Zed' }),
    person('u4', { name: 'Bo', working: false, notApplied: true }),
    person('u5', { name: 'Al', working: false, notApplied: true }),
    person('u6', { name: 'Off', working: false }),
    person('u7', { name: 'Cy', working: false, cancelled: true }),
    person('u8', { name: 'In', working: false, notApplied: true }),
    person('u9', { name: 'Abe', rooms: [at1('b1'), at1('b1', 'z')] }),
  ]);
  for (const target of rowsOf([row('r1', { people: [seat('u8'), seat('u7')] }), row('r2', { buildingKey: 'b2' }), row('r3', { canAdd: false, kind: 'progress', people: [seat('u1'), seat('u8')] })])) {
    const inRoom = target.people.map((item) => item.userId);
    // 웹의 「나오는 사람」 = 신청했고 취소되지 않았거나 방이 있는 사람 — 서버가 그것을 `working` 으로 준다.
    const webPeople = (target.canAdd ? people : people.filter((item) => inRoom.includes(item.userId))).map((item) => ({ ...item, applied: item.working, cancelled: false, rooms: item.rooms.map((place) => ({ propertyName: place.buildingKey })) }));
    const theirs = orderAssignCandidates(webPeople, target.buildingKey, inRoom);
    const mine = orderCandidates(people, target);
    assert.deepEqual(mine.today.map((item) => item.userId), theirs.today.map((item) => item.userId), target.roomKey);
    assert.deepEqual(mine.others.map((item) => item.userId), theirs.others.map((item) => item.userId), target.roomKey);
  }
  const [first, , started] = rowsOf([row('r1', { people: [seat('u8'), seat('u7')] }), row('r2'), row('r3', { canAdd: false, kind: 'progress', people: [seat('u1'), seat('u8')] })]);
  // 같은 건물 먼저 → 방이 적은 사람 → 이름. 이 방에 든 사람(미신청 · 취소)도 위에 있다.
  assert.deepEqual(orderCandidates(people, first).today.map((item) => item.name), ['Aki', 'Abe', 'Cy', 'In', 'Zed', 'Mina']);
  assert.deepEqual(orderCandidates(people, first).others.map((item) => item.name), ['Al', 'Bo']);
  // 시작한 방은 지금 든 사람만 — 접어 둔 목록도 없다.
  assert.deepEqual(orderCandidates(people, started), { today: [people[7], people[0]], others: [] });
});

test('사람 목록에 없는 담당자도 뺄 수 있게 줄이 있다', () => {
  const [target] = rowsOf([row('r1', { people: [seat('ghost', { name: 'Ghost' })] })]);
  const { today } = orderCandidates(peopleOf([person('u1')]), target);
  assert.deepEqual(today.map((item) => item.userId).sort(), ['ghost', 'u1']);
  assert.equal(personLock(today.find((item) => item.userId === 'ghost')!, target), null);
});

test('잠긴 사람 — 기록이 있으면 못 빼고, 그날 취소됐으면 새로 못 넣는다', () => {
  const [target] = rowsOf([row('r1', { people: [seat('u1', { removable: false }), seat('u2'), seat('u3')] })]);
  const [recorded, free, cancelledIn, cancelledOut, plain] = peopleOf([person('u1'), person('u2'), person('u3', { cancelled: true }), person('u4', { cancelled: true }), person('u5', { rooms: [at1('b1'), at1('b2'), at1('b1', 'q')] })]);
  assert.equal(personLock(recorded, target), 'record');
  assert.equal(personLock(free, target), null);
  // 취소된 사람이 이미 이 방에 있으면 빼는 것은 된다.
  assert.equal(personLock(cancelledIn, target), null);
  assert.equal(personLock(cancelledOut, target), 'cancelled');
  assert.equal(personSub(recorded, target, c), c.boardHasRecordTag);
  assert.equal(personSub(cancelledOut, target, c), c.boardCancelledTag);
  assert.equal(personSub(plain, target, c), `B1 · B2 · ${webFill(c.boardRoomsN, { n: 3 })}`);
  assert.equal(personSub(free, target, c), c.boardNoRooms);
});

test('보낼 것은 차이만 — 넣기 먼저, 그다음 빼기', () => {
  const [target] = rowsOf([row('r1', { people: [seat('u1'), seat('u2')] })]);
  assert.deepEqual(changeOf(target, ['u2', 'u3', 'u4']), { add: ['u3', 'u4'], remove: ['u1'] });
  assert.equal(changed(changeOf(target, ['u2', 'u1'])), false);
  assert.equal(changed(changeOf(target, [])), true);
});

test('하루 몫 · 보통 인원 경고는 웹 `directAddWarnings` · `addWarningText` 와 같다', () => {
  assert.equal(DAILY_CAP, WEB_DAILY_CAP);
  const people = peopleOf([person('u1', { name: 'Mina', load: 2.5 }), person('u2', { name: 'Aki', load: 2 }), person('u3', { name: 'Zed', load: 1.5 }), person('u4', { name: 'Bo', load: 3 })]);
  const cases: [ReturnType<typeof row>, string[]][] = [
    [row('r1'), ['u1']],
    [row('r1'), ['u2']],
    [row('r1', { usualHeadcount: 2 }), ['u2', 'u3']],
    [row('r1', { usualHeadcount: 2 }), ['u1', 'u2', 'u3']],
    [row('r1', { people: [seat('u9')] }), ['u9', 'u3']],
    [row('r1', { people: [seat('u9')] }), ['u3']],
    [row('r1', { people: [seat('u9'), seat('u8')], usualHeadcount: 2 }), ['u4', 'u1']],
    [row('r1', { people: [seat('u9')] }), []],
    [row('r1', { usualHeadcount: 3 }), ['u2', 'u3']],
  ];
  for (const locale of LOCALES) {
    const copy = cleaningCopyFor(locale);
    const webCopy = getCleaningAssignCopy(locale);
    for (const [source, picked] of cases) {
      const [target] = rowsOf([source]);
      const change = changeOf(target, picked);
      const mine = warningOf(target, change, people);
      const theirs = directAddWarnings({ assignedCount: target.people.length - change.remove.length, usualHeadcount: target.usualHeadcount }, people.filter((item) => change.add.includes(item.userId)).map((item) => ({ load: item.load, name: item.name })));
      assert.deepEqual(mine, theirs, JSON.stringify([source.people, picked]));
      assert.equal(needsConfirm(mine), theirs.overHeadcount || theirs.overCapNames.length > 0);
      const web = addWarningText(webCopy, theirs, { room: target.roomName, usual: target.usualHeadcount });
      assert.deepEqual(warningText(copy, mine, target), { title: web.title, body: web.hint ? `${web.body} ${web.hint}` : web.body, confirm: web.confirm });
    }
  }
});

test('글 채우기는 웹 `fill` 과 같다(영어 단수 포함)', () => {
  for (const locale of LOCALES) {
    const copy = cleaningCopyFor(locale);
    for (const n of [1, 2, 11, 21]) for (const key of ['boardRoomsN', 'boardOthers', 'boardMinutes'] as const) assert.equal(fillBoard(copy[key], { n }), webFill(copy[key], { n }));
  }
  assert.equal(fillBoard(cleaningCopyFor('en').boardRoomsN, { n: 1 }), '1 room today');
});

test('줄의 상태 글 · 고리 · 이름표', () => {
  const [open, locked, waiting, progress, partial, counted, plain, done, doneNoTime] = rowsOf([
    row('a'),
    row('b', { editable: false }),
    row('c', { kind: 'waiting', people: [seat('u1'), seat('u2')] }),
    row('d', { kind: 'progress', people: [seat('u1')], startedAt: at(-12), elapsedMinutes: 3 }),
    row('e', { kind: 'progress', people: [seat('u1'), seat('u2')], partial: { done: 1, need: 2 }, startedAt: at(-50) }),
    row('f', { kind: 'progress', people: [seat('u1')], elapsedMinutes: 30 }),
    row('g', { kind: 'progress', people: [seat('u1')] }),
    row('h', { kind: 'done', people: [seat('u1')], completedTimeLabel: '11:20' }),
    row('i', { kind: 'done', people: [seat('u1')] }),
  ]);
  assert.equal(stateText(open, now, c), c.boardAdd);
  assert.equal(stateText(locked, now, c), '');
  assert.equal(stateText(waiting, now, c), c.boardWaiting);
  // 시작 시각이 있으면 서버 시각으로 센다 — 받은 분(3)이 아니라.
  assert.equal(stateText(progress, now, c), webFill(c.boardMinutes, { n: 12 }));
  assert.equal(stateText(progress, now + 60_000, c), webFill(c.boardMinutes, { n: 13 }));
  assert.equal(elapsedOf(progress, now - 3_600_000), 0);
  assert.equal(stateText(partial, now, c), webFill(c.statusPartial, { done: 1, need: 2 }));
  assert.equal(stateText(counted, now, c), webFill(c.boardMinutes, { n: 30 }));
  assert.equal(stateText(plain, now, c), c.boardFilterProgress);
  assert.equal(stateText(done, now, c), '11:20');
  assert.equal(stateText(doneNoTime, now, c), c.boardFilterDone);
  assert.equal(ringOf(partial, now), 0.5);
  assert.equal(ringOf(counted, now), 0.5);
  assert.equal(ringOf(progress, now + 100 * 60_000), 0.999);
  assert.equal(ringOf(plain, now), 0);
  assert.equal(needsClock([open, partial, counted]), false);
  assert.equal(needsClock([open, progress]), true);
  assert.equal(whoText(open, c), c.boardFilterOpen);
  assert.equal(whoText(waiting, c), 'U1 · U2');
  assert.equal(rowLabel(open, now, c), `Building One A, ${c.boardFilterOpen}, Check-in today · 2`);
  assert.equal(rowLabel(waiting, now, c), `Building One C, U1 · U2, ${c.boardWaiting}`);
  // 건물 이름과 방 이름이 같으면 한 번만 읽는다.
  assert.equal(rowLabel(rowsOf([row('x', { roomName: 'Solo', buildingLabel: 'Solo', kind: 'waiting', people: [seat('u1')] })])[0], now, c), `Solo, U1, ${c.boardWaiting}`);
});

test('시트 머리와 저장 단추의 글', () => {
  const people = peopleOf([person('u1', { name: 'Mina' }), person('u2', { name: 'Aki' })]);
  const [open, taken, started, bare] = rowsOf([row('a'), row('b', { kind: 'waiting', people: [seat('u1')] }), row('c', { kind: 'progress', canAdd: false, people: [seat('u1')] }), row('d', { checkInText: '' })]);
  assert.deepEqual(sheetHead(open, c), { cap: `${c.boardFilterOpen} · Building One`, warn: true, title: webFill(c.boardSheetQ, { room: 'A' }), body: 'Check-in today · 2' });
  assert.equal(sheetHead(taken, c).cap, `${webFill(c.boardSheetEdit, { room: 'B' })} · Building One`);
  assert.equal(sheetHead(taken, c).warn, false);
  assert.equal(sheetHead(started, c).body, c.boardCantAdd);
  assert.equal(sheetHead(bare, c).body, c.boardNoIn);
  assert.equal(saveLabel(c, open, changeOf(open, []), people), c.boardUnchanged);
  assert.equal(saveLabel(c, open, changeOf(open, ['u2']), people), webFill(c.boardSaveOne, { name: 'Aki', room: 'A' }));
  assert.equal(saveLabel(c, open, changeOf(open, ['u1', 'u2']), people), webFill(c.boardSaveMany, { room: 'A' }));
  assert.equal(saveLabel(c, taken, changeOf(taken, ['u2']), people), webFill(c.boardSaveMany, { room: 'B' }));
  assert.equal(saveLabel(c, taken, changeOf(taken, []), people), webFill(c.boardSaveMany, { room: 'B' }));
});

test('저장의 끝을 정직하게 말한다', () => {
  const done = (over: Partial<Extract<SaveEnd, { kind: 'done' }>>): Extract<SaveEnd, { kind: 'done' }> => ({ kind: 'done', roomKey: 'a', roomName: 'A', added: [], removed: [], gone: 0, had: 0, canUndo: true, ...over });
  const mina = { userId: 'u1', name: 'Mina' };
  assert.equal(endText(done({ added: [mina] }), c, t), webFill(c.boardSavedOne, { name: 'Mina', room: 'A' }));
  assert.equal(endText(done({ added: [mina], removed: [{ userId: 'u2', name: 'Aki' }] }), c, t), webFill(c.boardSavedMany, { room: 'A' }));
  assert.equal(endText(done({ removed: [mina] }), c, t), webFill(c.boardSavedMany, { room: 'A' }));
  // 빼려던 사람이 이미 빠져 있기만 했다 — 「바꿨어요」 · 「뺐어요」라고 하지 않는다.
  assert.equal(endText(done({ gone: 1 }), c, t), t.boardAlreadyGone);
  // 넣으려던 사람이 이미 들어 있기만 했다 — 「넣었어요」라고 하지 않는다. 내가 넣은 사람이 함께 있으면 한 사람 이름을 대지 않는다.
  assert.equal(endText(done({ had: 1 }), c, t), t.boardAlreadyIn);
  assert.equal(endText(done({ had: 1, gone: 1 }), c, t), t.boardAlreadyIn);
  assert.equal(endText(done({ added: [mina], had: 1 }), c, t), webFill(c.boardSavedMany, { room: 'A' }));
  for (const [why, text] of [['conflict', c.boardConflict], ['cancelled', c.boardDayCancelled], ['has_record', c.errHasRecord], ['stale', c.errRoomChanged], ['forbidden', c.boardFailed], ['invalid', c.boardFailed], ['busy', c.boardFailed], ['generic', c.boardFailed], ['network', t.errNetwork]] as const) {
    assert.equal(problemText(why, c, t), text);
    assert.equal(endText({ kind: 'stopped', why, saved: 0 }, c, t), text);
    assert.equal(endText({ kind: 'stopped', why, saved: 2 }, c, t), `${text} · ${c.boardPartlySaved}`);
  }
  assert.equal(endText({ kind: 'unsure', saved: 0 }, c, t), t.roomsUnsureTitle);
  assert.equal(endText({ kind: 'unsure', saved: 1 }, c, t), `${t.roomsUnsureTitle} · ${c.boardPartlySaved}`);
});

test('앱에만 있는 글은 세 언어 모두 있고, 한국어에 한자가 없다', () => {
  for (const key of ['boardAlreadyGone', 'boardAlreadyIn', 'boardSaving', 'boardPeopleError', 'boardRoomsError', 'boardRoomsErrorBody', 'boardRoomUnsure', 'boardPutFor', 'boardPersonLoad', 'boardSummaryLabel', 'boardDeniedBody'] as const) {
    for (const locale of LOCALES) assert.ok(copyFor(locale)[key].trim(), `${locale}.${key}`);
    assert.equal(/[\u4e00-\u9fff]/.test(copyFor('ko')[key]), false, key);
  }
});

test('열 수: 여백을 뺀 목록 폭 720 부터 두 열 — 웹의 컨테이너 규칙과 같다', () => {
  assert.equal(boardColumns(719, 3), 1);
  assert.equal(boardColumns(720, 3), 2);
  // 건물이 하나면 넓어도 한 열이다.
  assert.equal(boardColumns(1200, 1), 1);
});
