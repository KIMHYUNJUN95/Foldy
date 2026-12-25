import assert from 'node:assert/strict';
import test from 'node:test';

import { openPageScript } from '../openPage.ts';
import { awayAfterShow, keyboardAfter, nativePathStep } from '../paneState.ts';

test('다른 화면에 다녀와도 탭 바를 치운 화면의 값은 남는다 — 닫힌 화면의 값만 지운다', () => {
  const away = { calendar: true, tasks: false, gone: true };
  const next = awayAfterShow(away, (id) => id !== 'gone');
  assert.deepEqual(next, { calendar: true, tasks: false });
  assert.equal(awayAfterShow(next, () => true), next);
});

test('앱 메뉴 · 시트가 열린 동안 올라온 자판은 뒤의 웹 화면을 줄이지 않는다 — 내려가는 것은 늘 받는다', () => {
  assert.equal(keyboardAfter(0, { up: true, value: 300 }, true), 0);
  assert.equal(keyboardAfter(0, { up: true, value: 300 }, false), 300);
  assert.equal(keyboardAfter(300, { up: true, value: 340 }, true), 300);
  assert.equal(keyboardAfter(300, { up: false, value: 0 }, true), 0);
});

test('보고 있는 탭을 다시 누르면 웹 셸이 실제로 구르는 칸을 맨 위로 올린다', () => {
  const log: string[] = [];
  const run = (href: string, shell: boolean) => {
    const column = { parentElement: { scrollTo: ({ top }: { top: number }) => log.push(`shell ${top}`) } };
    const location = { pathname: '/mobile/tasks', search: '', assign: (to: string) => log.push(`go ${to}`) };
    const window = { scrollTo: ({ top }: { top: number }) => log.push(`window ${top}`), matchMedia: () => ({ matches: false }) };
    const document = { querySelector: (selector: string) => (shell && selector === '[data-shell-column]' ? column : null) };
    new Function('window', 'document', 'location', openPageScript(href))(window, document, location);
    return log.splice(0);
  };
  assert.deepEqual(run('/mobile/tasks', true), ['shell 0']);
  assert.deepEqual(run('/mobile/tasks', false), ['window 0']);
  assert.deepEqual(run('/mobile', true), ['go /mobile']);
});

test('웹 화면이 네이티브 화면의 주소로 갔다 — 숨은 화면은 지금 화면을 빼앗지 않고 제 자리로만 돌아간다', () => {
  const base = { target: 'conversation' as const, visible: true, reverting: false, canGoBack: true, hasBefore: true };
  assert.deepEqual(nativePathStep(base), { take: true, revert: 'back' });
  assert.deepEqual(nativePathStep({ ...base, visible: false }), { take: false, revert: 'back' });
  assert.deepEqual(nativePathStep({ ...base, visible: false, canGoBack: false }), { take: false, revert: 'open' });
  assert.deepEqual(nativePathStep({ ...base, visible: false, canGoBack: false, hasBefore: false }), { take: false, revert: null });
  // 메시지 목록은 기록이 바뀌어 뒤로 가기를 쓰지 않는다.
  assert.deepEqual(nativePathStep({ ...base, target: 'inbox' }), { take: true, revert: 'open' });
  assert.deepEqual(nativePathStep({ ...base, target: 'inbox', visible: false }), { take: false, revert: 'open' });
  // 되돌리는 중에 거듭 온 신호.
  assert.deepEqual(nativePathStep({ ...base, reverting: true }), { take: false, revert: null });
});
