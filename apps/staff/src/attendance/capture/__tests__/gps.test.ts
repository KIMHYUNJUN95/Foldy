import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { deferred, tick } from '../../../core/__tests__/helpers.ts';
import { GPS_GOOD_METERS, GPS_LIMIT_MS, GPS_MAX_AGE_MS, GPS_REFRESH_MS, createLocator, gpsFields, locationOf, type Fix, type Reading } from '../gps.ts';

const NOW = 1_800_000_000_000;
const reading = (accuracy: number | null, ago = 0): Reading => ({ latitude: 35.5, longitude: 139.5, accuracy, timestamp: NOW - ago });
type Current = { reading: Reading; fresh: boolean };

/** 답을 나중에 주거나 실패시키는 질문. */
function question() {
  let resolve!: (value: Current) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Current>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
}

function setup(over: { on?: boolean; permission?: Partial<{ granted: boolean; canAskAgain: boolean; coarse: boolean }>; last?: Reading | null; lastFails?: boolean; skew?: number } = {}) {
  const log: string[] = [];
  let watcher: { value: (reading: Reading) => void; error: () => void } | null = null;
  let watching = 0;
  let mono = 0;
  const asked: ReturnType<typeof question>[] = [];
  const timers = new Map<number, { fn: () => void; at: number; ms: number }>();
  let id = 0;
  const locate = createLocator({
    port: {
      servicesOn: async () => over.on ?? true,
      permission: async (ask) => {
        log.push(`permission:${ask}`);
        return { granted: true, canAskAgain: true, coarse: false, ...over.permission };
      },
      last: async () => {
        if (over.lastFails) throw new Error('last');
        return over.last ?? null;
      },
      current: () => {
        const answer = question();
        asked.push(answer);
        return answer.promise;
      },
      watch: (value, error) => {
        watcher = { value, error };
        watching += 1;
        return () => (watching -= 1);
      },
    },
    wall: () => NOW + (over.skew ?? 0) + mono,
    mono: () => mono,
    setTimer: (fn, ms) => (timers.set((id += 1), { fn, at: mono + ms, ms }), id),
    clearTimer: (handle) => void timers.delete(handle as number),
  });
  return {
    locate,
    log,
    asked,
    watching: () => watching,
    timers: () => timers.size,
    /** 시간을 보낸다 — 때가 된 예약을 차례로 부른다. */
    pass(ms: number) {
      const end = mono + ms;
      for (;;) {
        const [next] = [...timers].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at);
        if (!next) break;
        timers.delete(next[0]);
        mono = next[1].at;
        next[1].fn();
      }
      mono = end;
    },
    /** 지금 잰 위치. */
    here: (accuracy: number | null): Reading => ({ ...reading(accuracy), timestamp: NOW + mono }),
    value: (next: Reading) => watcher!.value(next),
    error: () => watcher!.error(),
    started: () => watcher !== null,
  };
}
async function settled(promise: Promise<Fix | null>) {
  let value: Fix | null | 'waiting' = 'waiting';
  void promise.then((next) => (value = next));
  await tick();
  await tick();
  return value as Fix | null | 'waiting';
}

test('기준 값 — 8초 · 10초 · 웹과 같은 오차 한도', () => {
  const web = readFileSync(new URL('../../../../../../src/lib/attendance.ts', import.meta.url), 'utf8');
  const capture = readFileSync(new URL('../../../../../../src/components/attendance/attendance-capture.tsx', import.meta.url), 'utf8');
  assert.ok(web.includes(`ATTENDANCE_GPS_MAX_ACCURACY_METERS = ${GPS_GOOD_METERS};`));
  assert.ok(capture.includes(`timeout: ${GPS_LIMIT_MS}, maximumAge: ${GPS_MAX_AGE_MS}`));
});

test('권한 · 서비스의 까닭을 가른다', async () => {
  const cases = [
    [{ on: false }, 'off', 'unavailable'],
    [{ permission: { granted: false, canAskAgain: true } }, 'denied', 'denied'],
    [{ permission: { granted: false, canAskAgain: false } }, 'blocked', 'denied'],
  ] as const;
  for (const [over, state, gpsError] of cases) {
    const kit = setup(over);
    const fix = (await settled(kit.locate(true).result)) as Fix;
    assert.deepEqual(fix, { state, location: null });
    assert.deepEqual(gpsFields(fix), { location: null, gpsError });
    assert.equal(kit.started(), false);
  }
});

