import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { deferred, tick } from '../../../core/__tests__/helpers.ts';
import { STEP_ASIDE_MS, cameraDown, cameraOn, createCaptureFlow, needsSettings, stepAside, type CameraPermission } from '../flow.ts';
import { createLocator, type Fix } from '../gps.ts';
import type { PunchOutcome } from '../verdict.ts';

const good = (latitude = 1): Fix => ({ state: 'ok', location: { latitude, longitude: 2, accuracy: 3 } });
const DONE: PunchOutcome = { kind: 'done', punch: { mode: 'in', at: 'x', timeLabel: '09:00', siteName: 'A', firstEver: false, dateLabel: null } };
const settle = async () => {
  for (let index = 0; index < 4; index += 1) await tick();
};

function setup(permission: CameraPermission = { granted: true, canAskAgain: true }) {
  const camera = { next: permission, asks: [] as boolean[] };
  const places: { ask: boolean; fix: ReturnType<typeof deferred<Fix | null>>; cancelled: boolean; ready: boolean; more: ReturnType<typeof deferred<Fix | null>> }[] = [];
  const sends: { input: unknown; answer: ReturnType<typeof deferred<PunchOutcome>> }[] = [];
  const checks: ReturnType<typeof deferred<PunchOutcome>>[] = [];
  const buzz: string[] = [];
  const flow = createCaptureFlow({
    cameraPermission: async (ask) => {
      camera.asks.push(ask);
      return camera.next;
    },
    locate: (ask) => {
      const place = { ask, fix: deferred<Fix | null>(), cancelled: false, ready: true, more: deferred<Fix | null>() };
      places.push(place);
      return {
        result: place.fix.promise,
        ready: () => place.ready,
        take: () => (place.ready ? place.fix.promise : place.more.promise),
        cancel: () => {
          place.cancelled = true;
          place.fix.resolve(null);
          place.more.resolve(null);
        },
      };
    },
    submit: (input) => {
      const answer = deferred<PunchOutcome>();
      sends.push({ input, answer });
      return answer.promise;
    },
    recheck: () => {
      const answer = deferred<PunchOutcome>();
      checks.push(answer);
      return answer.promise;
    },
    haptic: (kind) => buzz.push(kind),
  });
  return { flow, camera, places, sends, checks, buzz };
}
async function scanning(fix: Fix = good()) {
  const kit = setup();
  kit.flow.start();
  await settle();
  kit.places[0].fix.resolve(fix);
  await settle();
  return kit;
}

test('카메라 권한을 먼저 묻고 그다음 위치 — 거절이면 정정으로 갈 수 있게 멈춘다', async () => {
  const kit = await scanning();
  assert.deepEqual([kit.flow.getState().camera, kit.flow.getState().gps], ['on', 'ok']);
  for (const [canAskAgain, state] of [[true, 'denied'], [false, 'blocked']] as const) {
    const no = setup({ granted: false, canAskAgain });
    no.flow.start();
    await settle();
    assert.equal(no.flow.getState().camera, state);
    assert.equal(cameraDown(state), true);
    assert.equal(no.places.length, 1);
    assert.equal(needsSettings(no.flow.getState()), !canAskAgain);
  }
});

test('첫 QR 하나만 — 연달아 읽혀도 한 번 보내고, 성공 진동은 답이 온 뒤에만', async () => {
  const { flow, sends, buzz } = await scanning();
  void flow.scanned('att_a');
  void flow.scanned('att_b');
  await settle();
  assert.deepEqual(sends.map(({ input }) => input), [{ token: 'att_a', location: { latitude: 1, longitude: 2, accuracy: 3 }, gpsError: null }]);
  assert.deepEqual(buzz, ['light']);
  assert.equal(flow.getState().stage, 'sending');
  sends[0].answer.resolve(DONE);
  await settle();
  assert.deepEqual(buzz, ['light', 'success']);
  void flow.scanned('att_c');
  await settle();
  assert.equal(sends.length, 1);
});

test('카메라는 찍을 때만 켜진다 — 앱이 뒤로 감 · 보내는 중 · 결과에서는 꺼짐', () => {
  for (const camera of ['asking', 'on', 'denied', 'blocked', 'failed'] as const)
    for (const stage of ['scan', 'sending', 'result'] as const)
      for (const foreground of [true, false]) assert.equal(cameraOn({ camera, stage }, foreground), camera === 'on' && stage === 'scan' && foreground);
});

test('늦은 위치는 다음 시도에 섞이지 않는다', async () => {
  const kit = setup();
  kit.flow.start();
  await settle();
  void kit.flow.scanned('att_a');
  await settle();
  assert.equal(kit.sends.length, 0);
  kit.places[0].fix.resolve({ state: 'unavailable', location: null });
  await settle();
  assert.deepEqual(kit.sends[0].input, { token: 'att_a', location: null, gpsError: 'unavailable' });
  kit.sends[0].answer.resolve({ kind: 'changed' });
  await settle();
  kit.flow.retry();
  await settle();
  assert.equal(kit.places[0].cancelled, true);
  assert.equal(kit.flow.getState().gps, 'pending');
  void kit.flow.scanned('att_b');
  kit.places[1].fix.resolve(good(9));
  await settle();
  assert.deepEqual(kit.sends[1].input, { token: 'att_b', location: { latitude: 9, longitude: 2, accuracy: 3 }, gpsError: null });
});

