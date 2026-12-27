import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { guestCopyFor } from '../../i18n/copy.ts';
import { composerRoom, composerSizes, composerTools, handoffInSub, hostFootParts, LIST_PANE_WIDTH, modeMark, sideGap } from '../layout.ts';
import { keyboardEvents, keyboardHeight } from '../../core/keyboard.ts';

const copy = guestCopyFor('ko');

test('좌우 여백: 폰 20 · 600 이상 28(웹 셸 px-5 · fold:px-7), 태블릿 두 칸은 목록 20 · 대화 24', () => {
  assert.equal(sideGap({ width: 390, pane: null }), 20);
  assert.equal(sideGap({ width: 599.5, pane: null }), 20);
  assert.equal(sideGap({ width: 600, pane: null }), 28);
  assert.equal(sideGap({ width: 1210, pane: 'list' }), 20);
  assert.equal(sideGap({ width: 1210, pane: 'thread' }), 24);
  assert.equal(LIST_PANE_WIDTH, 400);
});

test('도구 줄: 사진 → 정해 둔 문구 → 건물 정보 → 내부 메모, 문구와 건물 정보는 갈라지지 않는 한 묶음', () => {
  assert.deepEqual(composerTools({ note: false, photoBlock: null }), [['photo'], ['saved', 'building'], ['note']]);
  // 잠깐 못 붙이는 것(취소 예약)은 단추를 흐리게 두고, 사진을 못 받는 채널은 단추가 없다.
  assert.deepEqual(composerTools({ note: false, photoBlock: 'cancelled' }), [['photo'], ['saved', 'building'], ['note']]);
  assert.deepEqual(composerTools({ note: false, photoBlock: 'channel' }), [['saved', 'building'], ['note']]);
  assert.deepEqual(composerTools({ note: true, photoBlock: 'note' }), [['note']]);
});

test('입력칸: 두 줄에서 시작해 여섯 줄까지, 글자 배율은 1.35 에서 멈춘다', () => {
  const plain = composerSizes({ fontScale: 1, height: 874, bottomInset: 0, hairline: 0 });
  assert.equal(plain.inputMinHeight, 68);
  assert.equal(plain.inputMaxHeight, 156);
  // 위 10 + 도구 44 + 6 + 입력 68 + 6 + 번역 줄 44 + 아래 8
  assert.equal(plain.baseHeight, 186);
  assert.equal(composerSizes({ fontScale: 1, height: 874, bottomInset: 34, hairline: 1 }).baseHeight, 221);
  assert.deepEqual(
    composerSizes({ fontScale: 3, height: 874, bottomInset: 0, hairline: 0 }),
    composerSizes({ fontScale: 1.35, height: 874, bottomInset: 0, hairline: 0 }),
  );
});

test('낮은 화면: 작은 폰은 네 줄까지, 가로 폰은 한 줄에서 세 줄까지', () => {
  assert.equal(composerSizes({ fontScale: 1, height: 667, bottomInset: 0, hairline: 0 }).inputMaxHeight, 112);
  const short = composerSizes({ fontScale: 1, height: 390, bottomInset: 0, hairline: 0 });
  assert.equal(short.inputMinHeight, 46);
  assert.equal(short.inputMaxHeight, 90);
});

// 가로 폰에서 자판이 떠 있을 때의 실제 자리 — `area` 는 대화 머리 아래부터 화면 맨 아래까지.
const IPHONE = { height: 390, area: 390 - 57, bottomInset: 21, keyboard: 210 };
const ANDROID = { height: 411, area: 411 - 24 - 57, bottomInset: 24, keyboard: 261 };
/** 낮은 화면에서 자판이 뜬 동안의 위아래 여백과 윗선. */
const TIGHT = 4 + 4 + 1;

test('보통 화면은 입력 바를 묶지 않고, 모드 표시는 평소처럼 도구 줄에 있다', () => {
  const room = composerRoom({ height: 874, area: 757, bottomInset: 34, keyboard: 336, view: 'write', fixed: 118, inputMinHeight: 68, inputMaxHeight: 156 });
  assert.deepEqual(room, { topMax: null, inputMax: 156, padTop: 10, padBottom: 8, compact: false, scroll: ['status', 'tools', 'mode'], fixed: ['input', 'lang'] });
});

