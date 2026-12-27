import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  BARS,
  HARD_STOP_MS,
  OUT_MS,
  RETURN_AFTER_MS,
  SPRING,
  SPRING_SOFT,
  barPose,
  dayKey,
  isCalmScreen,
  isLoginEntry,
  leaveIn,
  playsOnReturn,
  sample,
  splashKind,
  splashReady,
} from '../splash.ts';

const root = new URL('../../../', import.meta.url);
const css = readFileSync(new URL('../../src/components/mobile/app-splash.css', root), 'utf8');

test('하루 첫 실행 · 로그인 직후만 전체 모션', () => {
  const base = { reduced: false, login: false, today: '2026-12-25', lastDay: '2026-12-25' };
  assert.equal(splashKind(base), 'quick');
  assert.equal(splashKind({ ...base, lastDay: '2026-12-24' }), 'full');
  assert.equal(splashKind({ ...base, lastDay: null }), 'full');
  assert.equal(splashKind({ ...base, login: true }), 'full');
  // 저장소를 못 읽으면 짧은 쪽 — 켤 때마다 긴 모션이 나오지 않게.
  assert.equal(splashKind({ ...base, lastDay: undefined }), 'quick');
  assert.equal(splashKind({ ...base, lastDay: null, login: true, reduced: true }), 'still');
});

