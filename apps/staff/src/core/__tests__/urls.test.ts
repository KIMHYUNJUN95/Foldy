import assert from 'node:assert/strict';
import test from 'node:test';

import { activeIdForPath, appUrl, captchaSignalAllowed, classifyNavigation, isOwnOrigin, isOwnPath, originOf, parseHttpUrl, withQuery } from '../urls.ts';

const ORIGIN = 'https://app.example.com';

test('주소 나누기 — 출처 · 경로 · 기본 포트', () => {
  assert.deepEqual(parseHttpUrl('https://App.Example.com:443/mobile/a?x=1#h'), {
    origin: ORIGIN,
    path: '/mobile/a',
    search: '?x=1',
  });
  assert.equal(originOf('http://127.0.0.1:3107'), 'http://127.0.0.1:3107');
  assert.equal(originOf('http://localhost:80/x'), 'http://localhost');
  assert.equal(parseHttpUrl('https://app.example.com@evil.test/'), null);
  assert.equal(parseHttpUrl('https://user:pw@app.example.com/'), null);
  assert.equal(parseHttpUrl('https://app.example.com\\@evil.test/'), null);
  assert.equal(parseHttpUrl('javascript:alert(1)'), null);
  assert.equal(parseHttpUrl('//app.example.com/x'), null);
  assert.equal(parseHttpUrl(undefined), null);
});

test('이동 판정 — 우리 서버만 앱 안, 바깥은 시스템 브라우저', () => {
  assert.deepEqual(classifyNavigation(`${ORIGIN}/mobile/cleaning?d=1`, ORIGIN), {
    kind: 'app',
    path: '/mobile/cleaning',
    search: '?d=1',
  });
  assert.equal(classifyNavigation(`${ORIGIN}/auth/app-session`, ORIGIN).kind, 'handoff');
  assert.equal(classifyNavigation(`${ORIGIN}/auth/login?view=email`, ORIGIN).kind, 'login');
  assert.deepEqual(classifyNavigation(`${ORIGIN}/auth/sign-out`, ORIGIN), { kind: 'login', signOut: true });
  assert.equal(classifyNavigation(`${ORIGIN}/auth/login-help`, ORIGIN).kind, 'app');
  assert.equal(classifyNavigation('https://app.example.com.evil.test/mobile', ORIGIN).kind, 'external');
  assert.equal(classifyNavigation('http://app.example.com/mobile', ORIGIN).kind, 'external');
  assert.equal(classifyNavigation('https://app.example.com:8443/mobile', ORIGIN).kind, 'external');
  assert.equal(classifyNavigation('tel:+81-3-0000-0000', ORIGIN).kind, 'external');
  assert.equal(classifyNavigation('mailto:a@example.com', ORIGIN).kind, 'external');
  assert.equal(classifyNavigation('about:blank', ORIGIN).kind, 'internal');
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'intent://x#Intent;end', 'data:text/html,x', '', null]) {
    assert.equal(classifyNavigation(bad, ORIGIN).kind, 'blocked', String(bad));
  }
});

test('글자를 바꿔 쓴 주소도 같은 주소로 본다', () => {
  for (const path of ['/auth/%6Cogin', '/auth//login', '/auth/./login', '/x/../auth/login', '/auth\\login', '/%61uth/login', '/auth/login/']) {
    assert.equal(classifyNavigation(`${ORIGIN}${path}`, ORIGIN).kind, 'login', path);
  }
  assert.deepEqual(classifyNavigation(`${ORIGIN}/auth/%73ign-out`, ORIGIN), { kind: 'login', signOut: true });
  assert.equal(classifyNavigation(`${ORIGIN}/auth/app%2Dsession`, ORIGIN).kind, 'handoff');
  assert.equal(classifyNavigation(`${ORIGIN}/mobile/%E0%A4%A`, ORIGIN).kind, 'blocked');
  assert.deepEqual(classifyNavigation(`${ORIGIN}/mobile/%EA%B0%80?d=%31`, ORIGIN), { kind: 'app', path: '/mobile/가', search: '?d=%31' });
});

