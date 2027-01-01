import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resolveHref } from '../nativeRoutes.ts';
import {
  matchRequests,
  NO_FILTER,
  NO_RANGE,
  REQUEST_DELIVERY_CALENDAR_HREF,
  requestFilterOf,
  requestHref,
  requestRefOf,
  requestsQuery,
  requestsSwap,
  requestWebHref,
  REQUESTS_SCREEN_ID,
  sameRange,
} from '../requests.ts';

const ID = '11111111-1111-4111-8111-111111111111';
const routes = [{ id: REQUESTS_SCREEN_ID, match: matchRequests }];

test('네이티브가 받는 주소는 목록과 상세 셋뿐이다', () => {
  assert.deepEqual(matchRequests('/mobile/requests'), { target: null });
  assert.deepEqual(matchRequests('/mobile/requests', '?type=order&scope=mine'), { target: null });
  for (const kind of ['maintenance', 'lost-found', 'orders']) assert.deepEqual(matchRequests(`/mobile/requests/${kind}/${ID}`), { target: `${kind}/${ID}` });
  assert.deepEqual(matchRequests(`/mobile/requests/orders/${ID.toUpperCase()}`), { target: `orders/${ID}` });
});

test('새로 쓰기 · 내역 · 틀린 id · 다른 화면은 웹이다', () => {
  for (const path of ['/mobile/requests/orders/new', '/mobile/requests/lost-found/returned', '/mobile/requests/lost-found/disposed', '/mobile/requests/orders/abc', `/mobile/requests/linen/${ID}`, `/mobile/requests/orders/${ID}/edit`, '/mobile/lost-found/new', '/mobile/requestsx']) {
    assert.equal(matchRequests(path), null, path);
  }
});

test('app=web 이 붙은 주소는 네이티브가 받지 않는다 — 처리 · 삭제 · 배송 달력을 웹에서 한다', () => {
  const ref = { kind: 'orders' as const, id: ID };
  assert.equal(resolveHref(requestHref(ref), routes).kind, 'native');
  assert.deepEqual(resolveHref(requestWebHref(ref), routes), { kind: 'web', href: requestWebHref(ref) });
  assert.equal(resolveHref(REQUEST_DELIVERY_CALENDAR_HREF, routes).kind, 'web');
  assert.equal(matchRequests('/mobile/requests', '?type=order&app=web&x=1'), null);
  // 비슷한 이름은 표시가 아니다.
  assert.deepEqual(matchRequests('/mobile/requests', '?myapp=web'), { target: null });
  assert.deepEqual(matchRequests('/mobile/requests', '?app=webby'), { target: null });
});

test('방금 만든 요청(created=1)은 웹 상세가 받는다 — 알림줄이 웹에만 있다', () => {
  assert.equal(matchRequests(`/mobile/requests/maintenance/${ID}`, '?created=1'), null);
  assert.equal(matchRequests(`/mobile/requests/lost-found/${ID}`, '?x=1&created=1'), null);
  assert.equal(resolveHref(`/mobile/requests/orders/${ID}?created=1`, routes).kind, 'web');
  // 비슷한 이름 · 다른 값은 네이티브가 받는다.
  assert.deepEqual(matchRequests(`/mobile/requests/orders/${ID}`, '?created=10'), { target: `orders/${ID}` });
  assert.deepEqual(matchRequests(`/mobile/requests/orders/${ID}`, '?recreated=1'), { target: `orders/${ID}` });
});

test('상세 가리킴은 종류/uuid 꼴만 읽는다', () => {
  assert.deepEqual(requestRefOf(`lost-found/${ID}`), { kind: 'lost-found', id: ID });
  for (const bad of [null, '', ID, `linen/${ID}`, `orders/${ID}/x`, 'orders/1']) assert.equal(requestRefOf(bad), null);
});

test('주소의 거르기 값 — 웹과 같은 이름, 모르는 값은 전체', () => {
  assert.deepEqual(requestFilterOf(''), NO_FILTER);
  assert.deepEqual(requestFilterOf('?type=lost-found&scope=mine&status=closed&building=b%201&date=7d'), {
    tab: 'lost', scope: 'mine', status: 'closed', building: 'b 1', range: { preset: '7d', startDate: null, endDate: null },
  });
  assert.equal(requestFilterOf('?type=order').tab, 'orders');
  assert.deepEqual(requestFilterOf('?type=linen&scope=x&status=y&date=1y&building=%E0%A4%A'), NO_FILTER);
  // 범위가 있으면 date 는 보지 않는다.
  assert.deepEqual(requestFilterOf('?date=today&startDate=2027-01-01&endDate=bad').range, { preset: 'all', startDate: '2027-01-01', endDate: null });
});

test('목록 API 쿼리는 기간만 싣는다', () => {
  assert.equal(requestsQuery(NO_RANGE), '');
  assert.equal(requestsQuery({ preset: '30d', startDate: null, endDate: null }), '?date=30d');
  assert.equal(requestsQuery({ preset: 'all', startDate: '2027-01-01', endDate: '2027-01-05' }), '?startDate=2027-01-01&endDate=2027-01-05');
  assert.equal(requestsQuery({ preset: 'today', startDate: null, endDate: '2027-01-05' }), '?endDate=2027-01-05');
  assert.equal(sameRange(NO_RANGE, { ...NO_RANGE }), true);
  assert.equal(sameRange(NO_RANGE, { ...NO_RANGE, preset: 'today' }), false);
});

test('스위치 바꾸기 — 보고 있거나 쓰는 중이면 미루고, 웹 자리가 목록이 아니면 네이티브로 바꾸지 않는다', () => {
  const base = { toNative: true, active: 'home', activePath: '/mobile', path: undefined, sheet: false, writing: false, opened: ['home', REQUESTS_SCREEN_ID, 'x'] };
  assert.deepEqual(requestsSwap(base), ['home', 'x']);
  assert.deepEqual(requestsSwap({ ...base, toNative: false }), ['home', 'x']);
  assert.equal(requestsSwap({ ...base, active: REQUESTS_SCREEN_ID }), null);
  assert.equal(requestsSwap({ ...base, active: 'menu', activePath: '/mobile/requests/orders/new' }), null);
  assert.equal(requestsSwap({ ...base, sheet: true }), null);
  assert.equal(requestsSwap({ ...base, writing: true }), null);
  assert.equal(requestsSwap({ ...base, path: '/mobile/requests/orders/new' }), null);
  assert.deepEqual(requestsSwap({ ...base, path: '/mobile/requests?type=order' }), ['home', 'x']);
  assert.deepEqual(requestsSwap({ ...base, toNative: false, path: '/mobile/requests/orders/new' }), ['home', 'x']);
});
