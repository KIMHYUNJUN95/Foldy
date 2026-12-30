import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { formatAttendanceDistance } from '../../../../../../src/lib/attendance-format-distance.ts';
import { LOCALES, attendanceCopyFor, copyFor } from '../../../i18n/copy.ts';
import type { RefusedPunch } from '../../parse.ts';
import { distanceText, gpsPill, resultView, scanHint } from '../result.ts';
import type { ShownOutcome } from '../flow.ts';

const c = attendanceCopyFor('ko');
const t = copyFor('ko');
const refused = (reason: RefusedPunch['reason'], over: Partial<RefusedPunch> = {}): Exclude<ShownOutcome, { kind: 'done' }> => ({
  kind: 'refused',
  refusal: { reason, siteName: null, distanceMeters: null, radiusMeters: null, stale: null, early: null, ...over },
});

test('거리 글이 웹과 같다', () => {
  for (const meters of [0, 4.4, 86, 999, 999.6, 1000, 1049, 1050, 1400, 9949, 9950, 9999, 10_000, 12_499, 999_500, 1_234_567]) assert.equal(distanceText(meters), formatAttendanceDistance(meters), String(meters));
});

test('상황표 — 까닭마다 제목 · 큰 단추 · 링크', () => {
  const table: [ReturnType<typeof refused>, title: string, action: string, href: string | null, tone: string][] = [
    [refused('radius'), c.resultRadiusTitle, 'retry', '/mobile/attendance/correction', 'bad'],
    [refused('gps'), t.punchGpsTitle, 'retry', '/mobile/attendance/correction', 'bad'],
    [refused('qr'), c.resultQrTitle, 'retry', '/mobile/attendance/correction', 'bad'],
    [refused('open_session'), c.resultOpenSessionTitle, 'home', null, 'warn'],
    [refused('no_session'), c.resultNoSessionTitle, 'home', '/mobile/attendance/correction', 'warn'],
    [refused('open_break'), c.resultOpenBreakTitle, 'home', null, 'warn'],
    [refused('month_finalized'), c.resultMonthFinalizedTitle, 'home', null, 'warn'],
    [refused('too_early'), c.tooEarlyTitle, 'home', '/mobile/attendance/correction', 'warn'],
    [refused('stale_session', { stale: { id: 'a b', dateLabel: '3월 3일' } }), '3월 3일 퇴근 기록이 없어요', 'home', '/mobile/attendance/correction?sessionId=a%20b', 'warn'],
    [{ kind: 'not_recorded', why: 'network' }, '기록되지 않았어요', 'retry', '/mobile/attendance/correction', 'bad'],
    [{ kind: 'not_recorded', why: 'generic' }, c.resultGenericTitle, 'retry', null, 'bad'],
    [{ kind: 'unsure' }, '기록됐는지 확인하지 못했어요', 'recheck', null, 'warn'],
    [{ kind: 'changed' }, t.punchChangedTitle, 'home', null, 'warn'],
    [{ kind: 'closed', timeLabel: '18:02' }, t.punchClosedTitle, 'home', null, 'ok'],
    [{ kind: 'lapsed', id: 'a b', dateLabel: '3월 3일' }, '3월 3일 퇴근 기록이 없어요', 'home', '/mobile/attendance/correction?sessionId=a%20b', 'warn'],
    [{ kind: 'voided' }, '이 근무는 무효 처리됐어요', 'home', '/mobile/attendance/correction', 'warn'],
  ];
  assert.deepEqual(resultView({ kind: 'closed', timeLabel: '18:02' }, 'ok', c, t).lines, ['18:02 퇴근']);
  for (const [outcome, title, action, href, tone] of table) {
    const view = resultView(outcome, 'ok', c, t);
    assert.deepEqual([view.title, view.primary.action, view.link?.href ?? null, view.tone], [title, action, href, tone]);
  }
});

test('숫자 · 시각을 채우고, 서버가 안 준 값은 자리만 남긴다', () => {
  assert.deepEqual(resultView(refused('radius', { siteName: 'Site A', radiusMeters: 80, distanceMeters: 1400 }), 'ok', c, t).lines, ['Site A 반경 80m 밖이에요', '지금 약 1.4km 떨어져 있어요']);
  assert.deepEqual(resultView(refused('too_early', { early: { startLabel: '09:00', opensAtLabel: '08:55', minutesLeft: 65 } }), 'ok', c, t).lines[0], '출근 버튼은 08:55에 열려요 · 1시간 5분 남았어요');
  assert.deepEqual(resultView(refused('too_early'), 'ok', c, t).lines, []);
  for (const locale of LOCALES) {
    const [ac, at] = [attendanceCopyFor(locale), copyFor(locale)];
    const filled = refused('radius', { siteName: 'A', radiusMeters: 1, distanceMeters: 1 });
    for (const outcome of [filled, refused('stale_session'), refused('too_early', { early: { startLabel: 'a', opensAtLabel: 'b', minutesLeft: 0 } })]) {
      const view = resultView(outcome, 'ok', ac, at);
      assert.doesNotMatch([view.title, ...view.lines, view.link?.label].join(' '), /\{\w+\}/, locale);
    }
  }
});

test('위치 거절 — 권한이 있는 사람에게 권한이 꺼졌다고 하지 않는다. 설정은 앱에서 못 바꿀 때만', () => {
  const rows = (['denied', 'blocked', 'coarse', 'off', 'unavailable', 'ok'] as const).map((gps) => {
    const view = resultView(refused('gps'), gps, c, t);
    return [gps, view.title === c.resultGpsTitle, view.settings];
  });
  assert.deepEqual(rows, [['denied', true, false], ['blocked', true, true], ['coarse', false, true], ['off', false, false], ['unavailable', false, false], ['ok', false, false]]);
  assert.deepEqual(gpsPill('blocked', c, t), { text: c.gpsDenied, tone: 'bad' });
  assert.equal(gpsPill('pending', c, t).tone, 'wait');
});

test('제목 아래 한 줄은 웹과 같은 차례', () => {
  const at = (over: Partial<Parameters<typeof scanHint>[0]>) => scanHint({ camera: 'on', stage: 'scan', outcome: null, ...over }, c);
  assert.equal(at({}), c.captureHintScan);
  assert.equal(at({ camera: 'failed' }), c.captureHintCamera);
  assert.equal(at({ stage: 'sending' }), c.captureHintSubmitting);
  assert.equal(at({ stage: 'result', outcome: refused('too_early') }), c.landingScanned);
});

test('웹 결과 시트가 그리는 문구 열쇠를 모두 쓴다', () => {
  const web = readFileSync(new URL('../../../../../../src/components/attendance/attendance-capture.tsx', import.meta.url), 'utf8');
  const sheet = web.slice(web.indexOf('export function ResultSheet('), web.indexOf('export function ClockDone('));
  const app = readFileSync(new URL('../result.ts', import.meta.url), 'utf8');
  // 성공 줄은 완료 화면이 대신하고, 브라우저 설정 안내는 앱 문구(기기 설정)로 바꿨다.
  const skipped = new Set(['resultOutTitle', 'resultInTitle', 'resultLine', 'resultConfirm', 'resultGpsHint']);
  const missing = [...new Set([...sheet.matchAll(/copy\.(\w+)/g)].map(([, key]) => key))].filter((key) => !skipped.has(key) && !app.includes(`c.${key}`));
  assert.deepEqual(missing, []);
});
