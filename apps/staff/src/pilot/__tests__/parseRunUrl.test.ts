import assert from 'node:assert/strict';
import test from 'node:test';

import { RUN_DEFAULTS, buildDraft, parseRunUrl } from '../selfDrive/parseRunUrl.ts';
import { composerMetrics, layoutModeOf } from '../theme.ts';

test('측정 주소가 아니면 null(측정 모드가 켜지지 않는다)', () => {
  for (const url of [null, undefined, '', 'foldy-staff-pilot://', 'foldy-staff-pilot://home', 'foldy-staff-pilot://running?n=3', 'https://example.com/run?n=3', 'other://run']) {
    assert.equal(parseRunUrl(url), null, String(url));
  }
});

test('값이 없으면 기본값', () => {
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run'), RUN_DEFAULTS);
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run?'), RUN_DEFAULTS);
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run/'), RUN_DEFAULTS);
});

test('at · lines · n · hold 를 읽는다', () => {
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run?at=old&lines=4&n=10&hold=250'), { at: 'old', lines: 4, n: 10, holdMs: 250, busy: false });
  assert.deepEqual(parseRunUrl('FOLDY-STAFF-PILOT://run?at=end&lines=1&n=3'), { at: 'end', lines: 1, n: 3, holdMs: 900, busy: false });
});

test('범위를 벗어난 값은 잘라 내고, 숫자가 아니면 기본값', () => {
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run?at=middle&lines=99&n=0&hold=1'), { at: 'end', lines: 6, n: 1, holdMs: 100, busy: false });
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run?lines=abc&n=-3&hold=1e3'), RUN_DEFAULTS);
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run?n=999&hold=99999'), { ...RUN_DEFAULTS, n: 50, holdMs: 5000 });
});

test('busy 는 1 일 때만 켜진다', () => {
  assert.equal(parseRunUrl('foldy-staff-pilot://run?busy=1')?.busy, true);
  assert.equal(parseRunUrl('foldy-staff-pilot://run?busy=yes')?.busy, false);
});

test('깨진 인코딩 · 빈 항목은 무시한다', () => {
  assert.deepEqual(parseRunUrl('foldy-staff-pilot://run?at=%E0%A4%A&&n=4#frag'), { ...RUN_DEFAULTS, n: 4 });
});

test('buildDraft: 1줄은 빈 입력칸, 그 이상은 줄 수만큼', () => {
  assert.equal(buildDraft(1), '');
  assert.equal(buildDraft(4).split('\n').length, 4);
});

test('composerMetrics: 포커스와 무관하게 글자 배율 · 안전 영역만으로 정해진다', () => {
  const plain = composerMetrics(1, 0, 0);
  assert.deepEqual(plain, { inputMinHeight: 46, inputMaxHeight: 156, baseHeight: 100 });
  assert.equal(composerMetrics(1, 34, 0).baseHeight, 134);
  // 글자 배율은 1.35 에서 멈춘다.
  assert.deepEqual(composerMetrics(3, 0, 0), composerMetrics(1.35, 0, 0));
  assert.ok(composerMetrics(1.35, 0, 0).inputMinHeight > plain.inputMinHeight);
});

test('layoutModeOf: fold ≥ 600, tablet ≥ 1000 너비 + ≥ 600 높이', () => {
  assert.equal(layoutModeOf(393, 852), 'phone');
  assert.equal(layoutModeOf(600, 800), 'fold');
  assert.equal(layoutModeOf(999, 800), 'fold');
  assert.equal(layoutModeOf(1000, 599), 'fold');
  assert.equal(layoutModeOf(1000, 600), 'tablet');
});
