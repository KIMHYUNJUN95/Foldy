import assert from 'node:assert/strict';
import test from 'node:test';

import { openPageScript, scrollTopScript } from '../openPage.ts';
import { awayAfterShow, blockedFirst, bodyView, keyboardAfter, nativePathStep, nextTarget, shownWhile, tabPress } from '../paneState.ts';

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
  const run = (script: string, shell: boolean) => {
    const column = { parentElement: { scrollTo: ({ top }: { top: number }) => log.push(`shell ${top}`) } };
    const location = { pathname: '/mobile/tasks', search: '', assign: (to: string) => log.push(`go ${to}`) };
    const window = { scrollTo: ({ top }: { top: number }) => log.push(`window ${top}`), matchMedia: () => ({ matches: false }), dispatchEvent: (event: { type: string; detail: string }) => log.push(`${event.type} ${event.detail}`) };
    const CustomEvent = function (this: object, type: string, init: object) {
      Object.assign(this, { type }, init);
    };
    const document = { querySelector: (selector: string) => (shell && selector === '[data-shell-column]' ? column : null) };
    new Function('window', 'document', 'location', 'CustomEvent', script)(window, document, location, CustomEvent);
    return log.splice(0);
  };
  assert.deepEqual(run(openPageScript('/mobile/tasks'), true), ['shell 0']);
  assert.deepEqual(run(openPageScript('/mobile/tasks'), false), ['window 0']);
  assert.deepEqual(run(openPageScript('/mobile'), true), ['go /mobile']);
  // 웹 탭 바와 같이: 첫 화면에서 다시 누를 때만 알린다. 하위 화면이면 첫 화면으로 갈 뿐이다.
  assert.deepEqual(run(openPageScript('/mobile/tasks', 'tasks'), true), ['shell 0', 'foldy:tab-retap tasks']);
  assert.deepEqual(run(openPageScript('/mobile', 'home'), true), ['go /mobile']);
  assert.deepEqual(run(scrollTopScript(), true), ['shell 0']);
});

test('웹 화면이 네이티브 화면의 주소로 갔다 — 숨은 화면은 지금 화면을 빼앗지 않고 제 자리로만 돌아간다', () => {
  const base = { target: 'detail' as const, visible: true, reverting: false, canGoBack: true, hasBefore: true };
  assert.deepEqual(nativePathStep(base), { take: true, revert: 'back' });
  assert.deepEqual(nativePathStep({ ...base, visible: false }), { take: false, revert: 'back' });
  assert.deepEqual(nativePathStep({ ...base, visible: false, canGoBack: false }), { take: false, revert: 'open' });
  assert.deepEqual(nativePathStep({ ...base, visible: false, canGoBack: false, hasBefore: false }), { take: false, revert: null });
  // 메시지 목록은 기록이 바뀌어 뒤로 가기를 쓰지 않는다.
  assert.deepEqual(nativePathStep({ ...base, target: 'root' }), { take: true, revert: 'open' });
  assert.deepEqual(nativePathStep({ ...base, target: 'root', visible: false }), { take: false, revert: 'open' });
  // 되돌리는 중에 거듭 온 신호.
  assert.deepEqual(nativePathStep({ ...base, reverting: true }), { take: false, revert: null });
});

test('탭을 누르면 — 지금 보고 있는 탭만 첫 화면으로 돌린다', () => {
  assert.equal(tabPress('tasks', 'tasks'), 'root');
  // 메뉴로 연 화면 때문에 불만 켜진 탭 · 다른 탭: 옮기기만 한다(그 탭에서 쓰던 글이 남는다).
  assert.equal(tabPress('tasks', 'menu'), 'show');
  assert.equal(tabPress('messages', 'tasks'), 'show');
});

test('웹 화면이 모두 떨어지면(연결 실패 · 다시 시도) 그려졌다는 표시도 비운다', () => {
  const shown = { home: true };
  assert.equal(shownWhile(true, shown), shown);
  const empty = shownWhile(false, shown);
  assert.deepEqual(empty, {});
  assert.equal(shownWhile(false, empty), empty);
});

test('주소로 네이티브 화면을 열면 목록이어도 새 신호가 된다', () => {
  const first = nextTarget(null, 'messages', 'a');
  assert.deepEqual(first, { screen: 'messages', id: 'a', search: '', seq: 1 });
  const list = nextTarget(first, 'messages', null);
  assert.deepEqual(list, { screen: 'messages', id: null, search: '', seq: 2 });
  assert.equal(nextTarget(list, 'messages', null).seq, 3);
});

test('첫 문서 전에 막힌 이동은 실패로 끝낸다 — 앱 안 주소 · 로그인 · 이미 열린 화면은 아니다', () => {
  for (const kind of ['external', 'desktop', 'file', 'blocked'] as const) {
    assert.equal(blockedFirst(kind, false), true, kind);
    assert.equal(blockedFirst(kind, true), false, kind);
  }
  for (const kind of ['app', 'internal', 'login'] as const) assert.equal(blockedFirst(kind, false), false, kind);
});

test('본문 — 스위치가 꺼져 있으면 웹 로그인이 끝나야 모든 화면이 붙는다(전과 같다)', () => {
  for (const webStage of ['checking', 'moving', 'entered', 'unreachable', 'rejected'] as const) {
    for (const nativeActive of [true, false]) {
      for (const shown of [true, false]) {
        const ready = webStage === 'moving' || webStage === 'entered';
        assert.deepEqual(
          bodyView({ detached: false, webStage, nativeActive, shown }),
          {
            webReady: ready,
            natives: ready,
            failed: webStage === 'unreachable',
            handoff: webStage !== 'unreachable' && !ready,
            waiting: webStage !== 'unreachable' && (!ready || (!nativeActive && !shown)),
          },
          `${webStage} ${nativeActive} ${shown}`,
        );
      }
    }
  }
});

test('본문 — 네이티브 홈이면 네이티브 화면은 늘 살아 있고, 연결 오류는 웹 화면을 볼 때만', () => {
  for (const webStage of ['checking', 'moving', 'entered', 'unreachable', 'rejected'] as const) {
    const home = bodyView({ detached: true, webStage, nativeActive: true, shown: false });
    assert.deepEqual([home.natives, home.failed, home.handoff, home.waiting], [true, false, false, false], webStage);
    const web = bodyView({ detached: true, webStage, nativeActive: false, shown: false });
    assert.deepEqual([web.natives, web.failed, web.handoff, web.waiting], [true, webStage === 'unreachable', false, webStage !== 'unreachable'], webStage);
  }
  assert.equal(bodyView({ detached: true, webStage: 'entered', nativeActive: false, shown: true }).waiting, false);
});
