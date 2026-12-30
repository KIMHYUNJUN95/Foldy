// 찍기 — 기준(basis) · 답 유실 · 확인 · 떠남. 보내는 요청은 늘 계약 파서를 지난다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api.ts';
import { deferred, tick } from '../../core/__tests__/helpers.ts';
import { ATTENDANCE_PUNCH_REASONS, parseAttendancePunchRequest } from '../../../../../src/lib/app-api/contract/attendance.ts';
import { createServerClock } from '../../home/serverClock.ts';
import { PUNCH_SKEW_MS, basisOf, punchVerdict, type PunchOutcome } from '../capture/verdict.ts';
import { parseAttendance, parsePunchAnswer, type AttendanceData } from '../parse.ts';
import { ATTENDANCE_FOLLOW_UP_MS, createAttendanceStore } from '../store.ts';
import { panelOf } from '../view.ts';
import { NOW, at, ok, response, working } from './fixtures.ts';

type Answer = ApiResult<unknown>;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const last = (state: string, over: Record<string, unknown> = {}) => ok({ sessionId: A, state, dateLabel: '3월 4일', clockOutAt: null, clockOutTimeLabel: null, ...over });
const left = last('completed', { clockOutAt: at(1), clockOutTimeLabel: '14:01' });
const failedSection = { status: 'error' };
const get = (over: Record<string, unknown> = {}): Answer => ({ kind: 'ok', data: response(over) });
const idle = (last: string | null = A) => get({ lastSessionId: last ? ok(last) : { status: 'empty' } });
const open = (id: string, over: Record<string, unknown> = {}) => get({ clock: ok({ ...working, sessionId: id, ...over }), lastSessionId: ok(id) });
const punch = (over: Record<string, unknown>): Answer => ({ kind: 'ok', data: { ok: true, punch: over } });
const recorded = (mode: 'in' | 'out', over: Record<string, unknown> = {}) => punch({ kind: 'recorded', mode, at: NOW, timeLabel: '14:00', siteName: 'Site A', firstEver: false, ...over });
const lost: Answer = { kind: 'network' };
const failed = (errorKey: string): Answer => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as unknown as Answer;
const INPUT = { token: 'att_x', location: { latitude: 1, longitude: 2, accuracy: 3 }, gpsError: null };

