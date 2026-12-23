import assert from 'node:assert/strict';
import test from 'node:test';

import { readConfig, readStoreUrl } from '../config.ts';
import { isStaffAppUserAgent } from '../contract.ts';
import { isBelowMinimum, parseVersion, safeVersion, userAgentTag } from '../version.ts';

test('설정 — 운영 빌드는 https 만, 개발 빌드는 로컬 http 도', () => {
  const raw = { serverUrl: 'http://127.0.0.1:3107', supabaseUrl: 'http://127.0.0.1:54321', supabaseKey: 'pk' };
  assert.deepEqual(readConfig(raw, true), {
    ok: true,
    config: { origin: 'http://127.0.0.1:3107', supabaseUrl: 'http://127.0.0.1:54321', supabaseKey: 'pk' },
  });
  assert.deepEqual(readConfig(raw, false), { ok: false, issues: ['server_url', 'supabase_url'] });
  const prod = readConfig({ serverUrl: 'https://a.example.com/x', supabaseUrl: 'https://b.example.com', supabaseKey: ' k ' }, false);
  assert.deepEqual(prod, { ok: true, config: { origin: 'https://a.example.com', supabaseUrl: 'https://b.example.com', supabaseKey: 'k' } });
});

test('설정 — 빠진 값 · 이상한 값은 무엇이 빠졌는지만 알린다', () => {
  assert.deepEqual(readConfig({}, true), { ok: false, issues: ['server_url', 'supabase_url', 'supabase_key'] });
  assert.deepEqual(readConfig({ serverUrl: 'ftp://x', supabaseUrl: 'https://b.example.com', supabaseKey: 'a b' }, true), {
    ok: false,
    issues: ['server_url', 'supabase_key'],
  });
});

test('판 비교 — 낮을 때만 업데이트 안내, 읽지 못하면 막지 않는다', () => {
  assert.deepEqual(parseVersion('1.20.3'), [1, 20, 3]);
  assert.equal(isBelowMinimum('0.1.0', '0.0.0'), false);
  assert.equal(isBelowMinimum('0.1.0', '0.1.0'), false);
  assert.equal(isBelowMinimum('0.1.0', '0.1.1'), true);
  assert.equal(isBelowMinimum('0.9.9', '0.10.0'), true);
  assert.equal(isBelowMinimum('2.0.0', '1.99.99'), false);
  assert.equal(isBelowMinimum('0.1.0', 'latest'), false);
  assert.equal(isBelowMinimum(undefined, '9.9.9'), false);
  assert.equal(safeVersion('0.1.0'), '0.1.0');
  assert.equal(safeVersion('0.1.0-beta'), '0.0.0');
});

test('UA 표시는 어떤 판 글자가 와도 웹이 앱으로 알아보는 x.y.z 모양이다', () => {
  for (const raw of ['0.1.0', '12.34.56', '1.0.0-rc.1', '1.0', 'v1.2.3', '', undefined, null, 100, '1.2.3.4', '1.2.3 beta']) {
    const tag = userAgentTag(raw);
    assert.match(tag, /^FoldyStaff\/\d{1,4}\.\d{1,4}\.\d{1,4}$/);
    assert.equal(isStaffAppUserAgent(`Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 ${tag}`), true, String(raw));
  }
  assert.equal(userAgentTag('1.0.0-rc.1'), 'FoldyStaff/0.0.0');
  assert.equal(userAgentTag('2.3.4'), 'FoldyStaff/2.3.4');
});

test('스토어 주소는 https 만', () => {
  assert.equal(readStoreUrl(' https://apps.example.com/x?id=1 '), 'https://apps.example.com/x?id=1');
  for (const bad of ['http://apps.example.com', 'itms-apps://x', 'javascript:alert(1)', '', undefined]) assert.equal(readStoreUrl(bad), null);
});
