import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NO_FILTER, type RequestFilter } from '../../core/requests.ts';
import { parseRequests } from '../parse.ts';
import { dayMark, filterCount, keepSections, monthGrid, pickDay, requestsView, shiftMonth } from '../view.ts';
import { listResponse, row } from './fixtures.ts';

const f = (patch: Partial<RequestFilter>): RequestFilter => ({ ...NO_FILTER, ...patch });
const read = (...args: Parameters<typeof listResponse>) => {
  const data = parseRequests(listResponse(...args));
  assert.ok(data);
  return data;
};
const titles = (view: ReturnType<typeof requestsView>) => view.groups.map((group) => `${group.label}:${group.rows.map((r) => r.title).join(',')}`);

const rows = {
  maintenance: [row('maintenance', { title: 'm1', allOrder: 3, mine: true, buildingKey: 'b1' }), row('maintenance', { title: 'm2', allOrder: 5, done: true, active: false, tabGroup: 'done' })],
  lost: [row('lost', { title: 'l1', allOrder: 1, tabOrder: 2, tabGroup: 'active' }), row('lost', { title: 'l2', allOrder: 6, tabOrder: 1, tabGroup: 'closed', done: true, active: false }), row('lost', { title: 'l3', allOrder: 4, tabOrder: 0, tabGroup: 'active', buildingKey: 'b1' })],
  orders: [row('order', { title: 'o1', allOrder: 2, tabOrder: 1, tabGroup: 'deliv', mine: true }), row('order', { title: 'o2', allOrder: 7, tabOrder: 0, tabGroup: 'past', done: true, active: false }), row('order', { title: 'o3', allOrder: 0, tabOrder: 2, tabGroup: 'active' })],
};

test('전체 탭 — 서버 순서대로 「진행 중 / 완료」 두 묶음, 탭 숫자는 거른 뒤의 수', () => {
  const view = requestsView(read({}, rows), NO_FILTER);
  assert.deepEqual(titles(view), ['Open:o3,l1,o1,m1,l3', 'Done:m2,l2,o2']);
  assert.deepEqual(view.counts, { all: 8, maintenance: 2, lost: 3, orders: 3 });
});

test('수리 탭은 두 묶음, 분실물 · 주문 탭은 서버 이름표 차례의 묶음과 탭 순서', () => {
  const data = read({}, rows);
  assert.deepEqual(titles(requestsView(data, f({ tab: 'maintenance' }))), ['Open:m1', 'Done:m2']);
  assert.deepEqual(titles(requestsView(data, f({ tab: 'lost' }))), ['Keeping:l3,l1', 'Closed:l2']);
  assert.deepEqual(titles(requestsView(data, f({ tab: 'orders' }))), ['Active:o3', 'Arriving:o1', 'Past:o2']);
});

test('내 요청 · 상태 · 건물로 거르고, 빈 묶음은 그리지 않는다 — 탭 숫자도 같이 준다', () => {
  const data = read({}, rows);
  const mine = requestsView(data, f({ scope: 'mine' }));
  assert.deepEqual(titles(mine), ['Open:o1,m1']);
  assert.deepEqual(mine.counts, { all: 2, maintenance: 1, lost: 0, orders: 1 });
  assert.deepEqual(titles(requestsView(data, f({ status: 'closed' }))), ['Done:m2,l2,o2']);
  assert.deepEqual(titles(requestsView(data, f({ status: 'active', building: 'b1' }))), ['Open:m1,l3']);
  assert.deepEqual(requestsView(data, f({ building: 'zz' })).groups, []);
});

test('잘림 · 구역 오류는 보고 있는 탭의 것만 알린다', () => {
  const data = read({ orders: { status: 'error' }, lost: { status: 'ok', data: { rows: rows.lost, truncated: true } } }, rows);
  const all = requestsView(data, NO_FILTER);
  assert.deepEqual(all.failed, ['order']);
  assert.equal(all.truncated, true);
  const repair = requestsView(data, f({ tab: 'maintenance' }));
  assert.deepEqual(repair.failed, []);
  assert.equal(repair.truncated, false);
  assert.deepEqual(requestsView(data, f({ tab: 'orders' })).failed, ['order']);
});

