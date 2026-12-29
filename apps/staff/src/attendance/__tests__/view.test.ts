import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { attendanceCopyFor, navLabel } from '../../i18n/copy.ts';
import { parseAttendance, type AttendanceData } from '../parse.ts';
import type { AttendanceState } from '../store.ts';
import { breakOrdinal, idCardText, leftParts, minutesText, monthOf, noticesOf, panelOf, problemText, ringSpoken, ringTimes, sourceText, todayLog } from '../view.ts';
import { NOW, at, gate, ok, response, resting, working } from './fixtures.ts';

const t = attendanceCopyFor('ko');
const now = Date.parse(NOW);
const data = (over: Record<string, unknown> = {}): AttendanceData => {
  const parsed = parseAttendance(response(over));
  assert.ok(parsed);
  return parsed;
};
const clockOf = (raw: unknown) => {
  const { clock } = data({ clock: ok(raw) });
  assert.ok(clock.status === 'ok');
  return clock.data;
};
const error = { status: 'error' };

test('상태표', () => {
  const kind = (phase: AttendanceState['phase'], body: AttendanceData | null) => {
    const panel = panelOf({ phase, data: body });
    return panel.kind === 'problem' ? `problem:${panel.failure}` : panel.kind;
  };
  assert.equal(kind('idle', null), 'loading');
  assert.equal(kind('loading', null), 'loading');
  assert.equal(kind('offline', null), 'problem:offline');
  assert.equal(kind('maintenance', null), 'problem:maintenance');
  assert.equal(kind('denied', null), 'problem:denied');
  // 서버 오류 — 근무 중인지 모른다. 「출근 전」이 아니다.
  assert.equal(kind('error', null), 'unread');
  assert.equal(kind('ready', data({ clock: error })), 'unread');
  assert.equal(kind('ready', data()), 'idle');
  assert.equal(kind('ready', data({ clock: ok(working) })), 'working');
  assert.equal(kind('ready', data({ clock: ok(resting) })), 'on_break');
});

test('막기를 못 읽으면 잠그지 않는다', () => {
  const panel = panelOf({ phase: 'ready', data: data({ gate: error }) });
  assert.ok(panel.kind === 'idle' && panel.gate === null);
  const locked = panelOf({ phase: 'ready', data: data({ gate: ok(gate) }) });
  assert.ok(locked.kind === 'idle' && locked.gate?.opensAtLabel === '14:10');
});

test('흐르는 숫자 — 서버의 지금으로 센다', () => {
  assert.deepEqual(ringTimes(clockOf(working), now + 5_000), { big: '02:30', sec: '05', pct: (150 * 60 + 5) / 28_800, workedMinutes: 150, breakNow: '00:00', breakTotal: '00:00' });
  // 휴게 중: 150분 - 끝난 휴게 10분 - 지금 휴게 10분.
  const rest = ringTimes(clockOf(resting), now);
  assert.deepEqual([rest.big, rest.sec, rest.breakNow, rest.breakTotal], ['02:10', null, '10:00', '00:20']);
  assert.equal(ringTimes(clockOf({ ...working, clockInAt: at(-600) }), now).pct, 1);
  // 앞선 시각이어도 음수가 되지 않고, 출근 시각을 모르면 00:00 으로 세지 않는다.
  assert.equal(ringTimes(clockOf({ ...working, clockInAt: at(3) }), now).big, '00:00');
  const unknown = ringTimes(clockOf({ ...working, clockInAt: null }), now);
  assert.deepEqual([unknown.big, unknown.sec, unknown.workedMinutes], ['--:--', null, null]);
});

test('고리는 한 덩어리로 읽히고 초는 읽지 않는다', () => {
  const clock = clockOf(working);
  const spoken = (offset: number) => ringSpoken(t, clock, ringTimes(clock, now + offset));
  assert.equal(spoken(0), spoken(30_000));
  assert.ok(spoken(0).startsWith(t.ringWorking) && spoken(0).includes(minutesText(150, t)));
});

test('급여 · 근무 시간 — 못 읽음은 「없음」과 다르다', () => {
  assert.deepEqual(monthOf(data()), { failed: false, hours: '12시간', pay: '¥34,567' });
  assert.deepEqual(monthOf(data({ month: { status: 'empty' } })), { failed: false, hours: null, pay: null });
  assert.equal(monthOf(data({ month: error })).failed, true);
  assert.equal(monthOf(null).failed, true);
});

