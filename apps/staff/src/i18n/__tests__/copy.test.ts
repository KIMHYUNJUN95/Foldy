import assert from 'node:assert/strict';
import test from 'node:test';

import { buildWebCopy } from '../../../scripts/web-copy.mjs';
import { LOCALES, appOnlyCopy, copyFor, fill, groupLabel, homeCopyFor, navLabel, navTabLabel, resolveLocale } from '../copy.ts';
import { webCopy } from '../webCopy.generated.ts';

test('웹에서 뽑은 문구가 지금 웹 사전 · 메뉴 설정과 같다 (다르면 npm run gen:copy)', async () => {
  const fresh = await buildWebCopy();
  assert.deepEqual(JSON.parse(JSON.stringify(webCopy)), fresh);
});

test('세 언어의 키가 같고 빈 글이 없다', () => {
  const keys = Object.keys(copyFor('ko')).sort();
  for (const locale of LOCALES) {
    const copy = copyFor(locale);
    assert.deepEqual(Object.keys(copy).sort(), keys, locale);
    for (const [key, value] of Object.entries(copy)) assert.ok(value.trim().length > 0, `${locale}.${key}`);
    assert.deepEqual(Object.keys(webCopy[locale].nav).sort(), Object.keys(webCopy.ko.nav).sort(), locale);
    assert.deepEqual(Object.keys(homeCopyFor(locale)).sort(), Object.keys(homeCopyFor('ko')).sort(), locale);
    assert.deepEqual(Object.keys(appOnlyCopy[locale]).sort(), Object.keys(appOnlyCopy.ko).sort(), locale);
  }
});

test('한국어 글에는 한자가 없다', () => {
  const han = /[\u3400-\u9fff]/;
  for (const [key, value] of Object.entries(copyFor('ko'))) assert.ok(!han.test(value), `ko.${key}`);
  for (const [id, entry] of Object.entries(webCopy.ko.nav)) {
    assert.ok(!han.test(entry.label) && !han.test(entry.tabLabel), `ko.nav.${id}`);
  }
  for (const [key, value] of Object.entries(homeCopyFor('ko'))) assert.ok(!han.test(value), `ko.home.${key}`);
  for (const [key, value] of Object.entries(webCopy.ko.groups)) assert.ok(!han.test(value), `ko.groups.${key}`);
});

test('메뉴 이름 — 아는 id 는 웹 이름, 모르는 id 는 죽지 않고 「새 메뉴」', () => {
  assert.equal(navLabel('ko', 'home'), '홈');
  assert.equal(navTabLabel('ko', 'messages'), '메시지');
  assert.equal(navLabel('ko', 'made-up-next-year'), '새 메뉴');
  assert.equal(navTabLabel('en', 'toString'), 'New menu');
  assert.equal(navLabel('ja', '__proto__'), '新しいメニュー');
  assert.ok(groupLabel('en', 'rooms').length > 0);
});

test('자리표시 채우기 · 언어 판정', () => {
  assert.equal(fill('{minutes}분 뒤', { minutes: 7 }), '7분 뒤');
  assert.equal(fill('{other} 그대로', { minutes: 7 }), '{other} 그대로');
  assert.match(fill(copyFor('ko').errIpLimited, { minutes: 3 }), /3분/);
  assert.equal(resolveLocale('ko-KR'), 'ko');
  assert.equal(resolveLocale('ja_JP'), 'ja');
  assert.equal(resolveLocale('fr-FR'), 'en');
  assert.equal(resolveLocale(null), 'en');
});
