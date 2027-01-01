import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  YURA_HOME_BOTTOM_LEFT as WEB_LEFT,
  YURA_SIZE_PHONE as WEB_PHONE,
  YURA_SIZE_WIDE as WEB_WIDE,
  isSameYuraSpot,
  yuraFloatSize,
  yuraHomeFromPoint,
  yuraPointFromHome,
  type YuraArea,
} from '../../../../../src/components/ai/yura-float-model.ts';
import { YURA_MOTION } from '../../../../../src/components/ai/yura-motion.ts';
import { YURA_ART } from '../../../../../src/components/ai/yura-art.ts';

import { buildYuraArt } from '../../../scripts/yura-art.mjs';
import { yuraArt } from '../../yura/yuraArt.generated.ts';
import { STAFF_APP_YURA_OPEN_EVENT, STAFF_APP_YURA_SHOW_EVENT } from '../contract.ts';
import { tabBarHeight } from '../layout.ts';
import {
  NO_YURA,
  YURA_ASK_MS,
  YURA_LINK_START,
  YURA_OPEN_GAP_MS,
  yuraDrawn,
  yuraKept,
  yuraLinkStep,
  yuraOpensAgain,
  yuraSceneKey,
  type YuraLink,
  YURA_HOLD_MS,
  YURA_HOME_LEFT,
  YURA_UNDO_MS,
  sameYuraSpot,
  yuraBox,
  yuraHidUndo,
  yuraHomeAt,
  yuraOpenScript,
  yuraPoint,
  yuraShowScript,
  yuraShown,
  yuraSignal,
  yuraSize,
  yuraSpotFlags,
  type YuraBox,
  type YuraHome,
} from '../yura.ts';

const insets = { top: 59, bottom: 34, left: 0, right: 0 };
const phone = { width: 393, height: 852, insets, navWidth: 0, tabBar: tabBarHeight(34) };
const tablet = { width: 1376, height: 1032, insets: { top: 24, bottom: 20, left: 0, right: 0 }, navWidth: 248, tabBar: 0 };
/** 웹 모델의 칸으로 옮긴 것 — 장애물은 앱에 없다(탭 바는 바닥에 이미 들어 있다). */
const webArea = (box: YuraBox): YuraArea => ({ minX: box.minX, maxX: box.maxX, minY: box.minY, floor: box.maxY + box.size, obstacles: [], size: box.size });

test('신호 — 보임 · 오늘 숨김 · 얼굴만 받고, 같으면 같은 객체', () => {
  const on = yuraSignal(NO_YURA, { visible: true, hidden: false, alert: true });
  assert.deepEqual(on, { visible: true, hidden: false, alert: true });
  assert.equal(yuraSignal(on, { visible: true, hidden: false, alert: true }), on);
  assert.deepEqual(yuraSignal(on, { visible: true, hidden: true }), { visible: true, hidden: true, alert: false });
  // 안 보이는 사람에게는 나머지 값이 남지 않는다.
  assert.equal(yuraSignal(on, { visible: false, hidden: true, alert: true }), NO_YURA);
});

test('크기 — 웹과 같은 72 / 88', () => {
  assert.equal(WEB_PHONE, 72);
  assert.equal(WEB_WIDE, 88);
  for (const [w, h] of [[393, 852], [852, 393], [600, 600], [673, 841], [1376, 1032], [599, 900]] as const) {
    assert.equal(yuraSize(w, h), yuraFloatSize('mobile', w, h), `${w}x${h}`);
  }
});

test('처음 자리 — 폰은 오른쪽 아래, 탭 바 위 6', () => {
  const box = yuraBox(phone);
  const at = yuraPoint(box, null);
  assert.equal(box.size, 72);
  // 젤리 가장자리가 화면 끝에서 12 — 상자는 여백 15%(11)만큼 나가도 된다.
  assert.equal(at.x, 393 - 1 - 72);
  assert.equal(at.y + 72, 852 - tabBarHeight(34) - 6);
});

test('처음 자리 — 넓은 화면은 레일 · 사이드바 옆 칸의 오른쪽 아래, 안전 영역 위 16', () => {
  const box = yuraBox(tablet);
  assert.equal(box.size, 88);
  assert.equal(box.minX, 248 + 11);
  assert.deepEqual(yuraPoint(box, null), { x: 1376 - 11 - 88, y: 1032 - 20 - 16 - 88 });
  // 가로로 눕힌 폰(높이 600 미만) — 72, 여백은 넓은 화면 값.
  const flat = yuraBox({ width: 852, height: 393, insets: { top: 0, bottom: 21, left: 59, right: 59 }, navWidth: 72, tabBar: 0 });
  assert.equal(flat.size, 72);
  assert.deepEqual(yuraPoint(flat, null), { x: 852 - 59 - 13 - 72, y: 393 - 21 - 16 - 72 });
  assert.equal(flat.minX, 59 + 72 + 13);
});