test('가로 폰에서 글을 쓰는 동안 모드 표시는 입력칸 곁 고정 영역에 있다', () => {
  for (const screen of [IPHONE, ANDROID]) {
    const sizes = composerSizes({ fontScale: 1, height: screen.height, bottomInset: 0, hairline: 0 });
    const typing = composerRoom({ ...screen, view: 'write', fixed: sizes.inputMinHeight, ...sizes });
    assert.deepEqual(typing.fixed, ['mode', 'input']);
    assert.ok(!typing.scroll.includes('mode'), '스크롤로 밀리는 자리에 두지 않는다');
    const idle = composerRoom({ ...screen, keyboard: 0, view: 'write', fixed: 96, ...sizes });
    assert.deepEqual(idle.fixed, ['input', 'lang']);
    assert.ok(idle.scroll.includes('mode'));
  }
});

test('모드 표시: 답장과 내부 메모를 글자로 구분하고, 화면 읽기에도 같은 말과 누르면 바뀔 것을 전한다', () => {
  for (const locale of ['ko', 'ja', 'en'] as const) {
    const c = guestCopyFor(locale);
    assert.deepEqual(modeMark('reply', c), { text: c.replyLabel, hint: c.writeNote });
    assert.deepEqual(modeMark('note', c), { text: c.noteLabel, hint: c.replyPlaceholder });
    assert.notEqual(modeMark('reply', c).text, modeMark('note', c).text);
  }
});

test('가로 폰: 자판이 떠 있으면 입력 바는 대화 머리 아래에 다 들어간다(iPhone · Android)', () => {
  for (const screen of [IPHONE, ANDROID]) {
    const sizes = composerSizes({ fontScale: 1, height: screen.height, bottomInset: 0, hairline: 0 });
    const { inputMax } = composerRoom({ ...screen, view: 'write', fixed: 0, ...sizes });
    for (const input of [sizes.inputMinHeight, inputMax]) {
      const { topMax } = composerRoom({ ...screen, view: 'write', fixed: input, ...sizes });
      assert.ok(topMax !== null);
      const top = topMax > 0 ? topMax + 6 : 0;
      assert.ok(TIGHT + top + input <= screen.area - screen.keyboard, `${screen.height}: ${top} + ${input}`);
    }
  }
});

test('가로 폰: 도구 한 줄이 다 안 들어가면 반쯤 잘린 줄 대신 숨기고, 들어가면 보인다', () => {
  const android = composerSizes({ fontScale: 1, height: 411, bottomInset: 0, hairline: 0 });
  assert.equal(composerRoom({ ...ANDROID, view: 'write', fixed: 46, ...android }).topMax, 0);
  const top = composerRoom({ ...IPHONE, view: 'write', fixed: 46, ...android }).topMax;
  assert.ok(top !== null && top >= 44, String(top));
  // 자리가 아예 없어도 입력칸은 줄지 않는다.
  assert.equal(composerRoom({ ...ANDROID, area: 270, view: 'write', fixed: 46, ...android }).inputMax, 46);
});

test('가로 폰: 자판이 없으면 아래 안전 영역만 빼고 나눈다', () => {
  const sizes = composerSizes({ fontScale: 1, height: 390, bottomInset: 0, hairline: 0 });
  const room = composerRoom({ ...IPHONE, keyboard: 0, view: 'write', fixed: 96, ...sizes });
  assert.equal(room.topMax, 333 - 21 - 10 - 8 - 1 - 96 - 6);
  assert.equal(room.inputMax, 90);
});

test('번역 미리 보기: 가로 폰에서 자판이 뜨면 위쪽 줄 없이 번역문 칸만 두고, 묶어서 가리지 않는다', () => {
  for (const screen of [IPHONE, ANDROID]) {
    const sizes = composerSizes({ fontScale: 1, height: screen.height, bottomInset: 0, hairline: 0 });
    const room = composerRoom({ ...screen, view: 'preview', fixed: 0, ...sizes });
    assert.deepEqual([room.scroll, room.fixed, room.topMax, room.compact], [['preview'], [], null, true]);
    assert.ok(room.inputMax >= sizes.inputMinHeight && TIGHT + room.inputMax <= screen.area - screen.keyboard);
    const idle = composerRoom({ ...screen, keyboard: 0, view: 'preview', fixed: 0, ...sizes });
    assert.deepEqual(idle.scroll, ['status', 'preview']);
    assert.ok(idle.topMax !== null && idle.topMax > 0);
  }
});

test('자판 높이: 이미 떠 있으면 그 값으로 시작하고, Android 는 윗선부터 화면 아래까지 잰다', () => {
  assert.equal(keyboardHeight(undefined, 390), 0);
  assert.equal(keyboardHeight({ height: 210, screenY: 180 }, 390), 210);
  assert.equal(keyboardHeight({ height: 237, screenY: 150 }, 411), 261);
  // 하드웨어 자판(높이 0)은 가리는 것이 없다.
  assert.equal(keyboardHeight({ height: 0, screenY: 0 }, 834), 0);
  // iPad 의 떠 있는 작은 자판은 창보다 좁다 — 아래를 비우지 않는다.
  assert.equal(keyboardHeight({ height: 270, screenY: 400, width: 320 }, 834, 1210), 0);
  assert.equal(keyboardHeight({ height: 428, screenY: 406, width: 1210 }, 834, 1210), 428);
});

