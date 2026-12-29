import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SIGN_OUT_ON_LOAD } from '../signOut.ts';

function page(pathname: string, ready: boolean) {
  const sent: { method: string; action: string }[] = [];
  const later: (() => void)[] = [];
  const document = {
    body: ready ? { appendChild: () => {} } : (null as { appendChild: () => void } | null),
    createElement: () => {
      const form = { method: '', action: '', submit: () => void sent.push({ method: form.method, action: form.action }) };
      return form;
    },
  };
  const window = {};
  return {
    sent,
    document,
    run: () => new Function('window', 'document', 'location', 'setTimeout', SIGN_OUT_ON_LOAD)(window, document, { pathname }, (fn: () => void) => later.push(fn)),
    tick: () => later.splice(0).forEach((fn) => fn()),
  };
}

test('숨은 로그아웃 화면 — 문서의 몸통이 생기는 대로 한 번만 폼을 보낸다', () => {
  const p = page('/mobile/app-companion', false);
  p.run();
  p.run();
  p.tick();
  assert.deepEqual(p.sent, []);
  p.document.body = { appendChild: () => {} };
  p.tick();
  p.run();
  p.tick();
  assert.deepEqual(p.sent, [{ method: 'POST', action: '/auth/sign-out' }]);
});

test('가입 · 이용 불가 화면으로 넘어갔어도 보낸다. 로그인 화면이면 이미 나간 것이다', () => {
  for (const path of ['/onboarding', '/mobile/unavailable']) {
    const p = page(path, true);
    p.run();
    assert.equal(p.sent.length, 1, path);
  }
  const login = page('/auth/login', true);
  login.run();
  assert.deepEqual(login.sent, []);
});