test('자리 계산이 웹 모델과 같다 — 집 ↔ 점, 칸 밖은 칸 안으로', () => {
  for (const box of [yuraBox(phone), yuraBox(tablet)]) {
    const area = webArea(box);
    const homes: (YuraHome | null)[] = [null, YURA_HOME_LEFT, { side: 'left', inset: 40, anchor: 'top', lift: 12 }, { side: 'right', inset: 9999, anchor: 'bottom', lift: 9999 }];
    for (const home of homes) assert.deepEqual(yuraPoint(box, home), yuraPointFromHome(area, home));
    for (const p of [{ x: -50, y: -50 }, { x: 120, y: 300 }, { x: 5000, y: 5000 }, { x: box.maxX - 3, y: box.minY + 3 }]) {
      assert.deepEqual(yuraHomeAt(box, p), yuraHomeFromPoint(area, p));
    }
    assert.deepEqual(YURA_HOME_LEFT, WEB_LEFT);
    assert.equal(sameYuraSpot(box, null, { side: 'right', inset: 0, anchor: 'bottom', lift: 0 }), true);
    assert.equal(sameYuraSpot(box, null, YURA_HOME_LEFT), isSameYuraSpot(area, null, WEB_LEFT));
  }
});

test('창에 알려 줄 자리 — 처음 자리인가 · 왼쪽 아래인가', () => {
  const box = yuraBox(phone);
  assert.deepEqual(yuraSpotFlags(box, null), { moved: false, left: false });
  assert.deepEqual(yuraSpotFlags(box, YURA_HOME_LEFT), { moved: true, left: true });
  assert.deepEqual(yuraSpotFlags(box, yuraHomeAt(box, { x: 100, y: 200 })), { moved: true, left: false });
});

test('보이는 때 — 네이티브 화면 · 동반 화면이 알려 준 뒤 · 덮는 것이 없을 때만', () => {
  const ok = { signal: { visible: true, hidden: false, alert: false }, onNative: true, companion: true, covered: false, keyboard: false, detail: false };
  assert.equal(yuraShown(ok), true);
  assert.equal(yuraShown({ ...ok, signal: NO_YURA }), false);
  assert.equal(yuraShown({ ...ok, signal: { ...ok.signal, hidden: true } }), false);
  // 웹 화면에서는 웹의 유라가 나온다 — 둘이 겹치지 않게.
  assert.equal(yuraShown({ ...ok, onNative: false }), false);
  assert.equal(yuraShown({ ...ok, companion: false }), false);
  assert.equal(yuraShown({ ...ok, covered: true }), false);
  assert.equal(yuraShown({ ...ok, keyboard: true }), false);
  // 상세 · 대화가 탭 바를 덮은 동안(답장 칸).
  assert.equal(yuraShown({ ...ok, detail: true }), false);
});

test('되돌리기 알림 — 앞에 나온 유라 창에서 오늘 숨겼을 때만', () => {
  const on = { visible: true, hidden: false, alert: false };
  const hid = { ...on, hidden: true };
  assert.equal(yuraHidUndo(on, hid, true), true);
  assert.equal(yuraHidUndo(on, hid, false), false);
  assert.equal(yuraHidUndo(hid, hid, true), false);
  assert.equal(yuraHidUndo(NO_YURA, hid, true), false);
  assert.equal(yuraHidUndo(on, NO_YURA, true), false);
});

test('웹과 같은 시간 — 꾹 누르기 0.25초 · 되돌리기 5초', () => {
  assert.equal(YURA_HOLD_MS, YURA_MOTION.longPressMs);
  assert.equal(YURA_UNDO_MS, YURA_MOTION.undoToastMs);
});

