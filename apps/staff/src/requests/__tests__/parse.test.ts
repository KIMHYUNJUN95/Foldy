import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePhotoUrls, parseRequestDetail, parseRequests, photoPathsOf } from '../parse.ts';
import { detailResponse, listResponse, lostDetail, maintenanceDetail, MINE, missingResponse, orderDetail, photosResponse, row } from './fixtures.ts';

test('목록 — 맞는 응답은 그대로 읽고 ok 는 떼어 낸다', () => {
  const data = parseRequests(listResponse());
  assert.ok(data);
  assert.equal('ok' in data, false);
  assert.equal(data.maintenance.status, 'ok');
  assert.deepEqual(data.live.sources[0], { table: 'maintenance_reports', filter: MINE });
  assert.deepEqual(data.buildings, [{ key: 'b1', label: 'B1' }]);
});

test('목록 — 구역 하나가 못 읽는 모양이면 그 구역만 오류다', () => {
  const data = parseRequests(listResponse({ lost: { status: 'ok', data: { rows: [{ ...row('lost'), meta: 'x' }], truncated: false } }, orders: { status: 'error' } }));
  assert.ok(data);
  assert.equal(data.maintenance.status, 'ok');
  assert.equal(data.lost.status, 'error');
  assert.equal(data.orders.status, 'error');
});

test('목록 — 모르는 tone · tabGroup 은 그 줄만 기본 모양으로 그린다(구역은 산다)', () => {
  const odd = (kind: 'maintenance' | 'lost' | 'order', done: boolean) => ({ ...row(kind), tone: 'purple', tabGroup: 'later', done });
  const data = parseRequests(
    listResponse({
      maintenance: { status: 'ok', data: { rows: [row('maintenance'), odd('maintenance', true)], truncated: false } },
      lost: { status: 'ok', data: { rows: [odd('lost', false), odd('lost', true)], truncated: false } },
      orders: { status: 'ok', data: { rows: [odd('order', false), odd('order', true)], truncated: false } },
    }),
  );
  assert.ok(data && data.maintenance.status === 'ok' && data.lost.status === 'ok' && data.orders.status === 'ok');
  assert.deepEqual(data.maintenance.data.rows.map((item) => [item.tone, item.tabGroup]), [['open', 'open'], ['done', 'done']]);
  assert.deepEqual(data.lost.data.rows.map((item) => [item.tone, item.tabGroup]), [['done', 'active'], ['done', 'closed']]);
  assert.deepEqual(data.orders.data.rows.map((item) => [item.tone, item.tabGroup]), [['done', 'active'], ['done', 'past']]);
  // 값이 아예 없으면(글이 아니면) 여전히 틀린 모양이다.
  const broken = parseRequests(listResponse({ lost: { status: 'ok', data: { rows: [{ ...row('lost'), tone: null }], truncated: false } } }));
  assert.equal(broken?.lost.status, 'error');
});

test('상세 — 모르는 tone · 주문 status 로 상세 전체를 죽이지 않는다', () => {
  const repair = parseRequestDetail('maintenance', detailResponse({ ...maintenanceDetail(), tone: 'purple' }))?.detail;
  assert.ok(repair && repair !== 'missing');
  assert.equal(repair.tone, 'done');
  const open = parseRequestDetail('orders', detailResponse({ ...orderDetail(), status: 'on_hold', closed: false }))?.detail;
  assert.ok(open && open !== 'missing' && open.kind === 'order');
  assert.equal(open.status, 'requested');
  const closed = parseRequestDetail('orders', detailResponse({ ...orderDetail(), status: 'refunded', closed: true }))?.detail;
  assert.ok(closed && closed !== 'missing' && closed.kind === 'order');
  assert.equal(closed.status, 'closed');
  assert.equal(parseRequestDetail('maintenance', detailResponse({ ...maintenanceDetail(), tone: 7 })), null);
});

test('목록 — 빈 구역 · 잘림 · 권한은 서버 값 그대로, 권한은 true 일 때만 켠다', () => {
  const data = parseRequests({ ...listResponse({}, { lost: [], orders: [] }), can: { handleMaintenance: true, handleLostFound: 'yes', processOrders: 1 } });
  assert.ok(data);
  assert.equal(data.lost.status, 'empty');
  assert.deepEqual(data.can, { handleMaintenance: true, handleLostFound: false, processOrders: false, deleteAny: false });
});

