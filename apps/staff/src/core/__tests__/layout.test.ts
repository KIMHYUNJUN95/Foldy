import assert from 'node:assert/strict';
import { test } from 'node:test';

import { navMarkerScript, navModeOf, sheetCentredAt } from '../layout.ts';

test('폭 600 미만은 하단 탭', () => {
  assert.equal(navModeOf(390, 844), 'tabs');
  assert.equal(navModeOf(599.5, 900), 'tabs');
  assert.equal(navModeOf(Number.NaN, 900), 'tabs');
});

test('600~1247 은 레일 — 아이패드 11형 가로(1210)도 레일이라 웹 2분할이 유지된다', () => {
  assert.equal(navModeOf(600, 900), 'rail');
  assert.equal(navModeOf(1000, 700), 'rail');
  assert.equal(navModeOf(1210, 834), 'rail');
  assert.equal(navModeOf(1247, 900), 'rail');
});

test('1248 이상이고 높이 600 이상이면 사이드바, 낮으면 레일', () => {
  assert.equal(navModeOf(1248, 600), 'sidebar');
  assert.equal(navModeOf(1376, 1032), 'sidebar');
  assert.equal(navModeOf(1400, 599), 'rail');
});

test('시트 가운데 카드는 폭 1000 · 높이 600 부터', () => {
  assert.equal(sheetCentredAt(999, 800), false);
  assert.equal(sheetCentredAt(1000, 600), true);
  assert.equal(sheetCentredAt(1200, 500), false);
});

test('표시 스크립트 — 달기 · 떼기, 문서가 아직 없으면 기다린다', () => {
  const calls: string[] = [];
  const run = (script: string, hasRoot: boolean) => {
    const element = {
      setAttribute: (k: string, v: string) => calls.push(`set ${k}=${v}`),
      removeAttribute: (k: string) => calls.push(`remove ${k}`),
    };
    const doc: { documentElement: typeof element | null } = { documentElement: hasRoot ? element : null };
    let fire: (() => void) | null = null;
    class Observer {
      constructor(cb: () => void) {
        fire = cb;
      }
      observe() {}
      disconnect() {
        calls.push('disconnect');
      }
    }
    new Function('window', 'document', 'MutationObserver', script)({}, doc, Observer);
    return {
      arrive: () => {
        doc.documentElement = element;
        fire?.();
      },
    };
  };
  run(navMarkerScript(true), true);
  run(navMarkerScript(false), true);
  assert.deepEqual(calls, ['set data-staff-app-nav=rail', 'remove data-staff-app-nav']);
  calls.length = 0;
  const late = run(navMarkerScript(true), false);
  assert.deepEqual(calls, []);
  late.arrive();
  assert.deepEqual(calls, ['set data-staff-app-nav=rail', 'disconnect']);
});
