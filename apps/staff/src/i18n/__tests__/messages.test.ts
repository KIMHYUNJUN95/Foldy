import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BlockReason, LoginMessage } from '../../core/login';
import { LOCALES, copyFor } from '../copy';
import { blockCopy, loginMessageText } from '../messages';

const MESSAGES: LoginMessage[] = [
  { key: 'invalid' },
  { key: 'email_not_confirmed' },
  { key: 'captcha_required' },
  { key: 'captcha_failed' },
  { key: 'ip_limited', minutes: 7 },
  { key: 'rate_limited', minutes: 12 },
  { key: 'unavailable' },
  { key: 'network' },
  { key: 'storage' },
  { key: 'generic' },
];
const REASONS: BlockReason[] = ['locked', 'suspended', 'removed', 'disabled', 'operator_only'];

test('로그인 안내 글은 세 언어 모두 비어 있지 않고 자리 표시가 남지 않는다', () => {
  for (const locale of LOCALES) {
    const t = copyFor(locale);
    for (const message of MESSAGES) {
      const text = loginMessageText(t, message);
      assert.ok(text.trim().length > 0, `${locale} ${message.key}`);
      assert.ok(!/[{}]/.test(text), `${locale} ${message.key}: ${text}`);
    }
  }
});

test('남은 시간은 글에 그대로 들어간다', () => {
  assert.match(loginMessageText(copyFor('ko'), { key: 'ip_limited', minutes: 7 }), /7/);
  assert.match(loginMessageText(copyFor('en'), { key: 'rate_limited', minutes: 12 }), /12/);
});

test('상태마다 글이 다르다 — 틀린 비밀번호와 잠금 · 연결 실패를 같은 글로 뭉개지 않는다', () => {
  const t = copyFor('ko');
  const texts = MESSAGES.map((message) => loginMessageText(t, message));
  assert.equal(new Set(texts).size, texts.length);
});

test('막힘 안내는 까닭마다 제목 · 본문이 있다', () => {
  for (const locale of LOCALES) {
    const t = copyFor(locale);
    const titles = REASONS.map((reason) => {
      const copy = blockCopy(t, reason);
      assert.ok(copy.title.trim() && copy.body.trim(), `${locale} ${reason}`);
      return copy.title;
    });
    assert.equal(new Set(titles).size, titles.length);
  }
});