test('하루는 기기 날짜다', () => {
  assert.equal(dayKey(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
  assert.equal(dayKey(new Date(2026, 11, 25, 23, 59)), '2026-12-25');
});

test('걷기 — 모이는 동안은 기다리고, 준비가 안 돼도 정한 시간 안에 끝난다', () => {
  assert.equal(leaveIn('full', 0, true), 680);
  assert.equal(leaveIn('quick', 0, true), 250);
  assert.equal(leaveIn('quick', 1000, true), 0);
  assert.equal(leaveIn('still', 0, true), 250);
  for (const kind of ['full', 'quick', 'still'] as const) {
    assert.ok(leaveIn(kind, 0, false) >= 2000);
    assert.ok(leaveIn(kind, 0, false) + OUT_MS <= HARD_STOP_MS);
    assert.equal(leaveIn(kind, 60_000, false), 0);
  }
});

test('준비됨 — 로그인 · 막힘 · 점검 · 오류 화면은 바로, 홈은 첫 화면이 열린 뒤', () => {
  const at = (phase: Parameters<typeof splashReady>[0]['phase'], more = {}) =>
    splashReady({ phase, webStage: 'checking', pageShown: false, outdated: false, ...more });
  assert.equal(at('booting'), false);
  assert.equal(at('loading'), false);
  for (const phase of ['signed-out', 'blocked', 'maintenance', 'unreachable', 'config-error', 'storage-error'] as const) assert.equal(at(phase), true, phase);
  for (const phase of ['ready', 'onboarding'] as const) {
    assert.equal(at(phase), false);
    // 저장된 로그인은 켜자마자 「들어감」 이다 — 그래도 화면이 열릴 때까지 기다린다.
    assert.equal(at(phase, { webStage: 'entered' }), false);
    assert.equal(at(phase, { webStage: 'entered', pageShown: true }), true);
    assert.equal(at(phase, { webStage: 'unreachable' }), true);
    assert.equal(at(phase, { webStage: 'rejected' }), true);
  }
  assert.equal(at('ready', { outdated: true }), true);
});

test('로그인 직후 — 로그인 화면에서 들어갈 때만', () => {
  assert.equal(isLoginEntry('signed-out', 'loading'), true);
  assert.equal(isLoginEntry('signed-out', 'onboarding'), true);
  assert.equal(isLoginEntry('booting', 'loading'), false);
  assert.equal(isLoginEntry('ready', 'loading'), false);
  assert.equal(isLoginEntry('signed-out', 'booting'), false);
});

test('돌아왔을 때 — 30초 넘게 떠났고 방해할 것이 없을 때만', () => {
  const base = { awayMs: RETURN_AFTER_MS, calmBefore: true, calmNow: true, reduced: false };
  assert.equal(playsOnReturn(base), true);
  assert.equal(playsOnReturn({ ...base, awayMs: RETURN_AFTER_MS - 1 }), false);
  assert.equal(playsOnReturn({ ...base, awayMs: null }), false);
  assert.equal(playsOnReturn({ ...base, calmBefore: false }), false);
  assert.equal(playsOnReturn({ ...base, calmNow: false }), false);
  assert.equal(playsOnReturn({ ...base, reduced: true }), false);
  const web = readFileSync(new URL('../../src/lib/entry-replay.ts', root), 'utf8');
  assert.equal(Number(/HIDDEN_MS = ([\d_]+)/.exec(web)?.[1].replaceAll('_', '')), RETURN_AFTER_MS);
});

test('스프링 · 막대 자리는 웹 app-splash.css 와 같다', () => {
  const curve = (name: string) => new RegExp(`--${name}: linear\\(([^)]+)\\)`).exec(css)?.[1].split(',').map(Number);
  assert.deepEqual([...SPRING], curve('sp'));
  assert.deepEqual([...SPRING_SOFT], curve('sps'));
  for (const bar of BARS) {
    const rule = new RegExp(`\\.spl__b${bar.id} \\{([^}]+)\\}`).exec(css)?.[1] ?? '';
    const value = (key: string) => Number.parseFloat(new RegExp(`(?:^|[ ;])${key}: ([-\\d.]+)`).exec(rule)?.[1] ?? 'NaN');
    assert.deepEqual(
      [bar.left, bar.top, bar.width, bar.sx, bar.sy, bar.sz, bar.rx, bar.ry, bar.delay],
      ['left', 'top', 'width', '--sx', '--sy', '--sz', '--rx', '--ry', 'animation-delay'].map(value),
    );
    assert.ok(css.includes(`.spl__b${bar.id} .spl__bar { background: ${bar.color}`));
  }
});

test('막대는 보이지 않다가 날아와 정확히 제자리에 멈춘다', () => {
  assert.equal(sample(SPRING, -1), 0);
  assert.equal(sample(SPRING, 0.0125), 0.017);
  assert.equal(sample(SPRING, 2), 1);
  for (const bar of BARS) {
    assert.equal(barPose(bar, 0).opacity, 0);
    assert.notEqual(barPose(bar, bar.delay).scale, 1);
    assert.deepEqual(barPose(bar, bar.delay + 480), { opacity: 1, x: 0, y: 0, scale: 1, perspective: 700, rotateX: 0, rotateY: 0 });
  }
});

test('도는 막대는 저마다 돌지 않는 상자 안에 있다 — 없으면 iOS 에서 로고 바탕에 파묻혀 잘린다', () => {
  const logo = readFileSync(new URL('src/splash/SplashLogo.tsx', root), 'utf8');
  assert.match(logo, /<View collapsable=\{false\} style=\{StyleSheet\.absoluteFill\}>\s*<Animated\.View style=\{\[styles\.bar, barBox\(bar\), style\]\}>/);
});

test('시스템 시작 화면 — 흰 바탕 가운데 같은 로고, Android 가 자르는 원(지름 192) 안', () => {
  const app = JSON.parse(readFileSync(new URL('app.json', root), 'utf8')).expo;
  const plugin = app.plugins.find((row: unknown) => Array.isArray(row) && row[0] === 'expo-splash-screen');
  assert.deepEqual(plugin[1], { image: './assets/splash.png', imageWidth: 288, resizeMode: 'contain', backgroundColor: '#ffffff' });
  const png = readFileSync(new URL('assets/splash.png', root));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1152, 1152]);
  // 불투명(색 종류 2 = RGB) — 반투명이 남으면 prebuild 가 만든 그림에서 그림자가 회색이 된다.
  assert.equal(png[25], 2);
  assert.ok(!png.includes('tRNS'));
  // 모서리 28 인 110 네모의 가장 먼 점.
  assert.ok(Math.hypot(27, 27) + 28 < 96);
  // 그림과 앱 로고가 같은 막대를 그린다.
  const maker = readFileSync(new URL('../../scripts/dev/generate-app-icons.mjs', root), 'utf8');
  for (const bar of BARS) assert.ok(maker.includes(`<rect x="${bar.left}" y="${bar.top}" width="${bar.width}" height="18" rx="9" fill="${bar.color.toUpperCase()}"/>`), bar.color);
});

test('다시 틀어도 되는 화면 — 하나라도 하던 일이 있으면 아니다', () => {
  const calm = { entered: true, covered: false, webSheet: false, keyboard: false, native: false, tabBarHidden: false, tabBarAway: false, locked: false };
  assert.equal(isCalmScreen(calm), true);
  assert.equal(isCalmScreen({ ...calm, entered: false }), false);
  for (const key of ['covered', 'webSheet', 'keyboard', 'native', 'tabBarHidden', 'tabBarAway', 'locked'] as const) assert.equal(isCalmScreen({ ...calm, [key]: true }), false, key);
});
