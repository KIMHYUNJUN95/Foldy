import assert from 'node:assert/strict';
import test from 'node:test';

import { matchAttendance } from '../attendance.ts';
import { matchMessages } from '../../messages/switch.ts';
import { openNatives, resolveHref, servedRoutes, type NativeRoute } from '../nativeRoutes.ts';

const ID = '0b9d2c1e-1111-4222-8333-444455556666';
const messages: NativeRoute = { id: 'messages', match: matchMessages };
const tasks: NativeRoute = { id: 'tasks', match: (path) => (path === '/mobile/tasks' ? { target: null } : null) };

test('네이티브가 열 수 있는 주소만 네이티브로 — 대화 · 목록', () => {
  const on = [messages, tasks];
  assert.deepEqual(resolveHref('/mobile/messages', on), { kind: 'native', screen: 'messages', target: null, search: '' });
  assert.deepEqual(resolveHref('/mobile/messages/?status=done#x', on), { kind: 'native', screen: 'messages', target: null, search: '?status=done' });
  assert.deepEqual(resolveHref(`/mobile/messages/${ID}`, on), { kind: 'native', screen: 'messages', target: ID, search: '' });
  assert.deepEqual(resolveHref(`/mobile/%6Dessages//${ID.toUpperCase()}/`, on), { kind: 'native', screen: 'messages', target: ID, search: '' });
  assert.deepEqual(resolveHref('/mobile/tasks', on), { kind: 'native', screen: 'tasks', target: null, search: '' });
});

test('`?` 뒤를 화면에 넘기되 QR 토큰은 빼고 준다', () => {
  const attendance: NativeRoute = { id: 'attendance', match: matchAttendance };
  const search = (href: string) => {
    const to = resolveHref(href, [attendance]);
    return to.kind === 'native' ? to.search : null;
  };
  assert.equal(search('/mobile/attendance?mode=in#x'), '?mode=in');
  assert.equal(search('/mobile/attendance?token=att_secret&mode=in'), '?mode=in');
  assert.equal(search('/mobile/attendance#a?b=1'), '');
  assert.equal(search('/mobile/attendance/capture?mode=in'), null);
});

test('모르는 주소 · 하위 화면은 웹 그대로', () => {
  for (const href of ['/mobile/messages/candidates', `/mobile/messages/${ID}/x`, '/mobile/complaints', '/mobile/complaints/reviews', '/mobile/messagesx', '/mobile', '/account', '/mobile/%zz', 'https://evil.example/mobile/messages', '//evil.example/mobile/messages', '']) {
    assert.deepEqual(resolveHref(href, [messages]), { kind: 'web', href }, href);
  }
});

test('꺼진 화면은 웹 — 스위치를 끈 번들(빈 등록표)과 이 사람 메뉴에 없는 화면', () => {
  assert.deepEqual(resolveHref('/mobile/messages', []), { kind: 'web', href: '/mobile/messages' });
  assert.deepEqual(openNatives([messages, tasks], [{ id: 'tasks', href: '/mobile/tasks' }]), [tasks]);
  assert.deepEqual(openNatives([messages], [{ id: 'messages', href: '/mobile/messages' }]), [messages]);
});

test('메시지를 못 보는 사람의 「메시지」 칸은 피드백 주소다 — 네이티브 메시지로 열지 않는다', () => {
  assert.deepEqual(openNatives([messages], [{ id: 'messages', href: '/mobile/complaints' }]), []);
});

test('서버가 켜는 화면 — `/me` 에 있을 때만. 표시 없는 화면은 빌드 스위치 그대로', () => {
  const home = { ...tasks, id: 'home', server: 'home' };
  assert.deepEqual(servedRoutes([home, messages], undefined), [messages]);
  assert.deepEqual(servedRoutes([home, messages], []), [messages]);
  assert.deepEqual(servedRoutes([home, messages], ['calendar']), [messages]);
  assert.deepEqual(servedRoutes([home, messages], ['home']), [home, messages]);
});
