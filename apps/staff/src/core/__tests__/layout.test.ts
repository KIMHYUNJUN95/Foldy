import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { navMarkerScript, navModeOf, stackTopBleed, statusBarLight, statusStripDim, tabBarHeight, tabBarMarkerScript, webTopLift } from '../layout.ts';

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

test('웹 화면 칸 — iOS 는 상태 줄 자리까지 올린다(웹이 env 로 비운다), Android 는 그대로', () => {
  assert.equal(webTopLift('ios', 59), 59);
  assert.equal(webTopLift('ios', 0), 0);
  assert.equal(webTopLift('android', 32), 0);
  assert.equal(webTopLift('web', 20), 0);
  assert.equal(webTopLift('ios', Number.NaN), 0);
  assert.equal(webTopLift('ios', -4), 0);
});

test('상태 줄 어둡게 — 웹 화면이 상태 줄까지 찼으면 웹의 막이 덮으므로 앱은 덮지 않는다', () => {
  assert.equal(statusStripDim({ dimmed: true, lift: 59, native: false }), false);
  assert.equal(statusStripDim({ dimmed: true, lift: 0, native: false }), true);
  assert.equal(statusStripDim({ dimmed: true, lift: 59, native: true }), true);
  assert.equal(statusStripDim({ dimmed: false, lift: 0, native: false }), false);
});

test('네이티브 스택 — 밀어서 뒤로가 있는 iOS 한 칸 화면만 상태 줄까지 올린다', () => {
  assert.equal(stackTopBleed({ platform: 'ios', topInset: 59, still: false }), 59);
  assert.equal(stackTopBleed({ platform: 'ios', topInset: 59, still: true }), 0);
  assert.equal(stackTopBleed({ platform: 'android', topInset: 32, still: false }), 0);
  assert.equal(stackTopBleed({ platform: 'ios', topInset: Number.NaN, still: false }), 0);
});

test('상태 줄 글자 — 지금 보이는 웹 화면에 어두운 전체 화면 창이 열린 동안만 밝게', () => {
  const on = { modal: true, dark: true, native: false, covered: false };
  assert.equal(statusBarLight(on), true);
  // 닫히면(새 문서 · 화면 오류 · 뒤로 모두 modal 닫힘으로 온다) 바로 원래대로 — 남은 dark 값은 믿지 않는다.
  assert.equal(statusBarLight({ ...on, modal: false }), false);
  assert.equal(statusBarLight({ ...on, dark: false }), false);
  // 네이티브 화면 · 앱 메뉴 · 로그아웃 · 회사 바꾸기가 덮고 있으면 그 화면의 색이 기준이다.
  assert.equal(statusBarLight({ ...on, native: true }), false);
  assert.equal(statusBarLight({ ...on, covered: true }), false);
});

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
/** 줄바꿈 · 들여쓰기를 한 칸으로 — 모양을 볼 때 줄 나눔에 매이지 않게. */
const flat = (source: string) => source.replace(/\s+/g, ' ');

test('앱 틀 — 웹 화면만 상태 줄 자리까지 올리고, 화면 칸은 그대로 상태 줄만큼 내려 둔다', () => {
  const shell = flat(read('../../shell/Shell.tsx'));
  assert.ok(shell.includes('const webLift = webTopLift(Platform.OS, insets.top);'));
  assert.ok(shell.includes('lift={webLift}'));
  // 네이티브 화면 · 자리 표시는 전과 같이 상태 줄 아래에서 시작한다.
  assert.ok(shell.includes('<View style={[styles.main, { paddingTop: insets.top }]}>'));
  // 상태 줄 띠는 판정을 거친 값만 — 늘 어둡게(`on={dimmed}`)도, 다른 값을 넣는 것도 아니다.
  assert.ok(
    shell.includes(
      '<View style={[styles.statusStrip, { height: insets.top }]} pointerEvents="none"> <Dim on={statusStripDim({ dimmed, lift: webLift, native: nativeActive })} /> </View>',
    ),
  );
});

test('웹 화면 — 올린 만큼만 위로, 기본은 0, 실패 화면은 그만큼 다시 내린다', () => {
  const pane = flat(read('../../web/WebPane.tsx'));
  // 밀어서 뒤로는 웹 셸 엔진 하나만 — iOS 손짓을 켜면 화면 끝에서 둘이 겹친다.
  assert.match(pane, /allowsBackForwardNavigationGestures=\{false\}/);
  assert.match(pane, /\{ origin, version, href,[^}]*\blift = 0,[^}]*\}/);
  assert.equal(pane.match(/\blift = /g)?.length, 1);
  assert.ok(pane.includes('lift > 0 && { top: -lift }'));
  assert.ok(pane.includes('<View style={[styles.failed, { marginTop: lift }]}>'));
});

test('네이티브 스택 — 올린 만큼 안쪽을 내리고, 나무 모양은 언제나 같다(회전 · 창 폭이 바뀌어도 화면을 다시 만들지 않는다)', () => {
  const stack = flat(read('../../ui/NativeStack.tsx'));
  // 두 칸(still)은 올리지 않는다 — 판정에 그대로 넘긴다.
  assert.ok(stack.includes('const bleed = stackTopBleed({ platform: Platform.OS, topInset: useSafeAreaInsets().top, still });'));
  assert.ok(stack.includes('<ScreenStack style={[styles.fill, { marginTop: 0 - bleed }]}'));
  assert.ok(stack.includes('bleed={bleed}'));
  // 바깥 칸이 상태 줄 자리를 비우고 안쪽 칸이 화면을 안는다 — 둘 다 조건 없이.
  assert.ok(
    stack.includes(
      '<View style={[styles.fill, { paddingTop: bleed }]}> <View style={styles.fill}>{children}</View> </View> </ScreenLeavingContext.Provider>',
    ),
  );
  // 값에 따라 나무를 갈아 끼우는 갈림이 없다(0 ↔ 양수에서 children 이 다시 마운트된다).
  assert.doesNotMatch(stack, /bleed\s*(>|<|===|!==|\?|&&|\|\|)/);
  assert.doesNotMatch(stack, /(\?|&&|\|\|)\s*\(?\s*children/);
});

test('상태 줄 글자 — 앱 틀은 판정이 참일 때만 밝은 글자를 얹고, 네이티브 사진 크게 보기도 밝게 한다', () => {
  const shell = flat(read('../../shell/Shell.tsx'));
  assert.ok(shell.includes("const dark = message.open && message.dark === true;"));
  assert.ok(shell.includes('statusBarLight({ modal: !!modal[active], dark: !!darkModal[active], native: nativeActive, covered: drawer || raised || leaving || switching })'));
  assert.ok(shell.includes('{lightStatus ? <StatusBar style="light" /> : null}'));
  assert.equal(shell.match(/<StatusBar /g)?.length, 1);
  // 기본은 앱 뿌리의 어두운 글자 하나.
  assert.ok(flat(read('../../app/_layout.tsx')).includes('<StatusBar style="dark" />'));
  assert.ok(flat(read('../../messages/ui/PhotoViewer.tsx')).includes('<StatusBar style="light" />'));
});
