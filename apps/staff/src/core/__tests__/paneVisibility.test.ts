import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { WEB_BLUR, panePresence, paneVisibilityScript } from '../paneVisibility.ts';

const SRC = join(import.meta.dirname, '..', '..');

test('화면을 `display: none` 으로 숨기지 않는다 — iOS 가 네이티브 뷰를 떼어 웹 화면이 처음부터 다시 열린다', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'));
  assert.ok(files.length > 50);
  const bad = files.filter((file) => /display['"]?\s*:[^,;}\n]*['"`]none/.test(readFileSync(join(SRC, file), 'utf8')));
  assert.deepEqual(bad, []);
});

test('숨긴 화면 — 자리와 크기는 그대로, 보이지도 눌리지도 읽히지도 않고, 네이티브에서 합쳐지거나 떨어지지 않는다', () => {
  const hidden = panePresence(false);
  assert.deepEqual(hidden, {
    collapsable: false,
    pointerEvents: 'none',
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
    style: { opacity: 0 },
  });
  assert.deepEqual(panePresence(true), {
    collapsable: false,
    pointerEvents: 'auto',
    accessibilityElementsHidden: false,
    importantForAccessibility: 'auto',
    style: { opacity: 1 },
  });
});

/** 문서 흉내 — `visibilityState` 는 진짜 브라우저처럼 Document.prototype 의 getter 다. */
function page(frames: unknown[] = []) {
  let real = 'visible';
  class Document extends EventTarget {
    activeElement: unknown = null;
    get visibilityState() {
      return real;
    }
  }
  const document = new Document() as Document & { hidden?: boolean };
  const heard: string[] = [];
  const attributes = new Set<string>();
  const replayed: string[] = [];
  Object.assign(document, {
    documentElement: {
      hasAttribute: (name: string) => attributes.has(name),
      setAttribute: (name: string) => attributes.add(name),
      removeAttribute: (name: string) => attributes.delete(name),
    },
  });
  const window = Object.assign([...frames], { document, Document, Event }) as unknown as { document: typeof document };
  const run = (visible: boolean) => new Function('window', paneVisibilityScript(visible))(window);
  // 앱은 문서가 시작될 때, 웹 코드보다 먼저 넣는다.
  run(true);
  document.addEventListener('visibilitychange', () => {
    heard.push(document.visibilityState);
    // 웹 진입 모션(entry-replay.ts)과 같은 판정.
    if (document.visibilityState === 'visible' && !attributes.has('data-pane')) replayed.push('splash');
  });
  return {
    window,
    document,
    heard,
    attributes,
    replayed,
    run,
    /** 앱이 뒤로 가거나 돌아올 때 웹 화면이 스스로 내는 신호. */
    system: (next: string) => {
      real = next;
      const event = new Event('visibilitychange');
      Object.defineProperty(event, 'isTrusted', { value: true });
      document.dispatchEvent(event);
    },
  };
}

test('앱이 숨긴 화면은 웹에도 숨은 것으로 보이고, 돌아오면 한 번 알린다 — 같은 값은 거듭 알리지 않는다', () => {
  const p = page();
  p.run(true);
  assert.deepEqual(p.heard, []);
  p.run(false);
  p.run(false);
  assert.deepEqual([p.heard, p.document.visibilityState, p.document.hidden], [['hidden'], 'hidden', true]);
  p.run(true);
  p.run(true);
  assert.deepEqual([p.heard, p.document.hidden], [['hidden', 'visible'], false]);
});

test('숨은 화면은 앱이 돌아와도 깨어나지 않고, 보이는 화면은 앱을 따라간다', () => {
  const p = page();
  p.run(false);
  p.system('hidden');
  p.system('visible');
  assert.deepEqual([p.heard, p.document.visibilityState], [['hidden'], 'hidden']);
  p.run(true);
  p.system('hidden');
  p.system('visible');
  assert.deepEqual(p.heard, ['hidden', 'visible', 'hidden', 'visible']);
});

test('탭을 옮겼다 돌아온 것은 다시 접속한 것이 아니다 — 웹 진입 모션이 나오지 않고 표시도 남지 않는다', () => {
  const p = page();
  p.run(false);
  p.run(true);
  assert.deepEqual([p.replayed, [...p.attributes]], [[], []]);
  p.system('hidden');
  p.system('visible');
  assert.deepEqual(p.replayed, ['splash']);
});

test('숨길 때 쓰던 칸에서 나와 자판을 내린다 — 2분할 오른쪽 칸(iframe) 안도 같이 숨긴다', () => {
  const inner = page();
  const outer = page([inner.window]);
  const left: string[] = [];
  outer.document.activeElement = { blur: () => left.push('outer') };
  inner.document.activeElement = { blur: () => left.push('inner') };
  outer.run(true);
  assert.deepEqual(left, []);
  outer.run(false);
  assert.deepEqual(left.sort(), ['inner', 'outer']);
  assert.equal(inner.document.visibilityState, 'hidden');
});

test('뒤로 물러나는 동반 화면 — 숨음은 알리지 않고 쓰던 칸에서만 나온다(iframe 안도)', () => {
  const inner = page();
  const outer = page([inner.window]);
  const left: string[] = [];
  outer.document.activeElement = { blur: () => left.push('outer') };
  inner.document.activeElement = { blur: () => left.push('inner') };
  new Function('window', WEB_BLUR)(outer.window);
  assert.deepEqual(left.sort(), ['inner', 'outer']);
  assert.deepEqual([outer.heard, outer.document.visibilityState], [[], 'visible']);
});

test('웹 화면이 물러나면 네이티브 초점도 놓는다 — 자판 내리기(Keyboard.dismiss)는 웹 화면을 모른다', () => {
  assert.match(readFileSync(join(SRC, 'web/WebPane.tsx'), 'utf8'), /useReleaseWebFocus\(visible\)/);
  assert.match(readFileSync(join(SRC, 'shell/Companion.tsx'), 'utf8'), /useReleaseWebFocus\(raised, /);
});
