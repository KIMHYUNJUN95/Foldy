import assert from 'node:assert/strict';
import test from 'node:test';

import { GUEST_STATUS_FILTERS } from '../../core/contract.ts';
import { buildingRows, keepBuildings, moreRows, STATUS_ROWS } from '../menus.ts';

test('더 보기: 미뤄 둔 대화는 다시 꺼내기, 아니면 나중에. 예약 정보 · 업무 만들기는 늘 있다', () => {
  assert.deepEqual(moreRows('awaiting'), ['snooze', 'info', 'task']);
  assert.deepEqual(moreRows('done'), ['snooze', 'info', 'task']);
  assert.deepEqual(moreRows('snoozed'), ['unsnooze', 'info', 'task']);
});

test('상태 거르기: 계약의 상태가 하나도 빠지지 않는다', () => {
  assert.deepEqual([...STATUS_ROWS].sort(), [...GUEST_STATUS_FILTERS].sort());
});

test('건물 거르기: 전체가 맨 앞, 받은 순서 그대로, 같은 이름은 한 번', () => {
  assert.deepEqual(buildingRows({ buildings: ['나', '가', '나'], selected: null, phase: 'ready' }), { values: [null, '나', '가'], note: null });
  assert.deepEqual(buildingRows({ buildings: [], selected: null, phase: 'ready' }), { values: [null], note: null });
});

test('건물 거르기: 고른 건물은 목록에 없어도 보인다(풀 수 있게)', () => {
  assert.deepEqual(buildingRows({ buildings: ['가'], selected: '다', phase: 'ready' }).values, [null, '가', '다']);
});

test('건물 거르기: 아직 안 왔거나 못 읽었으면 까닭을 한 줄로', () => {
  const at = { buildings: null, selected: null };
  assert.equal(buildingRows({ ...at, phase: 'loading' }).note, 'loading');
  assert.equal(buildingRows({ ...at, phase: 'idle' }).note, 'loading');
  assert.equal(buildingRows({ ...at, phase: 'offline' }).note, 'offline');
  assert.equal(buildingRows({ ...at, phase: 'error' }).note, 'failed');
});

test('건물 이름 들고 있기: 거르기를 바꿔 다시 읽는 동안에도 남고, 회사가 바뀌면 버린다', () => {
  const held = keepBuildings(null, 'org-1', ['가', '나']);
  assert.deepEqual(held?.buildings, ['가', '나']);
  assert.equal(keepBuildings(held, 'org-1', null), held);
  assert.equal(keepBuildings(held, 'org-1', held!.buildings), held);
  assert.equal(keepBuildings(held, 'org-2', null), null);
  assert.deepEqual(keepBuildings(held, 'org-2', ['다'])?.buildings, ['다']);
  assert.equal(keepBuildings(held, null, null), null);
});