for (const skew of [-3_600_000, 3_600_000]) {
  test(`기기 시계가 ${skew < 0 ? '느려도' : '빨라도'} 새로 받은 위치를 버리지 않는다 — 잇달아 온 옛 값에는 속지 않는다`, async () => {
    const kit = setup({ skew, last: reading(5) });
    const { result } = kit.locate(true);
    assert.equal(await settled(result), 'waiting');
    // OS 가 들고 있던 옛 값 둘이 한꺼번에 온다 — 두 번째도 새 값이 아니다.
    kit.value(reading(7, 600_000));
    kit.value(reading(8, 599_000));
    assert.equal(await settled(result), 'waiting');
    kit.pass(1_000);
    kit.value(kit.here(12));
    assert.equal(await settled(result), 'waiting');
    // 적힌 시각이 실제로 흐른 만큼 나아갔다 — 지금 재고 있는 값이다.
    kit.pass(1_000);
    kit.value(kit.here(13));
    const fix = await settled(result);
    assert.equal(fix !== 'waiting' && fix?.location?.accuracy, 13);
  });
}

test('움직이지 않는 기기 — 옛 값 뒤로 새 값이 안 와도, 지금 위치를 직접 물어 받는다', async () => {
  for (const [skew, fresh] of [[0, false], [0, true], [3_600_000, true]] as const) {
    const kit = setup({ skew, last: null });
    const { result } = kit.locate(true);
    await settled(result);
    kit.value(reading(5, 60_000));
    kit.pass(2_000);
    assert.equal(kit.asked.length, 1);
    kit.asked[0].resolve({ reading: kit.here(9), fresh });
    const fix = await settled(result);
    assert.equal(fix !== 'waiting' && fix?.location?.accuracy, 9);
  }
  // 물어서 받은 값도 옛 값이면 쓰지 않는다(iOS 는 들고 있던 값을 줄 수 있다).
  const old = setup();
  const { result } = old.locate(true);
  await settled(result);
  old.asked[0].resolve({ reading: reading(5, 60_000), fresh: false });
  assert.equal(await settled(result), 'waiting');
  old.pass(GPS_LIMIT_MS);
  assert.deepEqual(await settled(result), { state: 'unavailable', location: null });
});

test('위치 받기와 직접 묻기 가운데 하나만 실패하면 다른 쪽을 기다리고, 둘 다 실패하면 바로 끝난다', async () => {
  const kit = setup();
  const { result } = kit.locate(true);
  await settled(result);
  kit.error();
  assert.equal(await settled(result), 'waiting');
  kit.asked[0].reject(new Error('current'));
  assert.deepEqual(await settled(result), { state: 'unavailable', location: null });
  assert.equal(kit.watching(), 0);
  assert.equal(kit.timers(), 0);
});

test('QR 을 찾는 동안 위치를 살려 둔다 — 오래 열어 두어도 바로 보내고, 취소하면 모두 멈춘다', async () => {
  const kit = setup();
  const attempt = kit.locate(true);
  await settled(attempt.result);
  kit.asked[0].resolve({ reading: kit.here(9), fresh: true });
  await settled(attempt.result);
  assert.equal(kit.watching(), 1);
  // 값이 저절로 오지 않아도 낡기 전에 다시 묻는다.
  for (let round = 1; round <= 5; round += 1) {
    kit.pass(GPS_REFRESH_MS);
    assert.equal(kit.asked.length, round + 1);
    kit.asked[round].resolve({ reading: kit.here(10 + round), fresh: true });
    await tick();
    await tick();
  }
  assert.equal(attempt.ready(), true);
  assert.equal(((await settled(attempt.take())) as Fix).location?.accuracy, 15);
  // 저절로 오는 기기에는 묻지 않는다.
  for (let second = 0; second < 12; second += 1) {
    kit.pass(1_000);
    kit.value(kit.here(20));
  }
  assert.equal(kit.asked.length, 6);
  attempt.cancel();
  assert.equal(await settled(attempt.take()), null);
  assert.equal(kit.watching(), 0);
  assert.equal(kit.timers(), 0);
});

test('살려 둔 위치가 끊겨 낡았으면 새 값을 기다린다 — 8초까지, 옛 값은 보내지 않는다', async () => {
  const kit = setup();
  const attempt = kit.locate(true);
  await settled(attempt.result);
  kit.value(kit.here(9));
  await settled(attempt.result);
  kit.pass(GPS_MAX_AGE_MS + 1);
  assert.equal(attempt.ready(), false);
  const sent = attempt.take();
  assert.equal(await settled(sent), 'waiting');
  // 멈춰 있던 질문의 늦은 답이라도 옛 위치면 버린다.
  kit.asked[0].resolve({ reading: reading(9), fresh: false });
  assert.equal(await settled(sent), 'waiting');
  kit.value(kit.here(11));
  assert.equal(((await settled(sent)) as Fix).location?.accuracy, 11);

  kit.pass(GPS_MAX_AGE_MS + 1);
  const none = attempt.take();
  kit.pass(GPS_LIMIT_MS);
  assert.deepEqual(await settled(none), { state: 'unavailable', location: null });
});

