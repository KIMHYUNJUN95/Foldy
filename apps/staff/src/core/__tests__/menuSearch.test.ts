import assert from 'node:assert/strict';
import test from 'node:test';

import { webCopy } from '../../i18n/webCopy.generated.ts';
import { badgeSummary, countText, searchRows, tabBadge } from '../menuSearch.ts';

const row = (id: string, tabs?: string[]) => ({ id, href: `/mobile/${id}`, glyph: id, ...(tabs ? { tabs } : {}) });
const { search } = webCopy;
const ids = (query: string, rows = [row('cleaning'), row('messages', ['messages', 'complaints']), row('constructor')]) =>
  searchRows(rows, query, search).map((item) => item.id);

test('메뉴 찾기 — 화면 언어와 상관없이 세 언어 이름 모두로 찾는다', () => {
  for (const query of ['청소', '清掃', 'clean', '  CLEAN ']) assert.deepEqual(ids(query), ['cleaning'], query);
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('없는 메뉴'), []);
});

test('합친 메뉴는 이 사람에게 보이는 탭 이름으로도 찾는다 — 메시지와 피드백은 서로의 이름으로 찾지 않는다', () => {
  const table = { names: { ops: ['운영'], messages: ['메시지'] }, tabs: { ops: { sales: ['매출'], hidden: ['비밀'] }, messages: { complaints: ['피드백'] } } };
  const find = (query: string, item: ReturnType<typeof row>) => searchRows([item], query, table).length;
  assert.equal(find('매출', row('ops', ['sales'])), 1);
  assert.equal(find('비밀', row('ops', ['sales'])), 0);
  assert.equal(find('피드백', row('messages', ['messages', 'complaints'])), 0);
});

test('접힌 묶음의 새 소식 · 탭 숫자', () => {
  const rows = [row('messages'), row('complaints'), row('calendar')];
  assert.equal(badgeSummary(rows, { messages: 3, complaints: 1, orders: 9 }, (id) => id), 'messages 3, complaints 1');
  assert.equal(badgeSummary(rows, { messages: 0 }, (id) => id), '');
  assert.equal(tabBadge('messages', { messages: 3, complaints: 1 }), 4);
  assert.equal(tabBadge('orders', { messages: 3 }), 0);
  assert.equal(countText(99), '99');
  assert.equal(countText(100), '99+');
});
