import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { LOCALES } from '../../i18n/copy.ts';
import { webCopy } from '../../i18n/webCopy.generated.ts';
import { chooseGreeting, emailProblem, greetingChunks, loginBack, loginLinks, tokyoHour } from '../loginForm.ts';

test('이메일 단계 — 형식만 보고, 비어 있으면 웹처럼 다음 화면에서 적게 한다', () => {
  assert.equal(emailProblem('', false), null);
  assert.equal(emailProblem('   ', false), null);
  assert.equal(emailProblem('', true), 'missing');
  for (const good of ['a@b.co', ' staff@demo-stay.test ', 'first.last+tag@mail.example.com', 'me@localhost']) {
    assert.equal(emailProblem(good, true), null, good);
  }
  for (const bad of ['staff', 'staff@', '@example.com', 'a b@example.com', 'a@exa mple.com', 'a@@b.com', 'a@b..com', '가@example.com']) {
    assert.equal(emailProblem(bad, false), 'format', bad);
  }
});

const web = (path: string) => new URL(`../../../../../src/${path}`, import.meta.url);

test('인사말 묶음은 웹과 같은 시간대 · 같은 문구', async () => {
  const { greetingPools } = await import(web('lib/greetings.ts').href);
  for (const locale of LOCALES) {
    for (let hour = 0; hour < 24; hour += 1) {
      const expected: string[] = greetingPools('login', locale, { hour, weekday: 3, day: 10, month: 6, lastDay: 30 }, { named: false }).base;
      const seen = expected.map((_, i) => chooseGreeting(webCopy[locale].greetings, hour, null, (i + 0.5) / expected.length));
      assert.deepEqual(seen, expected, `${locale} ${hour}`);
    }
  }
});

test('인사말 — 직전 문구는 빼고, 난수 끝값에도 빈 글이 없다', () => {
  const pools = webCopy.ko.greetings;
  const first = chooseGreeting(pools, 9, null, 0);
  assert.notEqual(chooseGreeting(pools, 9, first, 0), first);
  for (const roll of [0, 0.999999, 1]) assert.ok(chooseGreeting(pools, 9, first, roll));
});

test('도쿄 시각 — 기기 시간대와 상관없다', () => {
  assert.equal(tokyoHour(Date.UTC(2026, 11, 24, 15, 0)), 0);
  assert.equal(tokyoHour(Date.UTC(2026, 11, 24, 20, 59)), 5);
  assert.equal(tokyoHour(Date.UTC(2026, 11, 24, 2, 0)), 11);
});

test('인사말 덩어리 — 띄어쓰기와 일본어 문장 부호 뒤에서만 줄이 바뀌고, 이으면 원문이다', () => {
  assert.deepEqual(greetingChunks('좋은 아침이에요'), ['좋은 ', '아침이에요']);
  assert.deepEqual(greetingChunks('金曜日ですね、今日も。'), ['金曜日ですね、', '今日も。']);
  for (const locale of LOCALES) {
    for (const text of Object.values(webCopy[locale].greetings).flat()) assert.equal(greetingChunks(text).join(''), text);
  }
});

test('링크 — 웹 로그인 화면이 가리키는 곳과 같고 언어가 붙는다', () => {
  const links = loginLinks('https://foldy.example', 'ja');
  const pages = readFileSync(web('components/legal/legal-page-shell.tsx'), 'utf8');
  for (const page of ['terms', 'privacy', 'support'] as const) {
    const path = new RegExp(`\\b${page}: "(/[^"]+)"`).exec(pages)?.[1];
    assert.equal(links[page], `https://foldy.example${path}?lang=ja`);
  }
  assert.equal(links.reset, 'https://foldy.example/auth/login?view=email&mode=reset&lang=ja');
  assert.equal(links.signup, 'https://foldy.example/auth/login?view=email&mode=signup&lang=ja');
});

test('Android 뒤로 — 시트 → 막힘 안내 → 비밀번호 화면 → 앱 나가기, 확인 중에는 아무것도 하지 않는다', () => {
  const base = { locked: false, sheet: false, notice: false, step: 'entry' as const };
  assert.equal(loginBack(base), 'exit');
  assert.equal(loginBack({ ...base, step: 'password' }), 'entry');
  assert.equal(loginBack({ ...base, step: 'password', notice: true }), 'form');
  assert.equal(loginBack({ ...base, step: 'password', sheet: true, notice: true }), 'close-sheet');
  assert.equal(loginBack({ ...base, step: 'password', locked: true }), 'ignore');
});