test('가로 폰: 사진이 올라가는 중이면 보내기가 막힌 까닭을 고정 영역에 적고, 평소에는 안내 줄이 맡는다', () => {
  const sizes = composerSizes({ fontScale: 1, height: 390, bottomInset: 0, hairline: 0 });
  const base = { ...IPHONE, fixed: 46, ...sizes, waiting: true };
  assert.deepEqual(composerRoom({ ...base, view: 'write' }).fixed, ['mode', 'wait', 'input']);
  assert.deepEqual(composerRoom({ ...base, view: 'preview' }).scroll, ['wait', 'preview']);
  assert.deepEqual(composerRoom({ ...base, keyboard: 0, view: 'write' }).fixed, ['input', 'lang']);
  assert.deepEqual(composerRoom({ ...base, waiting: false, view: 'write' }).fixed, ['mode', 'input']);
});

test('자판 신호: 두 플랫폼 모두 다 뜬 뒤 · 다 내려간 뒤를 듣고, iOS 는 움직이기 전 신호도 듣는다', () => {
  assert.deepEqual(keyboardEvents('ios'), { show: ['keyboardWillShow', 'keyboardDidShow'], hide: ['keyboardWillHide', 'keyboardDidHide'] });
  assert.deepEqual(keyboardEvents('android'), { show: ['keyboardDidShow'], hide: ['keyboardDidHide'] });
});

test('입력칸: 답장과 메모가 저마다 칸을 갖고, 늦게 온 글은 그 칸의 초안으로만 간다', () => {
  // 화면은 여기서 그릴 수 없어 배선만 지킨다 — 「지금 모드」로 적으면 조합 중에 바꾼 글이 다른 초안에 들어간다.
  const source = readFileSync(new URL('../ui/Composer.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setDraft\([^)]*modeRef/);
  assert.match(source, /DRAFT_MODES\.map\(\(kind\)/);
  assert.match(source, /onChangeText=\{\(next\) => change\(next, kind\)\}/);
  // 감싼 View 가 평탄화되면 숨김이 바뀔 때 입력칸이 옮겨 붙어 포커스를 잃고, iOS 에서 두 칸의 신호가 엇갈린다.
  assert.match(source, /key=\{kind\}\s+collapsable=\{false\}/);
  // 답장이 막힌 대화는 답장 칸이 곧 사라진다 — 거기로 포커스를 넘기지 않는다.
  assert.match(source, /typing && !\(next === 'reply' && replyBlock !== null\)/);
});

test('대화 머리: 폭이 모자라면 「넘긴 일」 표시는 둘째 줄로 가서 이름 자리를 남긴다', () => {
  assert.equal(handoffInSub({ width: 390, fontScale: 1 }), true);
  assert.equal(handoffInSub({ width: 440, fontScale: 1.35 }), true);
  assert.equal(handoffInSub({ width: 540, fontScale: 1 }), false);
  assert.equal(handoffInSub({ width: 540, fontScale: 1.35 }), true);
  assert.equal(handoffInSub({ width: 760, fontScale: 3 }), false, '글자는 1.35배에서 멈춘다');
});

test('보낸 말 아래 줄: 상태가 먼저, 보낸 사람은 그 뒤(웹 SourceFoot 순서)', () => {
  assert.deepEqual(hostFootParts('10:21 · 보냄', { kind: 'staff', name: 'Mina' }, copy), ['10:21 · 보냄', 'Mina']);
  assert.deepEqual(hostFootParts('S', { kind: 'auto' }, copy), ['S', copy.autoMessageLabel]);
  assert.deepEqual(hostFootParts('S', { kind: 'ai_auto', chips: [] }, copy), ['S', copy['aiState.srcAiAuto']]);
  assert.deepEqual(hostFootParts('S', { kind: 'ai_draft', name: 'Mina', chips: [] }, copy), ['S', 'Mina', copy['aiState.srcAiDraft']]);
  assert.deepEqual(hostFootParts('S', { kind: 'ai_draft', name: null, chips: [] }, copy), ['S', copy['aiState.srcAiDraft']]);
  assert.deepEqual(hostFootParts('S', { kind: 'none' }, copy), ['S']);
});
