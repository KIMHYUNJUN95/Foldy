import assert from 'node:assert/strict';
import { test } from 'node:test';

import { servedRoutes } from '../../core/nativeRoutes';
import { NATIVE_SCREENS } from '../../shell/nativeScreens';
import { matchMessages } from '../switch';
import { ID } from './fixtures';

test('스위치 기본값 — 안 켠 번들에는 서버가 켜는 화면뿐이고, 서버가 안 켜면 하나도 없다(손님 메시지도 웹 화면으로 열린다)', () => {
  assert.equal(process.env.EXPO_PUBLIC_NATIVE_MESSAGES, undefined);
  assert.deepEqual(NATIVE_SCREENS.map(({ id, server }) => [id, server]), [['home', 'home'], ['attendance', 'attendance'], ['my-rooms', 'my-rooms'], ['cleaning', 'cleaning'], ['requests', 'requests']]);
  assert.deepEqual(servedRoutes(NATIVE_SCREENS, []), []);
  assert.deepEqual(servedRoutes(NATIVE_SCREENS, undefined), []);
});

test('네이티브 메시지 화면이 여는 주소 — 목록과 대화 하나만', () => {
  assert.deepEqual(matchMessages('/mobile/messages'), { target: null });
  assert.deepEqual(matchMessages(`/mobile/messages/${ID(7).toUpperCase()}`), { target: ID(7) });
  for (const other of ['/mobile/messages/candidates', '/mobile/messages/not-an-id', `/mobile/orders/${ID(7)}`, `/mobile/messages/${ID(7)}/x`, '/mobile/complaints', '/mobile/messagesx', '/mobile']) {
    assert.equal(matchMessages(other), null, other);
  }
});