test('10초 안의 정확한 값은 바로 쓰고, 오래됐거나 흐린 값이면 새로 받는다', async () => {
  const quick = setup({ last: reading(20, GPS_MAX_AGE_MS) });
  assert.deepEqual(await settled(quick.locate(true).result), { state: 'ok', location: { latitude: 35.5, longitude: 139.5, accuracy: 20 } });
  for (const last of [reading(20, GPS_MAX_AGE_MS + 1), reading(500)]) {
    const kit = setup({ last });
    const { result } = kit.locate(true);
    assert.equal(await settled(result), 'waiting');
    kit.value(reading(12));
    assert.equal(((await settled(result)) as Fix).location?.accuracy, 12);
  }
});

test('이미 지난 나이도 센다 — 9초 된 값은 2초 뒤면 낡았다', async () => {
  const kit = setup({ last: reading(20, 9_000) });
  const attempt = kit.locate(true);
  await settled(attempt.result);
  assert.equal(attempt.ready(), true);
  kit.pass(2_000);
  assert.equal(attempt.ready(), false);
});

test('8초가 지나면 그때까지 가장 나은 값, 없으면 확인 불가 — 위치 받기는 멈춘다', async () => {
  const kit = setup();
  const { result } = kit.locate(true);
  assert.equal(await settled(result), 'waiting');
  kit.value(reading(300));
  kit.value(reading(180));
  kit.value(reading(250));
  kit.value(reading(5, GPS_MAX_AGE_MS + 1));
  kit.pass(GPS_LIMIT_MS - 1);
  assert.equal(await settled(result), 'waiting');
  kit.pass(1);
  assert.equal(((await settled(result)) as Fix).location?.accuracy, 180);

  const none = setup({ lastFails: true });
  const late = none.locate(true).result;
  assert.equal(await settled(late), 'waiting');
  none.pass(GPS_LIMIT_MS);
  assert.deepEqual(await settled(late), { state: 'unavailable', location: null });
  assert.equal(none.watching(), 0);
  assert.equal(none.timers(), 0);
  // 늦게 온 값은 이미 끝난 시도를 바꾸지 못한다.
  none.value(reading(3));
  none.asked[0].resolve({ reading: none.here(3), fresh: true });
  assert.deepEqual(await settled(late), { state: 'unavailable', location: null });
});

test('대략적 위치는 기다리지 않고 그대로 보낸다(판정은 서버)', async () => {
  const kit = setup({ permission: { coarse: true } });
  const { result } = kit.locate(true);
  await settled(result);
  kit.value(reading(3000));
  const fix = (await settled(result)) as Fix;
  assert.equal(fix.state, 'coarse');
  assert.equal(gpsFields(fix).gpsError, null);
});

test('취소하면 언제든 null 이고 위치 받기가 남지 않는다', async () => {
  const kit = setup();
  const attempt = kit.locate(true);
  await settled(attempt.result);
  assert.equal(kit.watching(), 1);
  attempt.cancel();
  assert.equal(await settled(attempt.result), null);
  assert.equal(kit.watching(), 0);
  // 권한 창이 떠 있는 동안 떠났다 — 나중에 허용해도 위치를 켜지 않는다.
  const answer = deferred<{ granted: boolean; canAskAgain: boolean; coarse: boolean }>();
  let started = 0;
  const locate = createLocator({
    port: { servicesOn: async () => true, permission: () => answer.promise, last: async () => null, current: () => Promise.reject(new Error('none')), watch: () => ((started += 1), () => undefined) },
    wall: () => NOW,
    mono: () => 0,
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
  const left = locate(true);
  await tick();
  left.cancel();
  answer.resolve({ granted: true, canAskAgain: true, coarse: false });
  assert.equal(await settled(left.result), null);
  assert.equal(started, 0);
});

test('오차를 모르면 비워 두고, 틀린 좌표는 쓰지 않는다', () => {
  assert.equal(locationOf(reading(-1))?.accuracy, null);
  assert.equal(locationOf(reading(null))?.accuracy, null);
  assert.equal(locationOf(reading(0))?.accuracy, 0);
  assert.equal(locationOf({ ...reading(5), latitude: 91 }), null);
  assert.equal(locationOf({ ...reading(5), longitude: Number.NaN }), null);
});

test('네이티브 부품은 앞에 떠 있을 때의 위치만 쓴다', () => {
  const native = readFileSync(new URL('../native.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(native, /Background|startLocationUpdates|Geofenc|TaskManager/);
});
