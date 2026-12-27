import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { MENU_LEAVE_MS, MENU_SIGNAL_LIMIT_MS, closedMenu, followTarget, menuActions, menuWait, newMenu, openedMenu, pickedItem, pickedMenu } from '../menuPick.ts';

const ITEMS = [
  { key: 'all', label: '전체', on: true },
  { key: 'b:나무 "집" · A', label: '나무 집' },
  { key: 'note', label: '불러오는 중', disabled: true },
  { key: 'gone', label: '지우기', danger: true },
];

test('메뉴 항목: 고른 것만 체크를 단다 — 나머지에 꺼짐을 주면 Android 가 빈 네모를 그린다', () => {
  const [all, building, note, danger] = menuActions('org-1', ITEMS, 'ios');
  assert.equal(all.state, 'on');
  assert.ok(!('state' in building));
  assert.equal(note.attributes?.disabled, true);
  assert.equal(danger.attributes?.destructive, true);
  assert.equal(building.title, '나무 집');
});

test('메뉴 항목: 덧붙이는 말은 iOS 는 부제로, 부제가 없는 Android 는 줄 끝에', () => {
  const rows = [{ key: 'switch', label: '다른 회사로 이동', note: '1곳 더' }, { key: 'plain', label: '계정 설정' }];
  assert.deepEqual(menuActions('u', rows, 'ios').map(({ title, subtitle }) => [title, subtitle]), [['다른 회사로 이동', '1곳 더'], ['계정 설정', undefined]]);
  assert.deepEqual(menuActions('u', rows, 'android').map(({ title, subtitle }) => [title, subtitle]), [['다른 회사로 이동 · 1곳 더', undefined], ['계정 설정', undefined]]);
});

test('메뉴 고르기: 고른 줄을 그대로 돌려준다 — 이름에 따옴표 · 점이 있어도', () => {
  for (const item of ITEMS.filter((row) => !row.disabled)) {
    const id = menuActions('org-1', ITEMS, 'ios').find((action) => action.title === item.label)!.id;
    assert.equal(pickedItem(id, 'org-1', ITEMS), item);
  }
});

test('메뉴 고르기: 떠 있는 사이 대상이 바뀌었거나 없어졌으면 하지 않는다', () => {
  const id = menuActions('talk-1', ITEMS, 'ios')[0].id;
  assert.equal(pickedItem(id, 'talk-2', ITEMS), null);
  assert.equal(pickedItem(id, null, ITEMS), null);
});

test('메뉴 고르기: 그사이 사라졌거나 막힌 줄 · 모르는 값은 하지 않는다', () => {
  const id = menuActions('talk-1', ITEMS, 'ios')[0].id;
  assert.equal(pickedItem(id, 'talk-1', ITEMS.slice(1)), null);
  assert.equal(pickedItem(id, 'talk-1', [{ ...ITEMS[0], disabled: true }]), null);
  for (const odd of ['', 'all', 'null', '[]', '{"a":1}']) assert.equal(pickedItem(odd, 'talk-1', ITEMS), null);
});

test('다음 화면 열기: iOS 는 닫히기 시작했다는 신호 뒤 다 사라질 때까지, Android 는 닫히자마자', () => {
  const picked = pickedMenu(openedMenu(newMenu('t')), 'x');
  assert.equal(menuWait(picked, 'ios'), MENU_SIGNAL_LIMIT_MS);
  assert.equal(menuWait(closedMenu(picked), 'ios'), MENU_LEAVE_MS);
  assert.equal(menuWait(closedMenu(picked), 'android'), 0);
});

test('다음 화면 열기: 닫힘 신호가 먼저 와도 같다', () => {
  const life = pickedMenu(closedMenu(openedMenu(newMenu('t'))), 'x');
  assert.equal(menuWait(life, 'ios'), MENU_LEAVE_MS);
  assert.equal(life.waiting, 'x');
});

test('다음 화면 열기: 고르지 않고 닫으면 아무 일도 없고, 기다리는 중에 다시 열면 앞 고르기를 버린다', () => {
  assert.equal(menuWait(closedMenu(openedMenu(newMenu('t'))), 'ios'), null);
  assert.equal(menuWait(openedMenu(closedMenu(pickedMenu(openedMenu(newMenu('t')), 'x'))), 'ios'), null);
});

test('대상이 바뀌면 기다리던 것을 버리고, 떠 있던 메뉴는 새로 붙여 닫는다', () => {
  const open = pickedMenu(openedMenu(newMenu('t')), 'x');
  assert.equal(followTarget(open, 't'), open);
  const moved = followTarget(open, null);
  assert.equal(menuWait(moved, 'ios'), null);
  assert.equal(moved.open, false);
  assert.notEqual(moved.mount, open.mount);
  // 닫혀 있던 메뉴는 다시 붙이지 않는다.
  const idle = newMenu('t');
  assert.equal(followTarget(idle, 'u').mount, idle.mount);
});

test('OS 메뉴는 ui/NativeMenu 한 곳에서만 부른다', () => {
  const src = join(import.meta.dirname, '../..');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'));
  assert.deepEqual(
    files.filter((name) => /@react-native-menu\/menu/.test(readFileSync(join(src, name), 'utf8'))),
    ['ui/NativeMenu.tsx'],
  );
});
