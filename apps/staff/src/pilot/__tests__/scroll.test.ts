import assert from 'node:assert/strict';
import test from 'node:test';

import { fill, dictionary, LOCALES } from '../i18n/dictionary.ts';
import { isAtLatest, jumpTimingAfterSend, latestOffset, offsetInset } from '../scroll/atEnd.ts';
import { composerMetrics } from '../theme.ts';

test('isAtLatest: 키보드가 닫혀 있으면 스크롤 0 근처가 맨 끝', () => {
  assert.equal(isAtLatest(0, 0), true);
  assert.equal(isAtLatest(20, 0), true);
  assert.equal(isAtLatest(21, 0), false);
});

test('isAtLatest: 키보드가 열려 있으면(inset 300) 맨 끝은 -300 이다 — 300pt 올려 읽은 스크롤 0 은 끝이 아니다', () => {
  assert.equal(isAtLatest(-300, 300), true);
  assert.equal(isAtLatest(-281, 300), true);
  assert.equal(isAtLatest(-279, 300), false);
  assert.equal(isAtLatest(0, 300), false);
  assert.equal(isAtLatest(15, 300), false);
});

test('isAtLatest: 끝을 지나 당긴 상태(튕김)도 맨 끝', () => {
  assert.equal(isAtLatest(-340, 300), true);
  assert.equal(isAtLatest(-12, 0), true);
});

test('latestOffset: 맨 끝의 스크롤 위치는 -inset', () => {
  assert.equal(latestOffset(0), 0);
  assert.equal(latestOffset(300), -300);
});

test('jumpTimingAfterSend: 입력 바가 줄어들 예정이면 inset 이 바뀐 뒤에, 아니면 바로', () => {
  assert.equal(jumpTimingAfterSend(0), 'now');
  assert.equal(jumpTimingAfterSend(0.3), 'now');
  assert.equal(jumpTimingAfterSend(66), 'afterInsetChange');
});

test('composerMetrics: 윗선(hairline) 두께가 한 줄 높이에 들어간다', () => {
  assert.equal(composerMetrics(1, 0, 0).baseHeight, 100);
  assert.equal(composerMetrics(1, 34, 1 / 3).baseHeight, 134 + 1 / 3);
});

test('threadA11y: 세 언어 모두 자리표시 세 개, ja 는 일본어 구두점', () => {
  for (const locale of LOCALES) {
    const template = dictionary[locale].threadA11y;
    for (const key of ['{name}', '{place}', '{preview}']) assert.ok(template.includes(key), `${locale} ${key}`);
  }
  assert.equal(fill(dictionary.ja.threadA11y, { name: 'A', place: 'B', preview: 'C' }), 'A、B。C');
  assert.equal(fill(dictionary.en.threadA11y, { name: 'A', place: 'B', preview: 'C' }), 'A, B. C');
});

// Android 에는 contentInset 이 없어 라이브러리가 안쪽 여백으로 흉내 낸다 — 자판이 열려도 맨 끝의 스크롤 위치는 0 이다.
test('Android: 자판이 열린 채 맨 끝(스크롤 0)에 있으면 맨 끝이다', () => {
  const inset = offsetInset(312.5, 'android');
  assert.equal(inset, 0);
  assert.equal(isAtLatest(0, inset), true);
  assert.equal(isAtLatest(312, inset), false);
  assert.equal(latestOffset(inset), 0);
});
test('iOS: 자판 높이만큼 음수 위치가 맨 끝이다', () => {
  const inset = offsetInset(300, 'ios');
  assert.equal(inset, 300);
  assert.equal(isAtLatest(-300, inset), true);
  assert.equal(latestOffset(inset), -300);
});