test('동반 화면에 보내는 스크립트 — 계약의 이벤트 이름 그대로', () => {
  const events: { type: string; detail: unknown }[] = [];
  const run = (script: string) =>
    new Function('window', 'CustomEvent', script)(
      { dispatchEvent: (event: { type: string; detail: unknown }) => events.push(event) },
      class {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    );
  run(yuraOpenScript({ moved: true, left: false }));
  run(yuraShowScript());
  assert.deepEqual(events.map((e) => [e.type, e.detail]), [
    [STAFF_APP_YURA_OPEN_EVENT, { moved: true, left: false }],
    [STAFF_APP_YURA_SHOW_EVENT, undefined],
  ]);
  assert.match(yuraShowScript(), /true;$/);
});

test('그림 — 웹 그림에서 뽑은 그대로(다르면 npm run gen:yura), 앱이 그릴 수 있는 요소만', () => {
  assert.deepEqual({ ...yuraArt }, buildYuraArt(YURA_ART));
  for (const xml of Object.values(yuraArt)) {
    assert.match(xml, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 120 120">/);
    const tags = new Set([...xml.matchAll(/<([a-zA-Z]+)[\s>/]/g)].map((m) => m[1]));
    for (const tag of tags) assert.ok(['svg', 'g', 'defs', 'linearGradient', 'radialGradient', 'stop', 'path', 'ellipse', 'circle', 'rect', 'clipPath'].includes(tag!), tag);
    assert.doesNotMatch(xml, /class=/);
  }
  assert.notEqual(yuraArt.idle, yuraArt.alert);
});

test('아래에 붙은 단추 줄이 있으면 그 높이만큼 위로 비킨다 · 목록 끝 빈자리는 유라가 떠 있을 때만', async () => {
  const { yuraSpare } = await import('../yura.ts');
  const base = { width: 390, height: 844, insets: { top: 47, bottom: 34, left: 0, right: 0 }, navWidth: 0, tabBar: 92 };
  const free = yuraBox(base);
  assert.equal(yuraBox({ ...base, taken: 78 }).maxY, free.maxY - 78);
  assert.equal(yuraBox({ ...base, taken: 0 }).maxY, free.maxY);
  assert.equal(yuraBox({ ...base, taken: -5 }).maxY, free.maxY);
  // 너무 높은 줄이어도 칸이 뒤집히지 않는다.
  const tall = yuraBox({ ...base, taken: 5000 });
  assert.equal(tall.maxY, tall.minY);
  assert.equal(yuraSpare({ visible: true, hidden: false, alert: false }, 390, 844), 72);
  assert.equal(yuraSpare({ visible: true, hidden: false, alert: true }, 1024, 768), 88);
  assert.equal(yuraSpare({ visible: true, hidden: true, alert: false }, 390, 844), 0);
  assert.equal(yuraSpare(NO_YURA, 390, 844), 0);
});

// ── 눌렀는데 동반 화면이 없을 때(§7-29 「끊긴 동안」) ─────────────────────────────────────────────

const SPOT = { moved: false, left: false };
const READY: YuraLink = { ready: true, ask: null };

test('붙어 있으면 누르자마자 연다 — 기다리는 요청을 남기지 않는다', () => {
  assert.deepEqual(yuraLinkStep(READY, { type: 'tap', spot: SPOT }), { link: READY, act: { type: 'open', spot: SPOT } });
});

test('끊겨 있으면 요청 하나만 기억하고 바로 다시 붙인다 — 또 눌러도 하나다', () => {
  const first = yuraLinkStep(YURA_LINK_START, { type: 'tap', spot: SPOT });
  assert.deepEqual(first, { link: { ready: false, ask: SPOT }, act: { type: 'reattach' } });
  const again = yuraLinkStep(first.link, { type: 'tap', spot: { moved: true, left: true } });
  assert.deepEqual(again, { link: first.link, act: null });
});

test('붙어서 준비되면(유라 신호) 기억한 요청을 연다 — 한 번만', () => {
  const asking: YuraLink = { ready: false, ask: SPOT };
  const up = yuraLinkStep(asking, { type: 'signal', openable: true });
  assert.deepEqual(up, { link: READY, act: { type: 'open', spot: SPOT } });
  assert.deepEqual(yuraLinkStep(up.link, { type: 'signal', openable: true }), { link: READY, act: null });
});

test('붙었는데 유라가 안 보이게 됐으면(권한 · AI 꺼짐 · 오늘 숨김) 요청을 버린다', () => {
  assert.deepEqual(yuraLinkStep({ ready: false, ask: SPOT }, { type: 'signal', openable: false }), { link: READY, act: null });
});

test('새로 읽히는 사이(내려감)에 누른 것도 같은 길 — 요청은 남고, 다시 준비되면 연다', () => {
  const down = yuraLinkStep(READY, { type: 'down' });
  assert.deepEqual(down, { link: YURA_LINK_START, act: null });
  const tap = yuraLinkStep(down.link, { type: 'tap', spot: SPOT });
  assert.equal(tap.act?.type, 'reattach');
  // 기다리는 중에 또 내려가도 요청은 그대로다.
  assert.deepEqual(yuraLinkStep(tap.link, { type: 'down' }).link, tap.link);
  assert.deepEqual(yuraLinkStep(tap.link, { type: 'signal', openable: true }).act, { type: 'open', spot: SPOT });
});

test('8초 안에 못 붙으면 요청을 버리고 알린다 — 그 뒤에 붙어도 갑자기 열리지 않는다', () => {
  assert.equal(YURA_ASK_MS, 8000);
  const late = yuraLinkStep({ ready: false, ask: SPOT }, { type: 'timeout' });
  assert.deepEqual(late, { link: YURA_LINK_START, act: { type: 'notice' } });
  assert.deepEqual(yuraLinkStep(late.link, { type: 'signal', openable: true }).act, null);
  // 기다리는 요청이 없으면 알릴 것도 없다.
  assert.deepEqual(yuraLinkStep(READY, { type: 'timeout' }), { link: READY, act: null });
});

test('기다리는 중 화면이 바뀌면 요청을 버린다 — 알리지 않고, 나중에 열리지도 않는다', () => {
  const dropped = yuraLinkStep({ ready: false, ask: SPOT }, { type: 'drop' });
  assert.deepEqual(dropped, { link: YURA_LINK_START, act: null });
  assert.deepEqual(yuraLinkStep(dropped.link, { type: 'signal', openable: true }).act, null);
});

test('요청을 버리는 때 — 화면 이동 · 시트 · 자판 · 로그아웃/회사 바꾸기 · 다른 회사 · 백그라운드 가운데 하나만 달라져도', () => {
  const base = { screen: 'home', covered: false, keyboard: false, locked: false, epoch: 1, front: true };
  const key = yuraSceneKey(base);
  assert.equal(yuraSceneKey({ ...base }), key);
  for (const change of [{ screen: 'attendance' }, { covered: true }, { keyboard: true }, { locked: true }, { epoch: 2 }, { front: false }]) {
    assert.notEqual(yuraSceneKey({ ...base, ...change }), key, JSON.stringify(change));
  }
});

test('사람 · 회사가 바뀌거나 동반 화면을 내리면 유라 신호를 지운다 — 그 밖에는 그대로(끊겨 다시 붙는 동안에도 남는다)', () => {
  const on = { visible: true, hidden: false, alert: true };
  assert.equal(yuraKept(on, { sameSession: true, companion: true }), on);
  assert.equal(yuraKept(on, { sameSession: false, companion: true }), NO_YURA);
  assert.equal(yuraKept(on, { sameSession: true, companion: false }), NO_YURA);
  assert.equal(yuraKept(NO_YURA, { sameSession: true, companion: true }), NO_YURA);
});

test('유라는 보여도 된다는 신호가 있을 때만 그린다 — 오늘 숨겼어도 그려 두고(옅게) 신호가 없으면 아예 없다', () => {
  assert.equal(yuraDrawn(NO_YURA), false);
  assert.equal(yuraDrawn({ visible: true, hidden: false, alert: false }), true);
  assert.equal(yuraDrawn({ visible: true, hidden: true, alert: false }), true);
});

test('연달아 온 열기는 한 번으로 — VoiceOver 는 두 번 탭이 손짓과 접근성 동작으로 함께 온다', () => {
  assert.equal(yuraOpensAgain(null, 1000), true);
  assert.equal(yuraOpensAgain(1000, 1000 + YURA_OPEN_GAP_MS - 1), false);
  assert.equal(yuraOpensAgain(1000, 1000 + YURA_OPEN_GAP_MS), true);
});

test('셸은 이 판정들로만 유라를 다룬다 — 조건을 셸에 다시 적지 않는다', () => {
  const shell = readFileSync(new URL('../../shell/Shell.tsx', import.meta.url), 'utf8');
  assert.match(shell, /\{yuraDrawn\(yura\) \? \(\s*<YuraFloat/);
  assert.equal(shell.match(/yuraKept\(/g)?.length, 2);
  assert.match(shell, /yuraLinkStep\(/);
  assert.match(shell, /yuraSceneKey\(/);
  assert.doesNotMatch(shell, /companion\.current\?\.openYura\(yuraSpotFlags/);
  const float = readFileSync(new URL('../../yura/YuraFloat.tsx', import.meta.url), 'utf8');
  assert.match(float, /yuraOpensAgain\(/);
});