test('안내 — 순서는 퇴근 미기록 · 주 28시간, 못 읽은 안내는 그리지 않는다', () => {
  const all = noticesOf(t, data({ abandoned: ok([{ sessionId: 'a', operatingDate: '2027-03-01' }, { sessionId: 'b', operatingDate: '2027-03-02' }]), weekly: ok({ status: 'over', minutes: 1710 }) }));
  assert.deepEqual(all.map(({ key, over }) => [key, over]), [['abandoned', false], ['weekly', true]]);
  assert.ok(all[0].body.includes('2027-03-01, 2027-03-02'));
  assert.ok(all[1].title.includes('28') && all[1].title.includes('30') && !all[1].title.includes('{'));
  assert.deepEqual(noticesOf(t, data({ abandoned: error, weekly: error })), []);
  assert.deepEqual(noticesOf(t, null), []);
  assert.equal(idCardText(t, data({ idCard: error }).idCard), null);
  assert.equal(idCardText(t, data({ idCard: ok({ kind: 'expired' }) }).idCard)?.expired, true);
  assert.equal(idCardText(t, data({ idCard: ok({ kind: 'expiring', days: 0 }) }).idCard)?.title, t.idCardExpiringTodayTitle);
  assert.ok(idCardText(t, data({ idCard: ok({ kind: 'expiring', days: 12 }) }).idCard)?.title.includes('12'));
});

test('오늘 기록 — 근무 중에만, 휴게가 없으면 출근 줄이 지금이다', () => {
  const log = (clock: unknown) => todayLog(t, panelOf({ phase: 'ready', data: data({ clock }) })).map(({ key, now: current, time }) => [key, current, time]);
  assert.deepEqual(log(ok(working)), [['in', true, '11:30']]);
  assert.deepEqual(log(ok({ ...working, breakCount: 1, closedBreakSeconds: 890 })), [['breaks', false, ''], ['in', false, '11:30']]);
  assert.deepEqual(log(ok(resting)), []);
  assert.deepEqual(log({ status: 'empty' }), []);
});

test('세 언어 모두 자리표시가 남지 않는다', () => {
  for (const locale of ['ko', 'ja', 'en'] as const) {
    const copy = attendanceCopyFor(locale);
    const lines = [
      breakOrdinal(copy, 2),
      minutesText(80, copy),
      ...leftParts({ unit: 'minute', hours: 1, minutes: 0 }, copy).flat().map(String),
      sourceText('default', copy) ?? '',
      ...noticesOf(copy, data({ weekly: ok({ status: 'near', minutes: 1500 }), abandoned: ok([{ sessionId: 'a', operatingDate: 'd' }]) })).flatMap(({ title, body }) => [title, body]),
      ...(['network', 'generic', 'no_session', 'already_on_break', 'no_open_break'] as const).map((problem) => problemText(copy, problem)),
      ...todayLog(copy, panelOf({ phase: 'ready', data: data({ clock: ok({ ...working, breakCount: 1 }) }) })).map(({ text }) => text),
    ];
    for (const line of lines) assert.ok(line.length > 0 && !/[{}]|undefined/.test(line), `${locale}: ${line}`);
    assert.ok(breakOrdinal(copy, 2).includes('2'));
  }
  assert.equal(sourceText(null, t), null);
});

test('제목은 웹 근태 화면의 큰 제목과 같다 — 하단 탭의 짧은 이름이 아니다', () => {
  const read = (path: string) => readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');
  // 웹: 큰 제목은 `navTerms.mobile.attendance` 이고, 스크롤 뒤 작은 제목은 셸이 그 h1 의 글을 그대로 쓴다.
  assert.ok(read('src/components/attendance/attendance-home.tsx').includes('<h1 className="greet__h">{navTerms.mobile.attendance[resolveLocale(locale)]}</h1>'));
  assert.ok(read('src/components/shell/mobile-shell.tsx').includes('setCompactTitle((el.dataset.compactTitle ?? el.textContent'));
  const terms = read('src/lib/navigation-terms.ts');
  assert.match(terms, /mobile: \{\s*\.\.\.original\.mobile, \.\.\.common,/);
  const [, common] = /const common = \{([\s\S]*?)\n\}/.exec(terms) ?? [];
  const names = (['ko', 'ja', 'en'] as const).map((locale) => `"${navLabel(locale, 'attendance')}"`).join(', ');
  assert.ok(common.includes(`attendance: term(${names})`), names);
  const screen = read('apps/staff/src/attendance/AttendanceScreen.tsx');
  assert.ok(screen.includes('const title = navLabel(locale, ATTENDANCE_SCREEN_ID)') && screen.includes('compactTitle={{ text: title,'));
});
