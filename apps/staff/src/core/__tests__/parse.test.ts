import assert from 'node:assert/strict';
import test from 'node:test';

import { meOutcome, loginOutcome } from '../login.ts';
import { parseLogin, parseMe } from '../parse.ts';
import { jwt, meOf, tokens } from './helpers.ts';

const login = (over: Record<string, unknown> = {}) => ({
  ok: true, status: 'ready', app: tokens('a', 'app'), web: tokens('a', 'web'), webPath: '/mobile', ...over,
});

test('/me — 모르는 새 필드는 무시하고, 빠진 목록은 빈 목록으로', () => {
  assert.equal(parseMe({ ...meOf('a', 'org'), futureField: { x: 1 } })?.organization.id, 'org');
  const bare = parseMe({ ok: true, user: { id: 'a' }, organization: { id: 'o', name: 'O' } });
  assert.deepEqual(bare?.switchableOrganizations, []);
  assert.deepEqual(bare?.menu, { main: [], ops: [], pinned: [], tabCandidates: [] });
  assert.equal(bare?.user.name, '');
  const odd = parseMe({ ...meOf('a', 'o'), switchableOrganizations: [null, { id: 1 }, { id: 'x', name: 'X', tier: 'boss' }] });
  assert.deepEqual(odd?.switchableOrganizations, [{ id: 'x', name: 'X', tier: null }]);
});

test('/me — 누구 · 어느 회사인지 모르면 죽지 않고 다시 시도 화면', () => {
  for (const bad of [null, [], 'x', {}, { ok: true }, { ok: true, user: {}, organization: {} }, { ok: true, user: { id: 'a' }, organization: null }]) {
    assert.equal(parseMe(bad), null);
    assert.deepEqual(meOutcome({ kind: 'ok', data: bad }), { kind: 'unreachable' });
  }
});

test('로그인 응답 — 앱 · 웹 토큰이 같은 사람 것이어야 한다', () => {
  assert.equal(parseLogin(login())?.userId, 'a');
  assert.equal(parseLogin(login({ web: tokens('b') })), null);
  assert.equal(parseLogin(login({ status: 'surprise' })), null);
  assert.equal(parseLogin(login({ app: { accessToken: 'not-a-jwt', refreshToken: 'r' } })), null);
  assert.equal(parseLogin(login({ app: { accessToken: jwt('a'), refreshToken: '' } })), null);
  assert.equal(parseLogin(login({ app: { accessToken: jwt('a'), refreshToken: 'r', expiresAt: 'soon' } }))?.app.expiresAt, null);
  assert.deepEqual(loginOutcome({ kind: 'ok', data: { ok: true } }), { kind: 'message', message: { key: 'generic' } });
});

test('/me — 건물 이름 표는 있으면 받고(글자만), 없거나 모양이 다르면 없는 채로 둔다', () => {
  assert.equal('buildingNames' in (parseMe(meOf('a', 'o')) ?? {}), false);
  assert.equal(parseMe({ ...meOf('a', 'o'), buildingNames: 'x' })?.buildingNames, undefined);
  assert.equal(parseMe({ ...meOf('a', 'o'), buildingNames: { names: [] } })?.buildingNames, undefined);
  assert.deepEqual(parseMe({ ...meOf('a', 'o'), buildingNames: { names: {} } })?.buildingNames, { names: {} });
  const table = parseMe({
    ...meOf('a', 'o'),
    buildingNames: {
      names: { a: 'A', b: 3, c: '' },
      aliases: [{ name: 'A', contains: ['aa', 1, ''], pattern: '^a' }, { name: null, pattern: 'x' }, { name: 5 }, null, 'x'],
    },
  })?.buildingNames;
  assert.deepEqual(table, { names: { a: 'A' }, aliases: [{ name: 'A', contains: ['aa'], pattern: '^a' }, { name: null, pattern: 'x' }] });
});

test('/me — 네이티브 화면은 앱이 아는 것만. 없거나 틀리면 빈 목록(웹)', () => {
  const screens = (nativeScreens?: unknown) => parseMe({ ...meOf('a', 'o'), nativeScreens })?.nativeScreens;
  assert.deepEqual(screens(['later', 'home', 1]), ['home']);
  for (const none of [undefined, null, 'home', { home: true }, []]) assert.deepEqual(screens(none), []);
});