test('살려 둔 위치가 낡았으면 「확인 중」으로 새 값을 기다렸다 보낸다 — 처음부터 다시 켜지 않는다', async () => {
  const kit = await scanning();
  kit.places[0].ready = false;
  void kit.flow.scanned('att_a');
  await settle();
  assert.equal(kit.sends.length, 0);
  assert.equal(kit.flow.getState().gps, 'pending');
  kit.places[0].more.resolve(good(5));
  await settle();
  assert.equal(kit.places.length, 1);
  assert.equal(kit.flow.getState().gps, 'ok');
  assert.equal((kit.sends[0].input as { location: { latitude: number } }).location.latitude, 5);
});

test('위치는 찍기를 보내기 전까지만 — 보내거나 카메라를 못 쓰면 바로 멈춘다', async () => {
  const kit = await scanning();
  assert.equal(kit.places[0].cancelled, false);
  void kit.flow.scanned('att_a');
  await settle();
  assert.equal(kit.sends.length, 1);
  assert.equal(kit.places[0].cancelled, true);

  const broken = await scanning();
  broken.flow.cameraFailed();
  assert.equal(broken.places[0].cancelled, true);
  assert.equal(broken.flow.getState().gps, 'ok');
  broken.flow.retryCamera();
  await settle();
  assert.equal(broken.places.length, 2);
});

test('화면을 떠나면 위치를 멈추고, 늦은 답 · 늦은 권한은 아무것도 하지 않는다', async () => {
  const kit = await scanning();
  void kit.flow.scanned('att_a');
  await settle();
  kit.flow.dispose();
  kit.sends[0].answer.resolve(DONE);
  await settle();
  assert.equal(kit.places[0].cancelled, true);
  assert.deepEqual(kit.buzz, ['light']);
  const early = setup();
  early.flow.start();
  early.flow.dispose();
  await settle();
  assert.equal(early.places.length, 0);
});

test('확인하지 못한 찍기는 다시 찍지 못하고, 다시 확인만 한다', async () => {
  const kit = await scanning();
  void kit.flow.scanned('att_a');
  await settle();
  kit.sends[0].answer.resolve({ kind: 'unsure' });
  await settle();
  kit.flow.retry();
  assert.equal(kit.flow.getState().stage, 'result');
  void kit.flow.recheck();
  void kit.flow.recheck();
  assert.equal(kit.checks.length, 1);
  assert.equal(kit.flow.getState().checking, true);
  kit.checks[0].resolve({ kind: 'closed', timeLabel: '18:00' });
  await settle();
  assert.equal(kit.flow.getState().outcome?.kind, 'closed');
  assert.equal(kit.sends.length, 1);
  assert.deepEqual(kit.buzz, ['light', 'error']);
});

test('설정에서 켜고 돌아오면 묻지 않고 다시 살핀다 — 보내는 중이면 건드리지 않는다', async () => {
  const kit = setup({ granted: false, canAskAgain: false });
  kit.flow.start();
  await settle();
  kit.places[0].fix.resolve({ state: 'blocked', location: null });
  await settle();
  kit.camera.next = { granted: true, canAskAgain: true };
  kit.flow.resumed();
  await settle();
  assert.deepEqual(kit.camera.asks, [true, false]);
  assert.equal(kit.places[1].ask, false);
  assert.equal(kit.flow.getState().camera, 'on');
  kit.places[1].fix.resolve(good());
  await settle();
  void kit.flow.scanned('att_a');
  await settle();
  kit.flow.resumed();
  await settle();
  assert.equal(kit.camera.asks.length, 2);
  assert.equal(kit.flow.getState().stage, 'sending');
});

test('카메라를 못 열면 안내로 바뀌고 다시 시도할 수 있다', async () => {
  const kit = await scanning();
  const { run } = kit.flow.getState();
  kit.flow.cameraFailed();
  assert.equal(kit.flow.getState().camera, 'failed');
  kit.flow.retryCamera();
  await settle();
  assert.equal(kit.flow.getState().camera, 'on');
  assert.ok(kit.flow.getState().run > run);
});

test('화면을 잠갔다 켜면 앞의 위치를 쓰지 않고 새로 받는다', async () => {
  const kit = await scanning();
  kit.flow.paused();
  assert.equal(kit.flow.getState().gps, 'pending');
  kit.flow.resumed();
  await settle();
  assert.equal(kit.places.length, 2);
  void kit.flow.scanned('att_a');
  await settle();
  assert.equal(kit.sends.length, 0);
  kit.places[1].fix.resolve(good(7));
  await settle();
  assert.equal((kit.sends[0].input as { location: { latitude: number } }).location.latitude, 7);
});

