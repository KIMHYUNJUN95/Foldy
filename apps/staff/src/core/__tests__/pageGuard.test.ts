import assert from 'node:assert/strict';
import test from 'node:test';

import { parsePageGuardMessage, settledProbeScript, settledUrl } from '../pageGuard.ts';

/** 물음 스크립트를 가짜 문서에서 돌려 보낸 신호를 모은다. */
function probe(readyState: string, href: string) {
  const sent: string[] = [];
  const window = { ReactNativeWebView: { postMessage: (raw: string) => sent.push(raw) } };
  new Function('window', 'document', 'location', settledProbeScript())(window, { readyState }, { href });
  return sent;
}

test('주소만 바뀐 이동 — 다 열린 문서는 지금 주소를 답하고, 기다리던 주소와 같을 때만 받는다', () => {
  const login = 'https://app.example.com/auth/login?view=email';
  const [answer] = probe('complete', login);
  assert.equal(settledUrl(answer, login), login);
  // 새 문서를 읽기 시작할 때 옛 문서가 답한 것 · 기다리는 주소가 없을 때.
  assert.equal(settledUrl(answer, 'https://app.example.com/mobile'), null);
  assert.equal(settledUrl(answer, null), null);
});

test('아직 읽는 중인 문서는 답하지 않는다 — 그 이동은 「다 열림」 신호가 따로 온다', () => {
  assert.deepEqual(probe('loading', 'https://app.example.com/mobile'), []);
  assert.deepEqual(probe('interactive', 'https://app.example.com/mobile'), []);
});

test('다른 신호 · 깨진 글은 주소 답으로 읽지 않고, 주소 답은 다른 신호로 읽지 않는다', () => {
  const url = 'https://app.example.com/a';
  for (const raw of ['', '{', 'null', '{"foldyGuard":"document"}', '{"foldySettled":1}', undefined, 5]) assert.equal(settledUrl(raw, url), null);
  assert.equal(parsePageGuardMessage(probe('complete', url)[0]), null);
});
