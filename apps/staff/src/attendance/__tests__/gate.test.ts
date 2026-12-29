import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { gateNeedsRead, gateView, isGateDayOver, nextGateTick } from '../gate.ts';
import { parseAttendance, type AttendanceGate } from '../parse.ts';
import { NOW, gate as sample, ok, response } from './fixtures.ts';

const read = (over: Record<string, unknown> = {}): AttendanceGate => {
  const section = parseAttendance(response({ gate: ok({ ...sample, ...over }) }))?.gate;
  assert.ok(section?.status === 'ok');
  return section.data;
};
const start = Date.parse(NOW);
const MINUTE = 60_000;

/** 웹 계산을 그대로 실행한다 — `import` 와 타입만 걷어 낸다. */
async function web() {
  const { stripTypeScriptTypes } = await import('node:module');
  const source = (path: string) => stripTypeScriptTypes(readFileSync(new URL(`../../../../../src/${path}`, import.meta.url), 'utf8')).replace(/^\s*import[^;]*;/gm, '');
  const code = `${source('lib/attendance-first-start.ts')}\n${source('components/attendance/clock-in-gate.ts')}`;
  return (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
    clockInGateView: (gate: unknown, now: number) => unknown;
    nextGateTick: (gate: unknown, now: number) => number;
    isGateDayOver: (gate: unknown, now: number) => boolean;
  };
}

test('웹의 계산과 모든 때에 같다', async () => {
  const from = await web();
  const cases = [{}, { firstShift: { sessionId: 'x', clockInAt: NOW } }, { openMinutes: 0, graceMinutes: 0, startMinutes: 850 }, { startMinutes: 3, openMinutes: 10 }];
  for (const over of cases) {
    const webGate = { ...sample, ...over };
    const mine = read(over);
    for (let minute = -90; minute <= 1500; minute += 0.35) {
      const now = start + Math.round(minute * MINUTE);
      assert.deepEqual(gateView(mine, now), from.clockInGateView(webGate, now), `${JSON.stringify(over)} ${minute}`);
      assert.equal(nextGateTick(mine, now), from.nextGateTick(webGate, now), `tick ${minute}`);
      assert.equal(isGateDayOver(mine, now), from.isGateDayOver(webGate, now));
    }
  }
});

test('잠김 → 초 → 열림 → 늦음 → 날 끝', () => {
  const gate = read();
  const open = start + 10 * MINUTE;
  assert.deepEqual(gateView(gate, start), { phase: 'locked', left: { unit: 'minute', hours: 0, minutes: 10 }, pct: 10 / 60 });
  const last = gateView(gate, open - 59_000);
  assert.deepEqual(last.phase === 'locked' && last.left, { unit: 'second', seconds: 59 });
  assert.deepEqual(gateView(gate, open), { phase: 'open', lateMinutes: 0 });
  // 기준 14:15 · 봐주기 3분 — 14:18 까지는 늦음이 아니다.
  assert.deepEqual(gateView(gate, open + 8 * MINUTE), { phase: 'open', lateMinutes: 0 });
  assert.deepEqual(gateView(gate, open + 9 * MINUTE), { phase: 'open', lateMinutes: 4 });
  assert.deepEqual(gateView(gate, open + 1440 * MINUTE), { phase: 'expired' });
});

test('기준을 다시 받는 때 — 잠긴 채 3분 · 날이 끝나면 1분, 열렸으면 그대로', () => {
  const gate = read();
  assert.equal(gateNeedsRead(gate, start + 2 * MINUTE, 10 * MINUTE), false);
  assert.equal(gateNeedsRead(gate, start + 4 * MINUTE, 4 * MINUTE), true);
  assert.equal(gateNeedsRead(gate, start + 4 * MINUTE, MINUTE), false);
  assert.equal(gateNeedsRead(gate, start + 30 * MINUTE, 30 * MINUTE), false);
  assert.equal(gateNeedsRead(gate, start + 1500 * MINUTE, MINUTE), true);
  assert.equal(gateNeedsRead(gate, start + 1500 * MINUTE, 30_000), false);
});