function setup() {
  const calls: { request: ApiRequest; answer: ReturnType<typeof deferred<Answer>> }[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  let device = 0;
  const store = createAttendanceStore({
    clock: createServerClock({ mono: () => device, wall: () => device, monoCountsSleep: true }),
    call: (request) => {
      const answer = deferred<Answer>();
      calls.push({ request, answer });
      return answer.promise;
    },
    setTimer: (fn, ms) => (timers.set((id += 1), { fn, ms }), id),
    clearTimer: (handle) => void timers.delete(handle as number),
    onSessionDoubt: () => undefined,
  });
  return {
    store,
    calls,
    timers,
    pass: (ms: number) => (device += ms),
    async answer(index: number, result: Answer) {
      calls[index].answer.resolve(result);
      await tick();
      await tick();
    },
    routes: () => calls.map(({ request }) => `${request.method} ${request.path}`),
    body: (index: number) => calls[index].request.body as { mode: string; basis: string | null },
    kind: () => panelOf(store.getState()).kind,
    capture: () => store.getState().capture,
  };
}
async function opened(first: Answer, mode: 'in' | 'out') {
  const kit = setup();
  kit.store.enter('o1:u1');
  kit.store.shown(true);
  await kit.answer(0, first);
  kit.store.openCapture(mode);
  assert.equal(kit.capture()?.mode, mode);
  const send = () => {
    const box: { outcome: PunchOutcome | null } = { outcome: null };
    void kit.store.submitPunch(kit.capture()!.id, INPUT).then((outcome) => (box.outcome = outcome));
    return box;
  };
  return { ...kit, send };
}

test('기준 — 출근은 마지막 근무, 퇴근은 지금 근무. 못 읽은 것은 null 이 아니라 「모름」', () => {
  const data = (over: Record<string, unknown>) => parseAttendance(response(over)) as AttendanceData;
  assert.equal(basisOf('in', data({ lastSessionId: ok(A) })), A);
  assert.equal(basisOf('in', data({})), null);
  assert.equal(basisOf('in', data({ lastSessionId: failedSection })), undefined);
  assert.equal(basisOf('out', data({ clock: ok({ ...working, sessionId: B }) })), B);
  assert.equal(basisOf('out', data({ clock: failedSection })), undefined);
  assert.equal(basisOf('out', data({})), null);
  assert.equal(basisOf('in', null), undefined);
});

test('확인 판정 — 상황표 전부', () => {
  const sentAt = Date.parse(NOW);
  const table: [mode: 'in' | 'out', basis: string | null, over: Record<string, unknown>, kind: string][] = [
    ['in', A, { lastSessionId: ok(A) }, 'not_recorded'],
    ['in', null, {}, 'not_recorded'],
    ['in', A, { clock: ok({ ...working, sessionId: B, clockInAt: at(1) }), lastSessionId: ok(B) }, 'done'],
    // 보내기 전에 다른 기기 · 관리자가 만든 근무 — 내 성공이 아니다.
    ['in', A, { clock: ok({ ...working, sessionId: B, clockInAt: at(-3) }), lastSessionId: ok(B) }, 'changed'],
    ['in', A, { clock: ok({ ...working, sessionId: B, clockInAt: null }), lastSessionId: ok(B) }, 'changed'],
    ['in', A, { clock: ok({ ...working, sessionId: A }), lastSessionId: ok(A) }, 'changed'],
    ['in', A, { lastSessionId: ok(B) }, 'changed'],
    ['in', A, { clock: failedSection, lastSessionId: ok(A) }, 'unsure'],
    ['in', A, { lastSessionId: failedSection }, 'unsure'],
    ['out', A, { clock: ok({ ...working, sessionId: A }), lastSessionId: ok(A) }, 'not_recorded'],
    ['out', A, { clock: ok({ ...working, sessionId: A }), lastSessionId: ok(A), lastSession: last('open') }, 'not_recorded'],
    // 두 구역이 어긋났다 — 읽는 사이 퇴근이 저장됐다. 기록되지 않았다고 하지 않는다.
    ['out', A, { clock: ok({ ...working, sessionId: A }), lastSessionId: ok(A), lastSession: left }, 'unsure'],
    ['out', A, { clock: ok({ ...working, sessionId: B }), lastSessionId: ok(B) }, 'changed'],
    ['out', A, { lastSessionId: ok(A), lastSession: left }, 'closed'],
    // 정상 퇴근으로 확인되지 않으면 「퇴근이 기록돼 있어요」라고 하지 않는다.
    ['out', A, { lastSessionId: ok(A) }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), abandoned: failedSection }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), lastSession: failedSection }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), lastSession: last('later') }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), lastSession: last('completed') }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), lastSession: last('open') }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), lastSession: { ...left, data: { ...left.data as object, sessionId: B } } }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), lastSession: last('invalid') }, 'voided'],
    ['out', A, { lastSessionId: ok(A), lastSession: last('abandoned') }, 'lapsed'],
    ['out', A, { lastSessionId: ok(A), lastSession: last('reopened') }, 'changed'],
    // 두 구역을 읽는 사이 출근이 들어왔다 — 끝난 다른 근무로 단정하지 않는다.
    ['in', B, { lastSessionId: ok(A), lastSession: last('open') }, 'unsure'],
    ['out', A, { lastSessionId: ok(A), abandoned: ok([{ sessionId: A, operatingDate: '2027-03-03' }]) }, 'changed'],
    ['out', A, { lastSessionId: ok(B) }, 'changed'],
    ['out', A, { clock: failedSection }, 'unsure'],
    ['out', A, { lastSessionId: failedSection }, 'unsure'],
  ];
  for (const [mode, basis, over, kind] of table) assert.equal(punchVerdict({ mode, basis, sentAt }, parseAttendance(response(over))).kind, kind, `${mode} ${JSON.stringify(over)}`);
  assert.equal(punchVerdict({ mode: 'in', basis: A, sentAt }, null).kind, 'unsure');
  const edge = (ms: number) =>
    punchVerdict({ mode: 'in', basis: A, sentAt }, parseAttendance(response({ clock: ok({ ...working, sessionId: B, clockInAt: new Date(sentAt - ms).toISOString() }) }))).kind;
  assert.equal(edge(PUNCH_SKEW_MS), 'done');
  assert.equal(edge(PUNCH_SKEW_MS + 1), 'changed');
});

