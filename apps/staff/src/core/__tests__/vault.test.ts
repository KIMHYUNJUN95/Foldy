import assert from 'node:assert/strict';
import test from 'node:test';

import { createVault, jwtSubject } from '../vault.ts';
import { jwt, memoryStorage, tokens } from './helpers.ts';

const A = () => ({ userId: 'a', app: tokens('a', 'app'), web: tokens('a', 'web') });
const B = () => ({ userId: 'b', app: tokens('b', 'app'), web: tokens('b', 'web') });

test('토큰의 주인 읽기 — 못 읽으면 null', () => {
  assert.equal(jwtSubject(jwt('user-1')), 'user-1');
  for (const bad of ['', 'a.b', 'a.###.c', 'a.e30.c', null]) assert.equal(jwtSubject(bad), null);
});

test('사람 · 앱 토큰 · 웹 토큰 · 넘기기 상태를 한 덩어리로 저장하고 다시 켜면 그대로 읽는다', async () => {
  const m = memoryStorage();
  const first = createVault(m.storage);
  assert.equal((await first.open()).kind, 'none');
  assert.equal(await first.begin(A()), true);
  const again = createVault(m.storage);
  assert.equal((await again.open()).kind, 'ok');
  assert.equal(again.record()?.userId, 'a');
  assert.equal(again.record()?.web.state, 'pending');
  await again.markEntered();
  const third = createVault(m.storage);
  await third.open();
  assert.deepEqual(third.record()?.web, { state: 'entered' });
});

test('웹 토큰이 없는데 들어갔다는 표시도 없으면 「들어감」으로 보지 않고 버린다', async () => {
  const broken = JSON.stringify({ v: 1, userId: 'a', orgId: null, app: tokens('a') });
  assert.equal((await createVault(memoryStorage(broken).storage).open()).kind, 'invalid');
  const mixed = JSON.stringify({ v: 1, userId: 'a', orgId: null, app: tokens('b'), web: { state: 'entered' } });
  assert.equal((await createVault(memoryStorage(mixed).storage).open()).kind, 'invalid');
  assert.equal((await createVault(memoryStorage('not json').storage).open()).kind, 'invalid');
});

test('읽기 실패는 「없음」이 아니다 — 다시 열면 읽힌다', async () => {
  const m = memoryStorage();
  await createVault(m.storage).begin(A());
  m.state.fail.add('get');
  const vault = createVault(m.storage);
  assert.equal((await vault.open()).kind, 'error');
  m.state.fail.clear();
  assert.equal((await vault.open()).kind, 'ok');
});

test('늦게 온 갱신 — 세대가 바뀌었으면 새 사람의 세션을 덮지 않는다', async () => {
  const m = memoryStorage();
  const vault = createVault(m.storage);
  await vault.begin(A());
  const old = vault.generation();
  await vault.clear();
  assert.equal(await vault.replaceTokens('app', tokens('a', 'late'), old), false);
  assert.equal(m.state.value, null);
  await vault.begin(B());
  assert.equal(await vault.replaceTokens('app', tokens('a', 'late'), old), false);
  assert.equal(vault.record()?.userId, 'b');
  assert.doesNotMatch(String(m.state.value), /r-a-late/);
});

test('다른 사람의 토큰으로는 바꾸지 않는다', async () => {
  const vault = createVault(memoryStorage().storage);
  await vault.begin(A());
  assert.equal(await vault.replaceTokens('app', tokens('b'), vault.generation()), false);
  assert.equal(vault.record()?.app.refreshToken, 'r-a-app');
});

test('갱신을 저장하지 못해도 지금 쓰는 값은 새것 — 다음에 다시 저장한다', async () => {
  const m = memoryStorage();
  const vault = createVault(m.storage);
  await vault.begin(A());
  m.state.fail.add('set');
  assert.equal(await vault.replaceTokens('app', tokens('a', 'new'), vault.generation()), true);
  assert.equal(vault.record()?.app.refreshToken, 'r-a-new');
  assert.ok(!m.state.value?.includes('r-a-new'));
  m.state.fail.clear();
  await vault.flush();
  assert.ok(m.state.value?.includes('r-a-new'));
});

test('로그인 저장 실패 — 메모리에도 남기지 않는다', async () => {
  const m = memoryStorage();
  m.state.fail.add('set');
  const vault = createVault(m.storage);
  assert.equal(await vault.begin(A()), false);
  assert.equal(vault.record(), null);
});

test('지우기 실패 — 빈 값으로 덮고, 그것도 안 되면 다음 실행 때 지우게 표시한다', async () => {
  const m = memoryStorage();
  const vault = createVault(m.storage);
  await vault.begin(A());
  m.state.fail.add('remove');
  await vault.clear();
  assert.equal(vault.record(), null);
  assert.equal((await createVault(m.storage).open()).kind, 'none');

  const n = memoryStorage();
  const other = createVault(n.storage);
  await other.begin(A());
  n.state.fail.add('remove').add('set');
  await other.clear();
  assert.equal(n.state.firstRun, true);
  n.state.fail.clear();
  assert.equal((await createVault(n.storage).open()).kind, 'none');
  assert.equal(n.state.value, null);
});

test('다시 깐 뒤 첫 실행 — 키체인에 남은 옛 로그인을 지운다', async () => {
  const m = memoryStorage();
  await createVault(m.storage).begin(A());
  m.state.firstRun = true;
  const vault = createVault(m.storage);
  const opened = await vault.open();
  assert.deepEqual(opened, { kind: 'none', firstRun: true });
  assert.equal(m.state.value, null);
  assert.equal(m.state.firstRun, false);
});

test('첫 실행인데 옛 로그인을 지우지 못하면 표시를 남겨 다음에 또 지운다', async () => {
  const m = memoryStorage();
  await createVault(m.storage).begin(A());
  m.state.firstRun = true;
  m.state.fail.add('remove').add('set');
  assert.equal((await createVault(m.storage).open()).kind, 'none');
  assert.equal(m.state.firstRun, true);
});
