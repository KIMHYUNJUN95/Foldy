import assert from 'node:assert/strict';
import test from 'node:test';

import type { AppMeSuccess } from '../contract.ts';
import { allRows, bottomTabs, buildMenu, sectionTabsOf } from '../menu.ts';

const item = (id: string, href = `/mobile/${id}`) => ({ id, href });

const MENU: AppMeSuccess['menu'] = {
  main: [
    item('handoffs'),
    item('home', '/mobile'),
    item('calendar'),
    item('cleaning'),
    item('shift'),
    item('my-rooms'),
    { id: 'messages', href: '/mobile/messages', tabs: [item('messages'), item('complaints')] },
    item('requests'),
    item('announcements'),
    item('users'),
    item('brand-new-thing'),
  ],
  ops: [item('ops-revenue'), item('ops-calendar')],
  pinned: [item('activity-log')],
  tabCandidates: [],
};

test('웹 서랍과 같은 묶음 · 순서', () => {
  const model = buildMenu(MENU);
  assert.deepEqual(model.top.map((row) => row.id), ['home', 'handoffs']);
  assert.deepEqual(model.groups.map((group) => group.id), ['rooms', 'guests', 'work', 'people', 'ops', 'settings']);
  assert.deepEqual(model.groups[0].rows.map((row) => row.id), ['calendar', 'cleaning', 'my-rooms', 'requests', 'brand-new-thing']);
  assert.deepEqual(model.groups[1].rows.map((row) => row.id), ['messages', 'complaints']);
  assert.deepEqual(model.groups[4].rows.map((row) => row.id), ['ops-calendar', 'ops-revenue']);
  assert.deepEqual(model.bottom.map((row) => row.id), ['activity-log', 'bugs']);
});

test('메시지를 못 보는 사람 — 서버가 피드백 주소 하나만 준 경우', () => {
  const model = buildMenu({ ...MENU, ops: [], main: [{ id: 'messages', href: '/mobile/complaints', glyph: 'complaints' }] });
  assert.deepEqual(model.groups, [{ id: 'guests', rows: [{ id: 'complaints', href: '/mobile/complaints', glyph: 'complaints' }] }]);
});

test('빈 회사 · 이상한 값에도 죽지 않는다', () => {
  assert.deepEqual(buildMenu(null), { top: [], groups: [], bottom: [{ id: 'bugs', href: '/mobile/bugs', glyph: 'bugs' }] });
  const odd = { main: [null, 3, { id: 'x' }, { id: 'y', href: 'https://evil.test' }, item('home', '/mobile'), item('home', '/mobile')], ops: 'no', pinned: undefined, tabCandidates: [] };
  const model = buildMenu(odd as unknown as AppMeSuccess['menu']);
  assert.deepEqual(model.top.map((row) => row.id), ['home']);
  assert.equal(allRows(model).length, 2);
});

test('하단 탭 — 서버 순서 그대로 최대 4개', () => {
  const tabs = bottomTabs([item('home', '/mobile'), item('calendar'), item('requests'), item('announcements'), item('extra')]);
  assert.deepEqual(tabs.map((tab) => tab.id), ['home', 'calendar', 'requests', 'announcements']);
  assert.deepEqual(bottomTabs(undefined), []);
});

test('화면 탭 줄 — 서버가 준 탭이 둘 이상이고 자기 탭이 있을 때만', () => {
  const both = { main: [{ id: 'messages', href: '/mobile/messages', tabs: [{ id: 'messages', href: '/mobile/messages' }, { id: 'complaints', href: '/mobile/complaints' }] }], ops: [], pinned: [] };
  assert.deepEqual(sectionTabsOf(both as never, 'messages'), [
    { id: 'messages', href: '/mobile/messages' },
    { id: 'complaints', href: '/mobile/complaints' },
  ]);
  const one = { main: [{ id: 'messages', href: '/mobile/messages', tabs: [{ id: 'messages', href: '/mobile/messages' }] }], ops: [], pinned: [] };
  assert.deepEqual(sectionTabsOf(one as never, 'messages'), []);
  const none = { main: [{ id: 'messages', href: '/mobile/messages' }], ops: [], pinned: [] };
  assert.deepEqual(sectionTabsOf(none as never, 'messages'), []);
  // 메시지를 못 보는 사람: 줄은 피드백으로 가고 탭 줄은 없다.
  const solo = { main: [{ id: 'messages', href: '/mobile/complaints', glyph: 'complaints', tabs: [{ id: 'complaints', href: '/mobile/complaints' }] }], ops: [], pinned: [] };
  assert.deepEqual(sectionTabsOf(solo as never, 'messages'), []);
  // 주소가 이상한 탭은 버린다.
  const bad = { main: [{ id: 'messages', href: '/mobile/messages', tabs: [{ id: 'messages', href: '/mobile/messages' }, { id: 'complaints', href: 'https://evil.example' }] }], ops: [], pinned: [] };
  assert.deepEqual(sectionTabsOf(bad as never, 'messages'), []);
  assert.deepEqual(sectionTabsOf(null, 'messages'), []);
});
