import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { backAction, ESCAPE_GRACE_MS } from '../back.ts';
import { paneAfterCrash, CRASH_WINDOW_MS } from '../pane.ts';
import { pageGuardScript, parsePageGuardMessage } from '../pageGuard.ts';

/** 웹 문서를 흉내 낸 작은 환경에서 스크립트를 실제로 돌린다. */
function page() {
  const posted: string[] = [];
  const opened: unknown[] = [];
  const listeners: ((event: unknown) => void)[] = [];
  const clicks: string[] = [];
  class HTMLAnchorElement {
    href = '';
    download: string | null = null;
    getAttribute(name: string) {
      return name === 'href' ? this.href : null;
    }
    hasAttribute(name: string) {
      return name === 'download' && this.download !== null;
    }
    closest() {
      return this;
    }
    click() {
      clicks.push(this.href);
    }
  }
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
    HTMLAnchorElement,
    open: (...args: unknown[]) => (opened.push(args[0]), 'win'),
  };
  window.window = window;
  window.document = { addEventListener: (_: string, fn: (event: unknown) => void) => listeners.push(fn) };
  const run = () => vm.runInNewContext(pageGuardScript(), window);
  run();
  const first = posted.splice(0);
  return { first, window: window as { open: (...args: unknown[]) => unknown }, posted, opened, listeners, clicks, HTMLAnchorElement, run };
}

test('빈 창은 막고 앱에 알린다 — 지금 화면을 덮지 않는다', () => {
  const p = page();
  for (const args of [[], [''], ['about:blank', '_blank'], [undefined]]) assert.equal(p.window.open(...args), null);
  assert.deepEqual(p.opened, []);
  assert.equal(p.posted.length, 4);
  assert.equal(parsePageGuardMessage(p.posted[0]), 'window');
});

test('주소가 있는 창은 그대로 연다', () => {
  const p = page();
  assert.equal(p.window.open('https://files.example/a.pdf', '_blank'), 'win');
  assert.deepEqual(p.opened, ['https://files.example/a.pdf']);
  assert.deepEqual(p.posted, []);
});

test('페이지가 만든 파일(blob · data) 내려받기는 막고 알린다, 서버 파일은 그대로', () => {
  const p = page();
  const a = new p.HTMLAnchorElement();
  a.download = 'x.xlsx';
  a.href = 'blob:https://app.example.com/1';
  a.click();
  assert.deepEqual(p.clicks, []);
  assert.equal(parsePageGuardMessage(p.posted[0]), 'file');
  let prevented = 0;
  const event = (target: unknown) => ({ target, preventDefault: () => (prevented += 1), stopPropagation: () => undefined });
  p.listeners[0](event(a));
  assert.equal(prevented, 1);
  a.href = '/api/file.pdf';
  a.click();
  p.listeners[0](event(a));
  assert.equal(prevented, 1);
  assert.deepEqual(p.clicks, ['/api/file.pdf']);
});

test('새 문서가 시작되면 한 번 알린다 — 앱은 이때만 옛 문서의 시트 표시를 지운다(주소만 바뀐 것은 새 문서가 아니다)', () => {
  const p = page();
  assert.deepEqual(p.first.map(parsePageGuardMessage), ['document']);
  p.run();
  assert.deepEqual(p.posted, []);
});

test('두 번 넣어도 한 번만 건다', () => {
  const p = page();
  p.run();
  p.window.open('');
  assert.equal(p.posted.length, 1);
  assert.equal(p.listeners.length, 1);
});

test('가로채기 신호가 아닌 글은 무시한다', () => {
  for (const raw of ['', '{}', 'x', '{"v":1,"type":"open-menu"}', '{"foldyGuard":"other"}', null]) assert.equal(parsePageGuardMessage(raw), null);
});

const BACK = { locked: false, overlay: false, modalOpen: false, lastEscapeAt: 0, now: 10_000, canGoBack: true, onHome: true };

test('Android 뒤로 — 앱 창 → 웹 시트 → 웹 뒤로 → 홈 → 나가기', () => {
  assert.equal(backAction({ ...BACK, locked: true, overlay: true }), 'ignore');
  assert.equal(backAction({ ...BACK, overlay: true, modalOpen: true }), 'close-overlay');
  // 동반 화면의 시트 · 통화가 앞에 있으면 거듭 눌러도 그것만 받는다. 로그아웃 중이면 아무것도 하지 않는다.
  assert.equal(backAction({ ...BACK, companion: true, overlay: true, modalOpen: true, lastEscapeAt: BACK.now }), 'companion-escape');
  assert.equal(backAction({ ...BACK, companion: true, locked: true }), 'ignore');
  assert.equal(backAction({ ...BACK, modalOpen: true }), 'escape');
  assert.equal(backAction({ ...BACK, modalOpen: true, canGoBack: false }), 'escape');
  assert.equal(backAction(BACK), 'web-back');
  assert.equal(backAction({ ...BACK, canGoBack: false, onHome: false }), 'home');
  assert.equal(backAction({ ...BACK, canGoBack: false }), 'exit');
});

test('Esc 를 안 받는 시트에 갇히지 않는다 — 곧바로 다시 누르면 다음 단계', () => {
  assert.equal(backAction({ ...BACK, modalOpen: true, lastEscapeAt: BACK.now - ESCAPE_GRACE_MS + 1 }), 'web-back');
  assert.equal(backAction({ ...BACK, modalOpen: true, lastEscapeAt: BACK.now - ESCAPE_GRACE_MS - 1 }), 'escape');
});

test('웹 탭에서 통화 중이면 거듭 눌러도 화면을 떠나지 않는다 — 통화 · 마이크가 숨은 채 이어지지 않게', () => {
  for (const lastEscapeAt of [0, BACK.now - 1]) {
    for (const canGoBack of [true, false]) assert.equal(backAction({ ...BACK, modalOpen: true, call: true, lastEscapeAt, canGoBack, onHome: false }), 'escape');
  }
  assert.equal(backAction({ ...BACK, modalOpen: true, call: true, locked: true }), 'ignore');
});

test('웹 화면 프로세스가 죽으면 — 숨은 화면은 볼 때, 보이는 화면은 바로 새로 읽고, 거듭 죽을 때만 오류', () => {
  assert.equal(paneAfterCrash({ visible: false, lastCrashAt: null, now: 1000 }), 'reload-when-shown');
  assert.equal(paneAfterCrash({ visible: true, lastCrashAt: null, now: 1000 }), 'reload');
  assert.equal(paneAfterCrash({ visible: true, lastCrashAt: 1000, now: 1000 + CRASH_WINDOW_MS - 1 }), 'failed');
  assert.equal(paneAfterCrash({ visible: true, lastCrashAt: 1000, now: 1000 + CRASH_WINDOW_MS + 1 }), 'reload');
});