test('구역이 실패하면 앞에 받은 구역을 둔다 — 처음부터 실패면 오류 그대로', () => {
  const before = read({}, rows);
  const next = read({ orders: { status: 'error' } }, { maintenance: [], lost: rows.lost });
  const { data, kept } = keepSections(next, before);
  assert.equal(kept, true);
  assert.equal(data.orders, before.orders);
  assert.equal(data.maintenance.status, 'empty');
  assert.deepEqual(keepSections(next, null), { data: next, kept: false });
  assert.equal(keepSections(next, next).kept, false);
  assert.equal(keepSections(before, next).kept, false);
});

test('필터 숫자 — 상태 · 기간 · 건물만 센다(종류 · 내 요청은 막대에 보인다)', () => {
  assert.equal(filterCount(NO_FILTER), 0);
  assert.equal(filterCount(f({ tab: 'lost', scope: 'mine' })), 0);
  assert.equal(filterCount(f({ status: 'active', building: 'b1', range: { preset: 'all', startDate: '2027-01-01', endDate: null } })), 3);
  assert.equal(filterCount(f({ range: { preset: '7d', startDate: null, endDate: null } })), 1);
});

test('달 격자 — 일요일부터, 빈칸은 null, 해를 넘긴다', () => {
  const grid = monthGrid('2027-01');
  assert.equal(grid.length, 6);
  assert.deepEqual(grid[0], [null, null, null, null, null, '2027-01-01', '2027-01-02']);
  assert.deepEqual(grid[5].slice(0, 2), ['2027-01-31', null]);
  assert.equal(monthGrid('2027-02').flat().filter(Boolean).length, 28);
  assert.equal(monthGrid('2028-02').flat().filter(Boolean).length, 29);
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-03', 11), '2028-02');
});

test('날짜 고르기 — 시작 → 끝(앞선 날이면 바꿈) → 다시 시작', () => {
  const one = pickDay({ start: null, end: null }, '2027-01-10');
  assert.deepEqual(one, { start: '2027-01-10', end: null });
  assert.deepEqual(pickDay(one, '2027-01-12'), { start: '2027-01-10', end: '2027-01-12' });
  assert.deepEqual(pickDay(one, '2027-01-05'), { start: '2027-01-05', end: '2027-01-10' });
  assert.deepEqual(pickDay(one, '2027-01-10'), { start: '2027-01-10', end: '2027-01-10' });
  assert.deepEqual(pickDay({ start: '2027-01-05', end: '2027-01-10' }, '2027-01-07'), { start: '2027-01-07', end: null });
  const range = { start: '2027-01-05', end: '2027-01-10' };
  assert.deepEqual(['2027-01-04', '2027-01-05', '2027-01-07', '2027-01-10', '2027-01-11'].map((day) => dayMark(range, day)), ['none', 'edge', 'between', 'edge', 'none']);
});

test('탭 줄 끝 흐림 — 넘칠 때만, 끝에 닿으면 숨긴다', async () => {
  const { tabFadeShown } = await import('../view.ts');
  assert.equal(tabFadeShown(0, 500, 0), false);
  assert.equal(tabFadeShown(390, 390, 0), false);
  assert.equal(tabFadeShown(390, 470, 0), true);
  assert.equal(tabFadeShown(390, 470, 79.5), false);
});

test('고른 탭이 가려졌을 때만 민다', async () => {
  const { tabScrollTarget } = await import('../view.ts');
  assert.equal(tabScrollTarget({ x: 20, width: 60 }, 390, 0, 20), null);
  assert.equal(tabScrollTarget({ x: 360, width: 70 }, 390, 0, 20), 60);
  assert.equal(tabScrollTarget({ x: 20, width: 60 }, 390, 60, 20), 0);
  assert.equal(tabScrollTarget({ x: 20, width: 60 }, 0, 0, 20), null);
});
