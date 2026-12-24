// 건물 이름은 데이터다 — 그릴 때만 `/me` 의 `buildingNames` 로 바꾸고, 거르기 값은 기준 이름 그대로 둔다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api';
import { memoryStorage, meOf, tick, tokens } from '../../core/__tests__/helpers';
import type { AppBuildingNames } from '../../core/contract';
import { createSessionController } from '../../core/session';
import { createVault } from '../../core/vault';
import { placeNamerOf, sessionBuildingNames } from '../places';

const TABLE: AppBuildingNames = {
  names: { '가람A': 'Garam A', garam_a: 'Garam A', 'Garam A': 'Garam A', 'garam a': 'Garam A', '나루': 'Naru' },
  aliases: [{ name: 'Garam A', contains: ['garama', '가람a'] }],
};

test('건물 이름: 표에 있으면 보는 사람 언어로 · 없거나 표가 없으면 받은 이름 그대로', () => {
  const namer = placeNamerOf(TABLE);
  assert.equal(namer.building('가람A'), 'Garam A');
  assert.equal(namer.building('Garam_A (old)'), 'Garam A');
  assert.equal(namer.building('모르는 건물'), '모르는 건물');
  assert.equal(placeNamerOf(null).building('가람A'), '가람A');
  assert.equal(placeNamerOf({ names: {} }).building('가람A'), '가람A');
});

test('건물 · 방: 건물 이름만 바꾸고 방 번호는 그대로 — 웹 `usePlaceLabel()` 과 같은 모양', () => {
  const namer = placeNamerOf(TABLE);
  assert.equal(namer.place('가람A', '가람A 201'), 'Garam A · 201');
  assert.equal(namer.place('가람A', '201'), 'Garam A · 201');
  assert.equal(namer.place('가람A', '가람A'), 'Garam A');
  assert.equal(namer.place('나루', '가람A 301'), 'Naru · Garam A 301');
  assert.equal(namer.place(null, '가람A 201'), 'Garam A 201');
  assert.equal(namer.place(null, '나루'), 'Naru');
  assert.equal(namer.place(null, '201'), '201');
  assert.equal(namer.place('가람A', null), 'Garam A');
  assert.equal(namer.place(null, null), '');
});

test('표가 없을 때는 지금까지와 같다', () => {
  const namer = placeNamerOf(undefined);
  assert.equal(namer.place('Building A', 'Building A 201'), 'Building A · 201');
  assert.equal(namer.place('Building A', '201'), 'Building A · 201');
  assert.equal(namer.place(null, '201'), '201');
});

test('표의 이름이 이상해도(글자가 아님 · 프로토타입 키) 받은 이름을 그린다', () => {
  const namer = placeNamerOf({ names: { a: 1 as never } });
  assert.equal(namer.building('a'), 'a');
  assert.equal(namer.building('constructor'), 'constructor');
  assert.equal(namer.place(null, 'toString 1'), 'toString 1');
});

test('회사를 바꾸면 새 회사의 표를 쓴다 · 로그아웃하면 표가 없다', async () => {
  let org = 'org1';
  const tables: Record<string, AppBuildingNames | undefined> = {
    org1: { names: { '가람A': 'Garam A' } },
    org2: { names: { '가람A': 'Second Garam' } },
    org3: undefined,
  };
  const ok = (data: unknown) => ({ kind: 'ok', data }) as ApiResult<unknown>;
  const api = (async (request: ApiRequest) => {
    if (request.path.startsWith('auth/login')) return ok({ ok: true, status: 'ready', app: tokens('a', 'app'), web: tokens('a', 'web'), webPath: '/mobile' });
    if (request.path.startsWith('me')) return ok({ ...meOf('a', org), buildingNames: tables[org] });
    if (request.path.startsWith('organization')) org = (request.body as { organizationId: string }).organizationId;
    return ok({ ok: true });
  }) as never;
  const controller = createSessionController({
    origin: 'https://app.example.com',
    vault: createVault(memoryStorage().storage),
    api,
    onLeave: () => {},
    wipe: { everything: async () => {}, storage: async () => {} },
    ensureWebFresh: async () => 'ok',
    now: () => 0,
    onLanguage: () => {},
    onChange: () => {},
  });
  const drawn = () => placeNamerOf(sessionBuildingNames(controller.state())).building('가람A');
  await controller.boot();
  assert.equal(drawn(), '가람A');
  await controller.signIn('a@example.test', 'pw', null);
  assert.equal(drawn(), 'Garam A');
  await controller.switchOrganization('org2');
  await tick();
  assert.equal(drawn(), 'Second Garam');
  // 표를 주지 않는 회사(옛 서버 · 읽기 실패)로 가면 앞 회사 표가 남지 않는다.
  await controller.switchOrganization('org3');
  await tick();
  assert.equal(drawn(), '가람A');
  await controller.logout();
  assert.equal(sessionBuildingNames(controller.state()), null);
});