test('위치를 기다리는 동안 앱이 뒤로 가면 보내지 않고 다시 찍게 한다 — 이미 보냈으면 그대로 기다린다', async () => {
  const kit = setup();
  kit.flow.start();
  await settle();
  void kit.flow.scanned('att_a');
  await settle();
  kit.flow.paused();
  assert.equal(kit.flow.getState().stage, 'scan');
  await settle();
  assert.equal(kit.sends.length, 0);
  const sent = await scanning();
  void sent.flow.scanned('att_a');
  await settle();
  sent.flow.paused();
  sent.sends[0].answer.resolve(DONE);
  await settle();
  assert.equal(sent.flow.getState().outcome?.kind, 'done');
});

test('찍을 때 위치를 못 받은 상태면 한 번만 더 받는다', async () => {
  const none: Fix = { state: 'unavailable', location: null };
  const kit = await scanning(none);
  void kit.flow.scanned('att_a');
  await settle();
  assert.equal(kit.sends.length, 0);
  assert.equal(kit.flow.getState().gps, 'pending');
  kit.places[1].fix.resolve(none);
  await settle();
  assert.equal(kit.places.length, 2);
  assert.deepEqual(kit.sends[0].input, { token: 'att_a', location: null, gpsError: 'unavailable' });
});

test('손님 통화가 앞에 나오면 비킨다 — 보내기 전이면 바로, 보낸 뒤면 결과까지(길어야 3초)', async () => {
  const kit = setup();
  kit.flow.start();
  await settle();
  void kit.flow.scanned('att_a');
  await settle();
  // 위치를 기다리는 중 — 아직 보낸 것이 없다.
  assert.equal(kit.flow.getState().posting, false);
  kit.places[0].fix.resolve(good());
  await settle();
  assert.equal(kit.flow.getState().posting, true);
  kit.sends[0].answer.resolve({ kind: 'unsure' });
  await settle();
  assert.equal(kit.flow.getState().posting, false);

  const run = (posting: boolean) => {
    let closed = 0;
    let timer: { fn: () => void; ms: number } | null = null;
    const cancel = stepAside(posting, () => (closed += 1), (fn, ms) => (timer = { fn, ms }), () => (timer = null));
    return { closed: () => closed, timer: () => timer, cancel };
  };
  assert.equal(run(false).closed(), 1);
  const wait = run(true);
  assert.equal(wait.closed(), 0);
  assert.equal(wait.timer()!.ms, STEP_ASIDE_MS);
  assert.ok(STEP_ASIDE_MS <= 3_000);
  wait.timer()!.fn();
  assert.equal(wait.closed(), 1);
  const answered = run(true);
  answered.cancel();
  assert.equal(answered.timer(), null);
  const screen = readFileSync(new URL('../ui/CaptureScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useContext\(SheetScope\)/);
  assert.match(screen, /stepAside\(state\.posting, \(\) => store\.stepAside\(note\)/);
  assert.match(screen, /flow\.paused\(\)/);
});

test('뒤로 간 신호를 놓쳤어도 돌아오면 위치를 새로 받는다', async () => {
  const kit = await scanning();
  kit.flow.resumed();
  await settle();
  assert.equal(kit.places.length, 2);
});

test('Android 권한 창 — 뒤로 감 → 돌아옴 → 답의 차례여도 허용한 위치를 쓰고, 옛 질문은 버린다', async () => {
  const system = { granted: false };
  const answers: ReturnType<typeof deferred<{ granted: boolean; canAskAgain: boolean; coarse: boolean }>>[] = [];
  let watching = 0;
  const locate = createLocator({
    port: {
      servicesOn: async () => true,
      permission: (ask) => {
        if (system.granted || !ask) return Promise.resolve({ granted: system.granted, canAskAgain: true, coarse: false });
        answers.push(deferred());
        return answers[answers.length - 1].promise;
      },
      last: async () => null,
      current: async () => ({ reading: { latitude: 3, longitude: 2, accuracy: 5, timestamp: 0 }, fresh: true }),
      watch: () => ((watching += 1), () => (watching -= 1)),
    },
    wall: () => 0,
    mono: () => 0,
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
  const camera = deferred<CameraPermission>();
  const asks: boolean[] = [];
  const flow = createCaptureFlow({
    cameraPermission: (ask) => (asks.push(ask), asks.length === 1 ? camera.promise : Promise.resolve({ granted: true, canAskAgain: true })),
    locate,
    submit: () => deferred<PunchOutcome>().promise,
    recheck: () => deferred<PunchOutcome>().promise,
    haptic: () => undefined,
  });
  flow.start();
  // 카메라 권한 창.
  flow.paused();
  flow.resumed();
  assert.deepEqual(asks, [true]);
  camera.resolve({ granted: true, canAskAgain: true });
  await settle();
  assert.equal(answers.length, 1);
  // 위치 권한 창 — 허용했다.
  flow.paused();
  system.granted = true;
  flow.resumed();
  await settle();
  await settle();
  answers[0].resolve({ granted: true, canAskAgain: true, coarse: false });
  await settle();
  assert.equal(flow.getState().gps, 'ok');
  assert.equal(flow.getState().camera, 'on');
  assert.equal(watching, 1);
  flow.dispose();
  assert.equal(watching, 0);
});
