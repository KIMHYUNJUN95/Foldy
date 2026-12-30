import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { ATTENDANCE_HREF, CAPTURE_PATH, attendanceCanSwitch, attendanceSwap, backFromMenu, canRevertTo, isAttendanceSub, isCapture, leavesCapture, matchAttendance, menuOpener, watchesAttendance, withoutQrToken } from '../attendance.ts';
import { nativePathStep } from '../paneState.ts';
import { resolveHref, servedRoutes, type NativeRoute } from '../nativeRoutes.ts';

const route: NativeRoute = { id: 'attendance', match: matchAttendance };

test('네이티브가 맡는 주소는 근태 홈 하나 — 하위 화면은 모두 웹이다', () => {
  for (const href of ['/mobile/attendance', '/mobile/attendance/', '/mobile/attendance?from=push']) assert.equal(resolveHref(href, [route]).kind, 'native', href);
  for (const sub of ['capture?mode=in', 'capture?token=x', 'history', 'pay', 'correction?sessionId=1', 'leave', 'roster', 'transport']) assert.equal(resolveHref(`/mobile/attendance/${sub}`, [route]).kind, 'web', sub);
  assert.equal(resolveHref('/mobile/attendances', [route]).kind, 'web');
});

test('서버 스위치가 꺼져 있으면 웹이다', () => {
  const screens = [{ ...route, server: 'attendance' as const }];
  assert.equal(resolveHref(ATTENDANCE_HREF, servedRoutes(screens, [])).kind, 'web');
  assert.equal(resolveHref(ATTENDANCE_HREF, servedRoutes(screens, ['home'])).kind, 'web');
  assert.equal(resolveHref(ATTENDANCE_HREF, servedRoutes(screens, ['attendance'])).kind, 'native');
});

test('QR 토큰은 근태 주소에서만, 어떤 모양이어도 빠진다', () => {
  assert.equal(withoutQrToken('/mobile/attendance/capture?mode=in&token=att_1'), '/mobile/attendance/capture?mode=in');
  assert.equal(withoutQrToken('/mobile/attendance/capture?token=att_1'), ATTENDANCE_HREF);
  assert.equal(withoutQrToken('https://app.example/mobile/attendance//capture?token=a'), 'https://app.example/mobile/attendance');
  assert.equal(withoutQrToken('https://app.example/mobile/attendance/capture?token=a&x=1#y'), 'https://app.example/mobile/attendance');
  assert.equal(withoutQrToken('/mobile/attendance/capture'), '/mobile/attendance/capture');
  assert.equal(withoutQrToken('https://app.example/mobile/attendance/capture?token=a&mode=out#x'), 'https://app.example/mobile/attendance/capture?mode=out#x');
  assert.equal(withoutQrToken('/mobile/attendance/capture?%74oken=a&TOKEN=b&token=c&token'), ATTENDANCE_HREF);
  assert.equal(withoutQrToken('/mobile/attendance/capture?mode=in&%E0%A4%A=1&token=a'), '/mobile/attendance/capture?mode=in&%E0%A4%A=1');
  assert.equal(withoutQrToken('/mobile/attendance/correction?sessionId=1'), '/mobile/attendance/correction?sessionId=1');
  assert.equal(withoutQrToken('/mobile/orders?token=keep'), '/mobile/orders?token=keep');
  assert.equal(withoutQrToken(''), '');
});

test('스위치가 바뀌어도 쓰는 중에는 바꾸지 않는다', () => {
  const calm = { toNative: true, watching: false, path: undefined, sheet: false, writing: false };
  assert.equal(attendanceCanSwitch(calm), true);
  assert.equal(attendanceCanSwitch({ ...calm, path: '/mobile/attendance?x=1' }), true);
  assert.equal(attendanceCanSwitch({ ...calm, path: '/mobile/attendance/capture?mode=in' }), false);
  for (const toNative of [true, false]) {
    for (const busy of [{ watching: true }, { sheet: true }, { writing: true }]) assert.equal(attendanceCanSwitch({ ...calm, toNative, ...busy }), false);
  }
  assert.equal(attendanceCanSwitch({ ...calm, toNative: false }), true);
  assert.equal(watchesAttendance('attendance', undefined), true);
  assert.equal(watchesAttendance('menu', '/mobile/attendance/capture'), true);
  assert.equal(watchesAttendance('menu', '/mobile/tasks'), false);
  assert.equal(isAttendanceSub('/mobile/attendance'), false);
  assert.ok(isCapture(`${CAPTURE_PATH}/?mode=in`) && !isCapture('/mobile/attendance') && !isCapture(undefined));
});

test('촬영 · 정정에서 근태로 돌아오면 웹 화면을 되돌리지 않고 네이티브 근태를 연다', () => {
  for (const before of [`${CAPTURE_PATH}?mode=in`, '/mobile/attendance/correction?sessionId=1']) {
    const step = nativePathStep({ target: 'root', visible: true, reverting: false, canGoBack: false, hasBefore: canRevertTo(before, true) });
    assert.deepEqual(step, { take: true, revert: null }, before);
  }
});