test('답 읽기 — 방향이 다르거나 시각이 없으면 성공이 아니고, 까닭 11개를 모두 안다', () => {
  const read = (over: Record<string, unknown>, mode: 'in' | 'out' = 'in') => parsePunchAnswer({ ok: true, punch: over }, mode);
  const base = { mode: 'in', at: NOW, timeLabel: '14:00', siteName: 'Site A' };
  assert.deepEqual(read({ kind: 'recorded', ...base, firstEver: true }), { kind: 'done', punch: { ...base, firstEver: true, dateLabel: null } });
  assert.deepEqual(read({ kind: 'already_recorded', ...base, siteName: null }), { kind: 'done', punch: { ...base, siteName: null, firstEver: false, dateLabel: null } });
  // 날짜도 서버 글자 — 홈의 「오늘」은 어제일 수 있다.
  const dated = read({ kind: 'recorded', ...base, dateLabel: '3월 5일 금요일' });
  assert.equal(dated.kind === 'done' && dated.punch.dateLabel, '3월 5일 금요일');
  for (const bad of [{ ...base, mode: 'out' }, { ...base, at: 'x' }, { ...base, timeLabel: '' }]) assert.equal(read({ kind: 'recorded', ...bad }).kind, 'unknown');
  for (const value of [null, {}, { punch: null }, { punch: { kind: 'new_kind' } }]) assert.equal(parsePunchAnswer(value, 'in').kind, 'unknown');
  for (const reason of ATTENDANCE_PUNCH_REASONS) {
    const kind = reason === 'error' ? 'unknown' : reason === 'state_changed' ? 'state_changed' : 'refused';
    assert.equal(read({ kind: 'refused', reason }).kind, kind, reason);
  }
  assert.equal(read({ kind: 'refused', reason: 'next_year' }).kind, 'unknown');
});

for (const kind of ['recorded', 'already_recorded'] as const) {
  test(`${kind} — 답의 시각 · 장소로 완료, 요청은 한 번. 닫으면 새 상태를 읽는다`, async () => {
    const kit = await opened(idle(), 'in');
    const sent = kit.send();
    assert.deepEqual(parseAttendancePunchRequest(kit.body(1)), { ok: true, value: { mode: 'in', ...INPUT, basis: A } });
    assert.equal(kit.store.writing(), true);
    await kit.answer(1, recorded('in', { kind }));
    assert.equal(sent.outcome?.kind, 'done');
    assert.deepEqual(kit.routes(), ['GET attendance', 'POST attendance/punches']);
    kit.store.closeCapture();
    assert.equal(kit.capture(), null);
    assert.equal(kit.kind(), 'loading');
    await kit.answer(2, open(B));
    assert.equal(kit.kind(), 'working');
    assert.equal(kit.store.writing(), false);
  });
}

test('두 번 보내도 요청은 하나다', async () => {
  const kit = await opened(open(A), 'out');
  kit.send();
  const second = kit.send();
  await tick();
  assert.equal(second.outcome?.kind, 'dropped');
  assert.equal(kit.calls.length, 2);
  assert.equal(kit.body(1).basis, A);
});

test('답을 못 받음 — 다시 보내지 않고 읽어서 정한다', async () => {
  for (const bad of [lost, failed('failed'), punch({ kind: 'refused', reason: 'error' }), punch({ kind: 'later' }), { kind: 'maintenance' } as Answer]) {
    const kit = await opened(idle(), 'in');
    const sent = kit.send();
    await kit.answer(1, bad);
    assert.equal(sent.outcome, null);
    await kit.answer(2, open(B, { clockInAt: at(1), clockInTimeLabel: '14:01' }));
    assert.deepEqual(kit.routes(), ['GET attendance', 'POST attendance/punches', 'GET attendance']);
    assert.deepEqual(sent.outcome, { kind: 'done', punch: { mode: 'in', at: at(1), timeLabel: '14:01', siteName: 'Site A', firstEver: false, dateLabel: '3월 4일 목요일' } });
  }
  const kit = await opened(idle(), 'in');
  const sent = kit.send();
  await kit.answer(1, lost);
  await kit.answer(2, idle());
  assert.deepEqual(sent.outcome, { kind: 'not_recorded', why: 'network' });
  // 다시 찍기 — 같은 기준.
  kit.send();
  assert.equal(kit.body(3).basis, A);
});