test('PC 화면(/admin · /ops)은 앱 안에서 열지 않는다', () => {
  for (const path of ['/admin', '/admin/settings', '/%61dmin', '/ops', '/ops/x']) {
    assert.equal(classifyNavigation(`${ORIGIN}${path}`, ORIGIN).kind, 'desktop', path);
  }
  assert.equal(classifyNavigation(`${ORIGIN}/administration`, ORIGIN).kind, 'app');
  assert.equal(classifyNavigation(`${ORIGIN}/mobile/calendar/ops`, ORIGIN).kind, 'app');
});

test('페이지가 만든 파일 주소는 파일로 가린다', () => {
  assert.equal(classifyNavigation(`blob:${ORIGIN}/1-2-3`, ORIGIN).kind, 'file');
});

test('보안 문자 신호 — 출처는 보낸 곳, 화면은 앱이 기억한 주소로 본다', () => {
  const page = `${ORIGIN}/auth/app-captcha?lang=ko`;
  assert.equal(captchaSignalAllowed(ORIGIN, page, ORIGIN), true); // Android 는 출처만 준다
  assert.equal(captchaSignalAllowed(page, page, ORIGIN), true);
  assert.equal(captchaSignalAllowed('https://evil.test', page, ORIGIN), false);
  assert.equal(captchaSignalAllowed(ORIGIN, `${ORIGIN}/mobile`, ORIGIN), false);
  assert.equal(captchaSignalAllowed(ORIGIN, null, ORIGIN), false);
});

test('신호를 보낸 곳 확인', () => {
  assert.equal(isOwnOrigin(`${ORIGIN}/mobile`, ORIGIN), true);
  assert.equal(isOwnOrigin('https://evil.test/mobile', ORIGIN), false);
  assert.equal(isOwnOrigin(ORIGIN, ORIGIN), true);
  assert.equal(isOwnOrigin('about:blank', ORIGIN), false);
  assert.equal(isOwnPath(`${ORIGIN}/auth/app-captcha?lang=ko`, ORIGIN, '/auth/app-captcha'), true);
  assert.equal(isOwnPath(`${ORIGIN}/mobile`, ORIGIN, '/auth/app-captcha'), false);
  assert.equal(isOwnPath('https://evil.test/auth/app-captcha', ORIGIN, '/auth/app-captcha'), false);
});

test('서버가 준 경로만 주소로 — 바깥 주소로는 못 간다', () => {
  assert.equal(appUrl(ORIGIN, '/mobile/tasks'), `${ORIGIN}/mobile/tasks`);
  assert.equal(appUrl(ORIGIN, '//evil.test/x'), null);
  assert.equal(appUrl(ORIGIN, 'https://evil.test/x'), null);
  assert.equal(appUrl(ORIGIN, '/\\evil.test'), null);
  assert.equal(withQuery(`${ORIGIN}/auth/app-captcha`, { lang: 'ko' }), `${ORIGIN}/auth/app-captcha?lang=ko`);
  assert.equal(withQuery(`${ORIGIN}/a?x=1`, { y: 'a b' }), `${ORIGIN}/a?x=1&y=a%20b`);
});

test('불 켤 항목 — 가장 길게 맞는 주소, 홈은 정확히 같을 때만', () => {
  const items = [
    { id: 'home', href: '/mobile' },
    { id: 'calendar', href: '/mobile/calendar' },
    { id: 'ops-calendar', href: '/mobile/calendar/ops' },
    { id: 'account', href: '/account?mode=mobile' },
  ];
  assert.equal(activeIdForPath('/mobile', items), 'home');
  assert.equal(activeIdForPath('/mobile/calendar/2026-12', items), 'calendar');
  assert.equal(activeIdForPath('/mobile/calendar/ops/x', items), 'ops-calendar');
  assert.equal(activeIdForPath('/mobile/calendars', items), null);
  assert.equal(activeIdForPath('/mobile/unknown', items), null);
  assert.equal(activeIdForPath('/account', items), 'account');
});