test('스위치가 꺼진 앱에서 QR 링크로 연 촬영 화면이 죽으면 웹 근태 홈으로 다시 열린다 — 출근 스캐너가 아니다', () => {
  const again = withoutQrToken('https://app.example/mobile/attendance/capture?token=att_1');
  assert.deepEqual(resolveHref(new URL(again).pathname, servedRoutes([{ ...route, server: 'attendance' as const }], [])), { kind: 'web', href: ATTENDANCE_HREF });
  // 앱 안에서 연 스캐너(출근 · 퇴근)는 그 자리로 다시 열린다.
  for (const mode of ['in', 'out']) assert.equal(withoutQrToken(`${CAPTURE_PATH}?mode=${mode}`), `${CAPTURE_PATH}?mode=${mode}`);
});

test('촬영 화면을 떠나면 그 웹 자리를 닫는다 — 네이티브 근태가 켜졌을 때, 메뉴 자리에서 다른 곳으로 갈 때만', () => {
  const at = { on: true, active: 'menu', to: 'tasks', menuPane: 'menu', path: `${CAPTURE_PATH}?mode=in` };
  assert.equal(leavesCapture(at), true);
  for (const other of [{ on: false }, { active: 'tasks' }, { to: 'menu' }, { path: '/mobile/attendance/history' }, { path: undefined }]) assert.equal(leavesCapture({ ...at, ...other }), false, JSON.stringify(other));
});

test('되돌아갈 곳 — 근태의 하위 화면으로는 되돌리지 않는다', () => {
  assert.equal(canRevertTo(null, true), false);
  assert.equal(canRevertTo('/mobile/tasks', true), true);
  assert.equal(canRevertTo('/mobile/attendance/correction', true), false);
  assert.equal(canRevertTo('/mobile/attendance/correction', false), true);
});

test('Android 뒤로 — 메뉴 자리를 연 네이티브 화면으로. 홈에서 열었거나 그 화면이 꺼졌으면 홈으로', () => {
  const native = (id: string) => id === 'attendance' || id === 'home';
  const open = (active: string, before: string | null = null) => menuOpener({ active, before, menuPane: 'menu', homeId: 'home', native });
  assert.equal(open('attendance'), 'attendance');
  assert.equal(open('home', 'attendance'), null);
  assert.equal(open('tasks', 'attendance'), null);
  // 메뉴 자리 안에서 이어 열면 처음 연 곳을 지킨다.
  assert.equal(open('menu', 'attendance'), 'attendance');
  const back = { active: 'menu', menuPane: 'menu', opener: 'attendance' as string | null, native };
  assert.equal(backFromMenu(back), 'attendance');
  assert.equal(backFromMenu({ ...back, active: 'tasks' }), null);
  assert.equal(backFromMenu({ ...back, opener: null }), null);
  assert.equal(backFromMenu({ ...back, native: () => false }), null);
});

test('미룬 스위치 — 보는 동안은 그대로, 옮긴 뒤에 근태 자리만 닫고 다른 자리는 둔다', () => {
  const state = { toNative: true, active: 'attendance', activePath: ATTENDANCE_HREF, path: ATTENDANCE_HREF, sheet: false, writing: false, opened: ['home', 'attendance', 'menu'] };
  assert.equal(attendanceSwap(state), null);
  assert.equal(attendanceSwap({ ...state, active: 'menu', activePath: '/mobile/attendance/correction' }), null);
  assert.deepEqual(attendanceSwap({ ...state, active: 'home', activePath: '/mobile' }), ['home', 'menu']);
  assert.deepEqual(attendanceSwap({ ...state, toNative: false, active: 'home', activePath: '/mobile', path: undefined }), ['home', 'menu']);
  assert.equal(attendanceSwap({ ...state, toNative: false, active: 'home', activePath: '/mobile', writing: true }), null);
});

test('앱 틀 — 남기는 주소는 모두 토큰을 뺀 것이다', () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  const pane = read('web/WebPane.tsx');
  assert.ok(pane.includes('lastUrl.current = withoutQrToken(url)') && !pane.includes('lastUrl.current = url'));
  assert.ok(read('shell/Shell.tsx').includes('setMenuHref(withoutQrToken)'));
  for (const file of ['attendance/store.ts', 'attendance/AttendanceScreen.tsx', 'core/attendance.ts', 'attendance/payMask.ts', 'attendance/parse.ts', ...readdirSync(new URL('../../attendance/capture', import.meta.url), { recursive: true }).map(String).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__')).map((name) => `attendance/capture/${name}`)]) assert.doesNotMatch(read(file), /console\.|SecureStore|AsyncStorage/, file);
});