test('답도 확인도 못 받음 — 「다시 확인」은 읽기만 하고, 나갔다 다시 찍어도 처음 기준이다', async () => {
  const kit = await opened(open(A), 'out');
  const sent = kit.send();
  await kit.answer(1, lost);
  await kit.answer(2, lost);
  assert.equal(sent.outcome?.kind, 'unsure');
  // 뒤의 홈은 근무 중이라고 우기지 않는다.
  assert.equal(kit.kind(), 'unread');
  const box: { outcome: PunchOutcome | null } = { outcome: null };
  const recheck = () => void kit.store.recheckPunch(kit.capture()!.id).then((outcome) => (box.outcome = outcome));
  recheck();
  await kit.answer(3, lost);
  assert.equal(box.outcome?.kind, 'unsure');
  assert.equal(kit.routes().filter((route) => route.startsWith('POST')).length, 1);

  kit.store.closeCapture();
  await kit.answer(4, lost);
  kit.store.openCapture('out');
  kit.send();
  assert.equal(kit.body(5).basis, A);
  await kit.answer(5, punch({ kind: 'already_recorded', mode: 'out', at: NOW, timeLabel: '13:59', siteName: null }));
  kit.store.closeCapture();
  await kit.answer(6, open(B));
  // 읽기에 성공하면 옛 기준은 잊는다.
  kit.store.openCapture('out');
  kit.send();
  assert.equal(kit.body(7).basis, B);
});

test('다시 확인해서 기록이 보이면 그때 끝난다', async () => {
  const kit = await opened(open(A), 'out');
  kit.send();
  await kit.answer(1, lost);
  await kit.answer(2, lost);
  const box: { outcome: PunchOutcome | null } = { outcome: null };
  void kit.store.recheckPunch(kit.capture()!.id).then((outcome) => (box.outcome = outcome));
  await kit.answer(3, get({ lastSessionId: ok(A), lastSession: left }));
  assert.deepEqual(box.outcome, { kind: 'closed', timeLabel: '14:01' });
});

test('상태를 못 읽은 채 열면 먼저 읽고, 그래도 모르면 보내지 않는다', async () => {
  const unread = get({ clock: failedSection, lastSessionId: failedSection });
  const kit = await opened(unread, 'in');
  const sent = kit.send();
  assert.equal(kit.routes()[1], 'GET attendance');
  await kit.answer(1, unread);
  assert.equal(sent.outcome?.kind, 'not_recorded');
  assert.equal(kit.calls.length, 2);
  kit.send();
  await kit.answer(2, idle(B));
  assert.equal(kit.body(3).basis, B);

  // 퇴근인데 닫을 근무가 없다 — 보낼 기준이 없으니 서버 규칙과 같은 안내로 끝낸다.
  const out = await opened(unread, 'out');
  const none = out.send();
  await out.answer(1, idle(A));
  assert.equal(none.outcome?.kind === 'refused' && none.outcome.refusal.reason, 'no_session');
  assert.equal(out.calls.length, 2);
});

test('state_changed — 저장된 것이 없고, 스스로 다시 보내지 않는다', async () => {
  const kit = await opened(open(A), 'out');
  const sent = kit.send();
  await kit.answer(1, punch({ kind: 'refused', reason: 'state_changed' }));
  assert.equal(sent.outcome?.kind, 'changed');
  assert.equal(kit.calls.length, 2);
  kit.store.closeCapture();
  await kit.answer(2, open(B));
  assert.equal(kit.kind(), 'working');
});

test('보내는 중에 닫으면 — 늦은 답은 버리고, 홈에서 바로 · 몇 초 뒤 다시 읽는다', async () => {
  const kit = await opened(idle(), 'in');
  const sent = kit.send();
  kit.store.closeCapture();
  assert.equal(kit.kind(), 'loading');
  assert.equal(kit.calls[1].request.signal?.aborted, true);
  await kit.answer(1, recorded('in'));
  assert.equal(sent.outcome?.kind, 'dropped');
  assert.equal(kit.kind(), 'loading');
  await kit.answer(2, idle());
  const follow = [...kit.timers.values()].find(({ ms }) => ms === ATTENDANCE_FOLLOW_UP_MS);
  follow!.fn();
  await kit.answer(3, open(B));
  assert.equal(kit.kind(), 'working');
});

test('다른 화면으로 가면 촬영이 닫히고, 돌아오면 두 번 읽는다', async () => {
  const kit = await opened(idle(), 'in');
  kit.send();
  kit.store.shown(false);
  assert.equal(kit.capture(), null);
  assert.equal(kit.store.writing(), false);
  kit.store.shown(true);
  await kit.answer(2, open(B));
  assert.equal(kit.kind(), 'working');
  assert.ok([...kit.timers.values()].some(({ ms }) => ms === ATTENDANCE_FOLLOW_UP_MS));
});

test('앱이 뒤로 간 사이에 온 답은 버리지 않는다 — 돌아오면 결과가 보인다', async () => {
  const kit = await opened(idle(), 'in');
  const sent = kit.send();
  kit.store.paused();
  await kit.answer(1, recorded('in'));
  assert.equal(sent.outcome?.kind, 'done');
  assert.notEqual(kit.capture(), null);
});

