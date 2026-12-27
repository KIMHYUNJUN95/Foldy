import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { NO_SHEET, dismissed, followOpen, left, sheetFrame, sheetRise, type SheetLife } from '../sheetLife.ts';

const opened = followOpen(NO_SHEET, true);

test('시트: 열면 붙고, 코드로 닫으면 내려가는 동안 내용을 지키다가 다 내려간 뒤 떼어 낸다', () => {
  assert.equal(opened.phase, 'open');
  const closing = followOpen(opened, false);
  assert.equal(closing.phase, 'closing');
  assert.equal(left(closing).phase, 'gone');
});

test('시트: 사용자가 닫으면 닫힘은 한 번만 알린다 — 상태가 바뀐 때만 부른다', () => {
  // iOS 는 다 내려간 뒤, Android 는 내려가기 시작할 때 알린다.
  const ios = dismissed(opened, true);
  assert.equal(ios.phase, 'gone');
  assert.equal(dismissed(ios, true), ios);
  const android = dismissed(opened, false);
  assert.equal(android.phase, 'closing');
  assert.equal(dismissed(android, false), android);
  // 부른 쪽이 뒤이어 닫아도 그대로다.
  assert.equal(followOpen(android, false).phase, 'closing');
  assert.equal(left(followOpen(android, false)).phase, 'gone');
});

test('시트: 코드로 닫는 중에 온 사용자의 닫기는 다시 알리지 않는다', () => {
  const closing = followOpen(opened, false);
  assert.equal(dismissed(closing, true), closing);
});

test('시트: 사용자가 닫았는데 부른 쪽이 아직 열림이라고 해도 저절로 다시 뜨지 않는다', () => {
  const gone = dismissed(opened, true);
  assert.equal(followOpen(gone, true), gone);
  assert.equal(followOpen(followOpen(gone, false), true).phase, 'open');
});

test('시트: 내려가는 중에 다시 열면 열림이고, 앞 닫힘의 늦은 신호가 새 시트를 떼지 않는다', () => {
  const again = followOpen(followOpen(opened, false), true);
  assert.equal(again.phase, 'open');
  assert.equal(left(again), again);
});

test('시트: 열린 적 없으면 아무 일도 없다', () => {
  const none: SheetLife = followOpen(NO_SHEET, false);
  assert.equal(none, NO_SHEET);
  assert.equal(left(none), none);
});

const IPHONE = { os: 'ios', width: 402, height: 874, top: 62, bottom: 34, keyboard: 0, pad: false, left: 0, right: 0, card: 0 };
const PIXEL = { os: 'android', width: 412, height: 915, top: 52, bottom: 24, keyboard: 0, pad: false, left: 0, right: 0, card: 0 };

test('시트 크기: iPhone — 내용 높이만큼, 화면 위 안전 영역은 넘지 않는다. 손잡이 자리는 위 여백', () => {
  const frame = sheetFrame(IPHONE);
  assert.equal(frame.fit, true);
  assert.equal(frame.width, 402);
  assert.equal(frame.maxHeight, 874 - 62 - 34 - 8);
  assert.ok(frame.padTop > 0);
});

test('시트 크기: iPhone 자판 — OS 가 시트를 자판 위로 올리므로 높이 한도만 줄이고 여백은 더하지 않는다', () => {
  const frame = sheetFrame({ ...IPHONE, keyboard: 336 });
  assert.equal(frame.maxHeight, 874 - 62 - 336 - 8);
  assert.equal(frame.padBottom, sheetFrame(IPHONE).padBottom);
});

test('시트 크기: Android 자판 — 시트가 자판을 모르므로 그만큼 아래를 비운다(시스템 줄은 OS 가 이미 더한다)', () => {
  const closed = sheetFrame(PIXEL);
  const typing = sheetFrame({ ...PIXEL, keyboard: 300 });
  assert.equal(typing.padBottom - closed.padBottom, 300 - 24);
  assert.equal(typing.maxHeight, closed.maxHeight);
});

test('시트 크기: Android 손잡이 줄(48)은 내용 높이에 안 들어 있다 — 아래를 그만큼 비워 잘리지 않게', () => {
  assert.ok(sheetFrame(PIXEL).padBottom >= 48);
  // 태블릿에서도 Material 시트는 640 을 넘지 않는다.
  assert.equal(sheetFrame({ ...PIXEL, width: 1280, height: 800 }).width, 640);
});

test('시트 크기: iPad 넓은 창은 OS 카드(크기를 OS 가 정함) — 안을 채운다. 좁은 창은 아래 시트', () => {
  assert.equal(sheetFrame({ ...IPHONE, pad: true, width: 1024, height: 1366 }).fit, false);
  assert.equal(sheetFrame({ ...IPHONE, pad: true, width: 375, height: 1024 }).fit, true);
});

