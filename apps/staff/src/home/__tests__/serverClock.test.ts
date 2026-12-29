import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createServerClock } from '../serverClock';

const SERVER = Date.parse('2026-12-28T00:00:00.000Z');

/** `skew` = 기기 시계 − 서버 시계. */
function setup({ monoCountsSleep, skew = 0 }: { monoCountsSleep: boolean; skew?: number }) {
  let mono = 500;
  let wall = SERVER + skew;
  let real = SERVER;
  const clock = createServerClock({ mono: () => mono, wall: () => wall, monoCountsSleep });
  const pass = (ms: number) => {
    mono += ms;
    wall += ms;
    real += ms;
  };
  return {
    clock,
    pass,
    real: () => real,
    /** 기기가 잔다 — Android 의 단조 시계는 그동안 멈춘다. */
    sleep(ms: number) {
      if (monoCountsSleep) mono += ms;
      wall += ms;
      real += ms;
    },
    setWall: (ms: number) => void (wall += ms),
    /** 서버가 `before` 뒤에 시각을 적고, `after` 뒤에 받는다. */
    read(before: number, after: number) {
      const sent = clock.device();
      pass(before);
      const at = real;
      pass(after);
      clock.sync(sent, at);
    },
    error: () => clock.now() - real,
  };
}

test('응답이 늦어도 어긋남은 걸린 시간의 절반까지, 빠른 응답이 오면 그 범위로 좁힌다', () => {
  const s = setup({ monoCountsSleep: true, skew: 3_600_000 });
  s.read(0, 4_000);
  assert.ok(Math.abs(s.error()) <= 2_000);
  s.read(50, 50);
  assert.ok(Math.abs(s.error()) <= 100);
});

test('다시 읽어도 앞의 보정이 범위 안이면 그대로 — 경과 시간이 뒤로 가지 않는다', () => {
  const s = setup({ monoCountsSleep: true });
  s.read(50, 50);
  const before = s.error();
  for (const [a, b] of [[3_000, 100], [100, 3_000], [80, 80]]) {
    s.read(a, b);
    assert.equal(s.error(), before);
  }
});

test('보는 중에 기기 시계를 바꿔도 흔들리지 않는다', () => {
  const s = setup({ monoCountsSleep: false });
  s.read(0, 0);
  s.setWall(-7_200_000);
  s.pass(1_000);
  assert.equal(s.error(), 0);
});

test('기기가 잔 뒤 다시 읽지 못해도(오프라인) 잔 시간을 센다', () => {
  for (const monoCountsSleep of [true, false]) {
    const s = setup({ monoCountsSleep });
    s.read(0, 0);
    s.clock.paused();
    s.clock.paused();
    s.pass(1_000);
    s.sleep(8 * 3_600_000);
    s.clock.resumed();
    s.clock.resumed();
    assert.equal(s.error(), 0);
    s.pass(5_000);
    assert.equal(s.error(), 0);
  }
});

test('뒤에 있는 동안 기기 시계를 뒤로 돌려도 시간이 거꾸로 가지 않는다', () => {
  for (const monoCountsSleep of [true, false]) {
    const s = setup({ monoCountsSleep });
    s.read(0, 0);
    s.clock.paused();
    s.pass(60_000);
    s.setWall(-3_600_000);
    s.clock.resumed();
    assert.equal(s.error(), 0);
  }
});

test('시각을 못 읽은 응답은 보정을 바꾸지 않는다. 한 번도 못 읽었으면 기기 시계다', () => {
  const s = setup({ monoCountsSleep: true, skew: 1_000 });
  s.clock.sync(s.clock.device(), Number.NaN);
  assert.equal(s.error(), 1_000);
});

test('뒤에 있는 동안 답이 와도 잔 시간을 두 번 세지 않는다 — 보정값이 있으면 그대로, 첫 답이면 그때까지 잔 시간을 먼저 센다', () => {
  for (const monoCountsSleep of [true, false]) {
    for (const skew of [0, 86_400_000]) {
      for (const first of [false, true]) {
        const s = setup({ monoCountsSleep, skew });
        if (!first) s.read(0, 0);
        const sent = s.clock.device();
        s.pass(100);
        s.clock.paused();
        s.sleep(3_600_000);
        const at = s.real();
        s.pass(100);
        s.clock.sync(sent, at);
        s.sleep(3_600_000);
        s.clock.resumed();
        // 첫 답은 서버가 언제 적었는지를 답이 걸린 시간(잔 시간 포함) 안에서만 안다. 기기 시계가 그 안이면 믿고, 벗어났으면 가까운 끝이라
        // 어긋남이 걸린 시간을 넘지 않는다 — 하루 틀린 기기 시계를 그대로 쓰는 것보다 낫다.
        const limit = first && skew ? 3_600_200 : 0;
        assert.ok(Math.abs(s.error()) <= limit, JSON.stringify({ monoCountsSleep, skew, first, error: s.error() }));
      }
    }
  }
});
