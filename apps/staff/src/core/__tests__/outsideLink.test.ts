import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { markBrowsing, takeBrowsing } from '../../splash/signals.ts';
import { createOpenGate, OPEN_AGAIN_MS, outsideWay } from '../outsideLink.ts';

test('바깥 웹 주소는 앱 안 브라우저로', () => {
  for (const url of ['https://example.com/a?b=1#c', 'http://example.com', 'https://www.amazon.co.jp/dp/1', ' https://example.com ']) {
    assert.equal(outsideWay(url, 'message'), 'browser', url);
    assert.equal(outsideWay(url, 'web'), 'browser', url);
  }
});

test('전화 · 메일 · 문자는 OS 로 — 손님 글에서 온 것은 열지 않는다', () => {
  for (const url of ['tel:+1-415-555-0142', 'mailto:a@example.com', 'sms:+14155550142']) {
    assert.equal(outsideWay(url, 'web'), 'system', url);
    assert.equal(outsideWay(url, 'message'), null, url);
    assert.equal(outsideWay(url, 'device'), null, url);
  }
});

test('모르는 주소는 어디서 왔든 열지 않는다', () => {
  const bad = ['javascript:alert(1)', 'file:///etc/passwd', 'intent://x#Intent;end', 'data:text/html,x', 'about:blank', 'blob:https://a.test/1', 'foldy-staff://x', 'itms-apps://x', '//example.com', '', null, undefined];
  // 주소 앞부분으로 다른 사이트인 척하는 모양.
  for (const url of [...bad, 'https://www.airbnb.com@evil.test/', 'https://user:pw@example.com/', 'https://example.com\\@evil.test/']) {
    for (const from of ['message', 'web', 'device'] as const) assert.equal(outsideWay(url, from), null, String(url));
  }
});

test('휴대폰에 앱이 있으면 나은 곳(지도 · Airbnb · Booking.com · 스토어)은 OS 로', () => {
  const system = [
    'https://www.google.com/maps/search/?api=1&query=a',
    'https://google.co.jp/maps/place/x',
    'https://maps.google.com/?q=1,2',
    'https://maps.app.goo.gl/abc',
    'https://goo.gl/maps/abc',
    'https://maps.apple.com/?ll=1,2',
    'https://maps.apple/p/abc',
    'https://www.airbnb.com/rooms/1',
    'https://airbnb.co.kr/rooms/1',
    'https://www.airbnb.jp/hosting/listings/1',
    'https://abnb.me/x',
    'https://www.booking.com/hotel/jp/x.html',
    'https://admin.booking.com/hotel/x',
    'https://apps.apple.com/app/id1',
    'https://play.google.com/store/apps/details?id=x',
  ];
  for (const url of system) assert.equal(outsideWay(url, 'message'), 'system', url);
});

test('이름만 비슷한 사이트는 앱 안 브라우저로', () => {
  const lookalike = [
    'https://www.google.com/search?q=maps',
    'https://www.google.com/mapsx',
    'https://goo.gl/abc',
    'https://airbnb.com.evil.test/rooms/1',
    'https://airbnb-login.com/',
    'https://evilairbnb.com/',
    'https://airbnb.support/',
    'https://booking.com.evil.test/',
    'https://mybooking.com/',
    'https://maps.google.evil.test/',
    'https://www.airbnb.com:8443/',
  ];
  for (const url of lookalike) assert.equal(outsideWay(url, 'message'), 'browser', url);
});

test('국가 도메인은 확인한 것만 — 나머지는 앱 안 브라우저로', () => {
  for (const url of ['https://www.airbnb.co.uk/rooms/1', 'https://www.airbnb.com.tw/rooms/1', 'https://www.google.com.hk/maps/place/x']) assert.equal(outsideWay(url, 'message'), 'system', url);
  for (const url of ['https://airbnb.tk/rooms/1', 'https://www.airbnb.zz/rooms/1', 'https://airbnb.co.zz/', 'https://google.tk/maps/x', 'https://maps.google.zz/', 'https://google.com.zz/maps']) {
    assert.equal(outsideWay(url, 'message'), 'browser', url);
  }
});

test('주소 모양을 흔들어도 앱으로 넘기지 않는다', () => {
  assert.equal(outsideWay('HTTPS://WWW.AIRBNB.COM/rooms/1', 'message'), 'system');
  for (const url of ['https://www.airbnb.com./rooms/1', 'https://xn--arbnb-r4a.com/rooms/1', 'https://аirbnb.com/rooms/1', 'https://www.airbnb.com\u0000.evil.test/', 'https://www.airbnb\n.com/', 'https://www.airbnb.com\t@evil.test/']) {
    assert.notEqual(outsideWay(url, 'message'), 'system', JSON.stringify(url));
  }
});

test('기기 브라우저로 정한 것(가입 · 비밀번호 찾기 · PC 화면 · 스토어)은 늘 OS 로', () => {
  assert.equal(outsideWay('https://app.example.com/auth/login?mode=signup', 'device'), 'system');
  assert.equal(outsideWay('http://localhost:3107/admin', 'device'), 'system');
});

test('두 번 누르기: 잠깐은 한 번만 연다', () => {
  const gate = createOpenGate();
  assert.equal(gate(5000), true);
  assert.equal(gate(5000 + OPEN_AGAIN_MS - 1), false);
  assert.equal(gate(5000 + OPEN_AGAIN_MS), true);
  // 기기 시계가 뒤로 가도 막힌 채 남지 않는다.
  assert.equal(gate(100), true);
});

const src = join(import.meta.dirname, '../..');
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'));
const using = (pattern: RegExp) => sources.filter((name) => pattern.test(readFileSync(join(src, name), 'utf8')));

test('바깥 주소는 native/openOutside 한 곳에서만 연다', () => {
  assert.deepEqual(using(/expo-web-browser/), ['native/openOutside.ts']);
  assert.deepEqual(using(/\bopenURL\b/), ['native/openOutside.ts']);
});

test('앱 안 브라우저에 머리말(토큰)을 싣지 않는다', () => {
  assert.deepEqual(using(/additionalHeaderFields|openAuthSessionAsync/), []);
});

test('손님 메시지의 링크는 모두 손님 글로 연다 — 전화 · 메일이 열리지 않게', () => {
  const calls = sources
    .filter((name) => name.startsWith('messages/'))
    .flatMap((name) => [...readFileSync(join(src, name), 'utf8').matchAll(/openOutside\(.*?, '(\w+)'\)/g)].map((match) => match[1]));
  assert.ok(calls.length >= 2);
  assert.deepEqual([...new Set(calls)], ['message']);
});

test('가입과 비밀번호 찾기는 기기 브라우저로 — 둘은 한 화면의 탭이라 앱 안 브라우저에서 가입으로 넘어갈 수 있다', () => {
  const login = readFileSync(join(src, 'login/LoginScreen.tsx'), 'utf8');
  assert.match(login, /openOnDevice = \(url: string\) => \{\s*if \(origin\) openOutside\(url, 'device'\)/);
  assert.match(login, /openOnDevice\(links\.reset\)/);
  assert.match(login, /openOnDevice\(links\.signup\)/);
  assert.doesNotMatch(login, /openWeb\(links\.(reset|signup)\)/);
});

test('앱 안 브라우저 표시: 한 번만 쓰고, 못 열면 지운다', () => {
  assert.equal(takeBrowsing(), false);
  markBrowsing();
  assert.equal(takeBrowsing(), true);
  assert.equal(takeBrowsing(), false);
  assert.match(readFileSync(join(src, 'native/openOutside.ts'), 'utf8'), /catch \{[^}]*takeBrowsing\(\)/);
});