test('시트 크기: 낮은 화면에서도 쓸 자리는 남긴다', () => {
  assert.ok(sheetFrame({ ...IPHONE, height: 402, width: 874, top: 0, bottom: 21, keyboard: 300 }).maxHeight >= 120);
});

test('시트 올리기: iPhone 은 네이티브에 붙은 것을 본 뒤에 올리고, 그 순간 높이가 실제로 바뀐다', () => {
  const before = sheetRise({ os: 'ios', fit: true, attached: false, open: true, raised: false });
  const after = sheetRise({ os: 'ios', fit: true, attached: true, open: true, raised: false });
  assert.equal(before.isOpen, false);
  assert.equal(after.isOpen, true);
  // 라이브러리는 높이가 「바뀔 때」만 시트에 알린다 — 그대로면 화면 전체 높이로 뜬다.
  assert.notEqual(before.extra, after.extra);
  assert.equal(after.extra, 0);
  assert.equal(sheetRise({ os: 'ios', fit: true, attached: true, open: false, raised: false }).isOpen, false);
});

test('시트 올리기: 떠 있는 채 iPad 창을 좁혀 다시 붙으면 내리지 않고 높이만 한 번 더 바꾼다', () => {
  assert.deepEqual(sheetRise({ os: 'ios', fit: true, attached: false, open: true, raised: true }), { isOpen: true, extra: 1 });
  assert.deepEqual(sheetRise({ os: 'ios', fit: true, attached: true, open: true, raised: true }), { isOpen: true, extra: 0 });
  assert.equal(sheetRise({ os: 'ios', fit: true, attached: false, open: false, raised: true }).isOpen, false);
});

test('시트 올리기: Android 와 iPad 카드는 기다리지 않는다', () => {
  assert.deepEqual(sheetRise({ os: 'android', fit: true, attached: false, open: true, raised: false }), { isOpen: true, extra: 0 });
  assert.deepEqual(sheetRise({ os: 'ios', fit: false, attached: false, open: true, raised: false }), { isOpen: true, extra: 0 });
});

test('시트 크기: iPhone 가로 — OS 가 전체 화면으로 띄워 끌어내릴 수 없으니 닫기 단추를 주고, 노치 자리를 비운다', () => {
  const flat = sheetFrame({ ...IPHONE, width: 874, height: 402, top: 0, bottom: 21, left: 62, right: 62 });
  assert.equal(flat.close, true);
  assert.equal(flat.padLeft, 20 + 62);
  assert.equal(flat.padRight, 20 + 62);
  const tall = sheetFrame(IPHONE);
  assert.equal(tall.close, false);
  assert.equal(tall.padLeft, 20);
  // iPad 와 Android 는 낮아도 끌어내릴 수 있다.
  assert.equal(sheetFrame({ ...IPHONE, pad: true, width: 375, height: 402 }).close, false);
  assert.equal(sheetFrame({ ...PIXEL, width: 915, height: 412, left: 40 }).close, false);
  assert.equal(sheetFrame({ ...PIXEL, width: 915, height: 412, left: 40 }).padLeft, 20);
});

const IPAD = { ...IPHONE, pad: true, width: 1210, height: 834, top: 24, bottom: 20 };

test('시트 크기: iPad 카드 — 자판과 겹친 만큼만 아래를 비운다. 자판이 내려가면 0', () => {
  const rest = sheetFrame({ ...IPAD, card: 620 }).padBottom;
  const typing = sheetFrame({ ...IPAD, card: 620, keyboard: 428 }).padBottom - rest;
  // 가운데 카드의 아래 107 은 원래 비어 있다. OS 가 올린 만큼은 남는 쪽.
  assert.equal(typing, 428 - 107);
  // OS 가 위 76 으로 올린 자리에서도 모자라지 않는다.
  assert.ok(typing >= 76 + 620 - 406);
  // 카드가 자판 위에 있으면 비우지 않는다.
  assert.equal(sheetFrame({ ...IPAD, card: 300, keyboard: 200 }).padBottom, rest);
});

test('시트 크기: iPad 카드 높이를 아직 모르면 자판 높이를 다 비운다(모자라지 않게)', () => {
  assert.equal(sheetFrame({ ...IPAD, keyboard: 428 }).padBottom - sheetFrame(IPAD).padBottom, 428);
});

test('OS 창은 한 곳에서만 부른다 — Alert 는 ui/confirm, OS 시트는 ui/NativeSheet', () => {
  const src = join(import.meta.dirname, '../..');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'));
  const using = (pattern: RegExp) => files.filter((name) => pattern.test(readFileSync(join(src, name), 'utf8')));
  assert.deepEqual(using(/\bAlert\.(alert|prompt)\(/), ['ui/confirm.ts']);
  assert.deepEqual(using(/react-native-screens\/experimental/), ['ui/NativeSheet.tsx']);
});
