import assert from 'node:assert/strict';
import { test } from 'node:test';

import { navMarkerScript, navModeOf, sheetCentredAt, sheetMaxHeight, tabBarHeight, tabBarMarkerScript } from '../layout.ts';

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

test('시트 높이 한도 — 보통은 화면의 86%, 자판이 열리면 자판 위에 남는 자리 안으로', () => {
  // 태블릿 가로(800 높이) 가운데 카드: 자판이 없으면 86%.
  assert.equal(sheetMaxHeight({ height: 800, keyboard: 0, top: 24, centred: true }), 688);
  // 자판 370 — 카드는 자판 위(위아래 24)에 다 들어와야 한다.
  assert.equal(sheetMaxHeight({ height: 800, keyboard: 370, top: 24, centred: true }), 800 - 370 - 24 - 24);
  // 아래 시트: 높이에 자판만큼의 아래 여백이 들어 있다 — 위는 상태 줄 아래 8 까지만.
  assert.equal(sheetMaxHeight({ height: 844, keyboard: 0, top: 47, centred: false }), Math.round(844 * 0.86));
  assert.equal(sheetMaxHeight({ height: 390, keyboard: 250, top: 0, centred: false }), Math.round(390 * 0.86));
  assert.equal(sheetMaxHeight({ height: 700, keyboard: 300, top: 120, centred: false }), 700 - 120 - 8);
  assert.equal(sheetMaxHeight({ height: 800, keyboard: 370, top: 0, centred: true }), 800 - 370 - 48);
  // 자리가 거의 없어도 0 아래로 내려가지 않는다.
  assert.equal(sheetMaxHeight({ height: 400, keyboard: 380, top: 24, centred: true }), 120);
});

test('하단 탭 높이와 웹에 다는 표시 — 겹치면 overlay 와 높이, 없으면 off', () => {
  assert.equal(tabBarHeight(0), 74);
  assert.equal(tabBarHeight(34), 92);
  const attributes: Record<string, string> = {};
  const vars: Record<string, string> = {};
  const documentElement = {
    setAttribute: (name: string, value: string) => (attributes[name] = value),
    style: { setProperty: (name: string, value: string) => (vars[name] = value), removeProperty: (name: string) => delete vars[name] },
  };
  const run = (script: string) => new Function('window', 'document', 'MutationObserver', script)({}, { documentElement }, class {});
  run(tabBarMarkerScript(92));
  assert.deepEqual([attributes, vars], [{ 'data-staff-app-tabbar': 'overlay' }, { '--staff-app-tabbar-h': '92px' }]);
  run(tabBarMarkerScript(null));
  assert.deepEqual([attributes, vars], [{ 'data-staff-app-tabbar': 'off' }, {}]);
});