test('목록 — 실시간 정보가 이상하면 듣지 않을 뿐 목록은 읽는다', () => {
  for (const live of [undefined, null, { sources: 'x' }, { sources: [{ table: 1 }] }]) assert.deepEqual(parseRequests(listResponse({ live }))?.live.sources, []);
});

test('목록 — 뼈대가 틀리면 통째로 못 읽는다', () => {
  for (const body of [null, [], { ok: false }, { ...listResponse(), serverNow: 'x' }, { ...listResponse(), labels: {} }]) assert.equal(parseRequests(body), null);
});

test('상세 — 종류별로 읽고, 없는 것은 missing, 종류가 다르면 못 읽는다', () => {
  assert.equal((parseRequestDetail('maintenance', detailResponse(maintenanceDetail()))?.detail as { title: string }).title, 'Leak');
  assert.equal((parseRequestDetail('lost-found', detailResponse(lostDetail()))?.detail as { title: string }).title, 'Wallet');
  assert.equal((parseRequestDetail('orders', detailResponse(orderDetail()))?.detail as { title: string }).title, 'Towels');
  assert.equal(parseRequestDetail('orders', missingResponse)?.detail, 'missing');
  assert.equal(parseRequestDetail('orders', detailResponse(maintenanceDetail())), null);
  assert.equal(parseRequestDetail('maintenance', detailResponse({ ...maintenanceDetail(), photos: 'x' })), null);
  assert.equal(parseRequestDetail('maintenance', { ok: true }), null);
});

test('상세 — 품목 링크는 http(s) 만, 보관 막대는 0~100 으로 자른다', () => {
  const order = parseRequestDetail('orders', detailResponse(orderDetail({ items: [{ id: 'i', name: 'n', quantity: '1', memo: '', link: { url: 'javascript:alert(1)', host: 'x' }, photos: [] }] })))?.detail;
  assert.ok(order && order !== 'missing' && order.kind === 'order');
  assert.equal(order.items[0].link, null);
  const lost = parseRequestDetail('lost-found', detailResponse({ ...lostDetail(), clock: { ...lostDetail().clock, percent: 180 } }))?.detail;
  assert.ok(lost && lost !== 'missing' && lost.kind === 'lost');
  assert.equal(lost.clock?.percent, 100);
});

test('사진 — 상세의 모든 사진 경로를 겹치지 않게 모은다', () => {
  assert.deepEqual(photoPathsOf(maintenanceDetail({ resolutionPhotos: ['o/m/r.jpg', 'o/m/1.jpg'] })), ['o/m/1.jpg', 'o/m/2.jpg', 'o/m/r.jpg']);
  assert.deepEqual(photoPathsOf(lostDetail({ handlingPhotos: ['o/l/h.jpg'] })), ['o/l/1.jpg', 'o/l/h.jpg']);
  assert.deepEqual(photoPathsOf(orderDetail()), ['o/o/1.jpg']);
});

test('사진 주소 — 물은 경로만 받고, http(s) 가 아니면 볼 수 없는 것으로 둔다', () => {
  const read = parsePhotoUrls({ ok: true, expiresInSeconds: 300, urls: [{ path: 'a', url: 'https://x.test/a' }, { path: 'b', url: 'file:///etc' }, { path: 'zz', url: 'https://x.test/zz' }, { path: 'c', url: null }] }, ['a', 'b', 'c']);
  assert.deepEqual(read, { expiresInSeconds: 300, urls: [{ path: 'a', url: 'https://x.test/a' }, { path: 'b', url: null }, { path: 'c', url: null }] });
  assert.equal(parsePhotoUrls({ ok: true, urls: [] }, ['a']), null);
  assert.equal(parsePhotoUrls({ ok: true, urls: 'x', expiresInSeconds: 1 }, ['a']), null);
  assert.ok(parsePhotoUrls(photosResponse(['a']), ['a']));
});