test('회사 바꾸기 · 로그아웃 · 401 — 촬영이 닫히고 앞 회사의 답은 새 회사에 닿지 않는다', async () => {
  for (const leave of ['company', 'logout', '401'] as const) {
    const kit = await opened(idle(), 'in');
    const sent = kit.send();
    if (leave === 'company') kit.store.enter('o2:u1');
    if (leave === 'logout') kit.store.leave();
    await kit.answer(1, leave === '401' ? failed('unauthorized') : lost);
    assert.equal(sent.outcome?.kind, 'dropped', leave);
    assert.equal(kit.capture(), null, leave);
    if (leave !== 'company') continue;
    await kit.answer(2, idle(B));
    kit.store.openCapture('in');
    kit.send();
    assert.equal(kit.body(3).basis, B);
  }
});

test('찍는 중에는 퇴근 안내가 위에 뜨지 않고, 안 보이거나 이미 열렸으면 새로 열지 않는다', async () => {
  const kit = await opened(open(A), 'out');
  const { id } = kit.capture()!;
  kit.store.openCapture('in');
  assert.equal(kit.capture()!.id, id);
  kit.store.paused();
  kit.store.resumed();
  const asks = { reminder: ok({ sessionId: A, timeLabel: '13:00' }) };
  await kit.answer(1, get({ clock: ok({ ...working, sessionId: A }), lastSessionId: ok(A), ...asks }));
  assert.equal(kit.store.getState().prompt, null);
  kit.store.closeCapture();
  await kit.answer(2, get({ clock: ok({ ...working, sessionId: A }), lastSessionId: ok(A), ...asks }));
  assert.equal(kit.store.getState().prompt?.sessionId, A);
  kit.store.shown(false);
  kit.store.openCapture('in');
  assert.equal(kit.capture(), null);
});

test('통화 때문에 비키는 사이 온 거절은 홈에 한 줄로 남고, 다음에 무엇을 하면 사라진다', async () => {
  const kit = await opened(idle(), 'in');
  kit.send();
  await kit.answer(1, punch({ kind: 'refused', reason: 'radius' }));
  kit.store.stepAside('거절 까닭');
  assert.equal(kit.capture(), null);
  assert.equal(kit.store.getState().note, '거절 까닭');
  await kit.answer(2, idle());
  assert.equal(kit.store.getState().note, '거절 까닭');
  kit.store.openCapture('in');
  assert.equal(kit.store.getState().note, null);
  kit.store.stepAside(null);
  assert.equal(kit.store.getState().note, null);
  kit.store.openCapture('in');
  kit.store.stepAside('거절 까닭');
  kit.store.enter('o2:u1');
  assert.equal(kit.store.getState().note, null);
});

/** 답을 잃고, 확인도 옛 상태라 「기록되지 않음」인 채 통화에 비킨다. */
async function steppedAside(mode: 'in' | 'out', before: Answer) {
  const kit = await opened(before, mode);
  const box = kit.send();
  await kit.answer(1, lost);
  await kit.answer(2, before);
  assert.equal(box.outcome?.kind, 'not_recorded');
  kit.store.stepAside('기록되지 않음');
  await kit.answer(3, before);
  assert.equal(kit.store.getState().note, '기록되지 않음');
  return kit;
}

test('비킨 뒤 늦게 저장됐다 — 홈과 어긋나는 한 줄은 지운다', async () => {
  const cases: [mode: 'in' | 'out', before: Answer, after: Answer, note: string | null][] = [
    ['in', idle(), open(B), null],
    ['in', idle(), idle(B), null],
    ['out', open(A), idle(A), null],
    ['out', open(A), open(B), null],
    ['in', idle(), idle(), '기록되지 않음'],
    ['out', open(A), open(A, { state: 'on_break' }), '기록되지 않음'],
    ['in', idle(), get({ clock: failedSection, lastSessionId: failedSection }), '기록되지 않음'],
  ];
  for (const [index, [mode, before, after, note]] of cases.entries()) {
    const kit = await steppedAside(mode, before);
    // 사람이 당긴 것이 아니라 앱이 돌아와 스스로 읽는다.
    kit.store.paused();
    kit.store.resumed();
    await kit.answer(4, after);
    assert.equal(kit.store.getState().note, note, String(index));
  }
});

test('근태를 떠나면 한 줄도 지운다', async () => {
  const kit = await steppedAside('in', idle());
  kit.store.shown(false);
  assert.equal(kit.store.getState().note, null);
});
