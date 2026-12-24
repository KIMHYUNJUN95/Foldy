import assert from 'node:assert/strict';
import { test } from 'node:test';

import { nativeScreenFor } from '../../shell/nativeScreens';
import { nativeConversationFor, nativeInboxFor } from '../switch';
import { ID } from './fixtures';

test('스위치 기본값 — 안 켠 번들에서는 손님 메시지 탭이 네이티브 화면이 아니다(웹 화면으로 열린다)', () => {
  assert.equal(process.env.EXPO_PUBLIC_NATIVE_MESSAGES, undefined);
  assert.equal(nativeScreenFor('messages'), null);
});

test('알림 · 링크로 연 대화도 같은 스위치를 따른다', () => {
  const path = `/mobile/messages/${ID(7)}`;
  assert.equal(nativeConversationFor(path, false), null);
  assert.equal(nativeConversationFor(path, true), ID(7));
  assert.equal(nativeConversationFor(`/mobile/messages/${ID(7).toUpperCase()}/`, true), ID(7));
  for (const other of ['/mobile/messages', '/mobile/messages/not-an-id', '/mobile/messages/settings', `/mobile/orders/${ID(7)}`, `/mobile/messages/${ID(7)}/x`]) {
    assert.equal(nativeConversationFor(other, true), null, other);
  }
});

test('웹 화면(피드백 탭 줄 · 링크)이 메시지 목록으로 가려 하면 네이티브 화면이 받는다 — 스위치가 켜졌을 때만', () => {
  for (const path of ['/mobile/messages', '/mobile/messages/', '/mobile/messages?status=done']) {
    assert.equal(nativeInboxFor(path, true), true, path);
    assert.equal(nativeInboxFor(path, false), false, path);
  }
  for (const other of ['/mobile/messages/candidates', `/mobile/messages/${ID(7)}`, '/mobile/complaints', '/mobile/messagesx', '/mobile']) {
    assert.equal(nativeInboxFor(other, true), false, other);
  }
});
