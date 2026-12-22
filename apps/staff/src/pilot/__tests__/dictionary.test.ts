import assert from 'node:assert/strict';
import test from 'node:test';

import { LOCALES, LOCALE_SHORT, dictionary, fill } from '../i18n/dictionary.ts';
import { resolveLocale } from '../i18n/locale.ts';

test('ko · ja · en 사전의 키가 똑같다', () => {
  const expected = Object.keys(dictionary.ko).sort();
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(dictionary[locale]).sort(), expected, locale);
  }
});

test('모든 문구는 비어 있지 않은 문자열이다(함수 값 없음)', () => {
  for (const locale of LOCALES) {
    for (const [key, value] of Object.entries(dictionary[locale])) {
      assert.equal(typeof value, 'string', `${locale}.${key}`);
      assert.ok(value.trim().length > 0, `${locale}.${key}`);
    }
  }
});

test('자리 표시({name})가 세 언어에서 같다', () => {
  const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(dictionary.ko) as (keyof typeof dictionary.ko)[]) {
    for (const locale of LOCALES) {
      assert.deepEqual(placeholders(dictionary[locale][key]), placeholders(dictionary.ko[key]), `${locale}.${key}`);
    }
  }
});

test('한국어 문구에 한자가 없다', () => {
  for (const [key, value] of Object.entries(dictionary.ko)) {
    assert.ok(!/[\u4e00-\u9fff]/.test(value), `ko.${key}`);
  }
});

test('언어마다 짧은 코드가 있다', () => {
  assert.deepEqual(Object.keys(LOCALE_SHORT).sort(), [...LOCALES].sort());
});

test('fill 은 아는 자리만 바꾼다', () => {
  assert.equal(fill('{who}, {time}. {text}', { who: 'A', time: '10:00', text: 'hi' }), 'A, 10:00. hi');
  assert.equal(fill('{who} {unknown}', { who: 'A' }), 'A {unknown}');
});

test('resolveLocale: 기기 언어 태그 → 지원 언어', () => {
  assert.equal(resolveLocale('ko-KR'), 'ko');
  assert.equal(resolveLocale('ja_JP'), 'ja');
  assert.equal(resolveLocale('JA'), 'ja');
  assert.equal(resolveLocale('en-US'), 'en');
  assert.equal(resolveLocale('fr-FR'), 'en');
  assert.equal(resolveLocale(''), 'en');
  assert.equal(resolveLocale(undefined), 'en');
});
