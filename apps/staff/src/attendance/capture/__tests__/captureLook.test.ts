import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { FRAME, SPARKS, SPRING, SPRING_BOUNCE, TIMING, done, frameSize, result, sampled, scan } from '../captureLook.ts';

const web = (path: string) => readFileSync(new URL(`../../../../../../src/components/attendance/${path}`, import.meta.url), 'utf8');
const css = web('attendance.css');
const cind = web('clock-done.css');
const page = web('attendance-capture.tsx');
const app = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const squash = (text: string) => text.toLowerCase().replace(/\s+/g, '');
/** 선택자 하나의 규칙 글. */
const rule = (source: string, selector: string) => {
  const at = source.indexOf(`${selector} {`);
  assert.ok(at >= 0, selector);
  return source.slice(at, source.indexOf('}', at));
};

test('촬영 화면의 색 · 치수가 웹과 같다', () => {
  const capture = squash(css.split('\n').filter((line) => /\.cap[wr]/.test(line)).join('\n') + css.slice(css.indexOf('.capw__frame {'), css.indexOf('.capw__c {')));
  for (const [key, color] of Object.entries(scan)) assert.ok(capture.includes(squash(color)), key);
  assert.ok(rule(css, '.att.capw').includes('--capw-s') || css.includes(`--capw-s: ${FRAME.phone}px`));
  assert.ok(css.includes(`@media (min-width: 600px) { .att.capw { --capw-s: ${FRAME.wide}px; } }`));
  assert.ok(rule(css, '.att.capw .capw__frame').includes(`border-radius: ${FRAME.radius}px`));
  const corner = rule(css, '.att.capw .capw__c');
  assert.ok(corner.includes(`width: ${FRAME.corner}px; height: ${FRAME.corner}px`));
  const top = rule(css, '.att.capw .capw__c.tl');
  assert.ok(top.includes(`border-top-width: ${FRAME.cornerWidth}px`) && top.includes(`border-top-left-radius: ${FRAME.cornerRadius}px`) && top.includes(`--tx: -${FRAME.breathe}px`));
  assert.ok(rule(css, '.att.capw .capw__frame.is-locked').includes(`scale(${String(FRAME.locked).slice(1)})`));
  assert.ok(css.includes(`66vw) - ${FRAME.lineTravelInset}px`));
  assert.equal(frameSize(390, 844), 250);
  assert.equal(frameSize(360, 740), 360 * 0.66);
  assert.equal(frameSize(820, 1180), 280);
  assert.ok(frameSize(844, 390) < 150);
});

test('결과 시트의 색이 웹과 같다', () => {
  for (const [tone, { fill, ink }] of Object.entries(result.tone)) assert.ok(rule(css, `.att .capr__ic.is-${tone}`).includes(`background: ${fill}; color: ${ink}`), tone);
  assert.ok(rule(css, '.att .capr__t').includes(result.title));
  assert.ok(rule(css, '.att .capr__s').includes(result.text));
  assert.ok(rule(css, '.att .capw-btn').includes(`height: 50px`) && rule(css, '.att .capw-btn').includes(result.primary));
  assert.ok(css.includes(`.capw__link--pri { color: ${result.strongLink};`));
});

test('완료 화면의 색 · 차례 · 스프링이 웹과 같다', () => {
  for (const [key, value] of Object.entries(done)) assert.ok(cind.includes(typeof value === 'number' ? `font-size: ${value}px` : value), key);
  const has = (selector: string, [delay, duration]: readonly [number, number]) => assert.match(rule(cind, selector), new RegExp(`${duration}ms [^;]*?${delay}ms`), selector);
  has('.cind', TIMING.open);
  has('.cind__dot', TIMING.dot);
  has('.cind__ring', TIMING.ring);
  has('.cind__spk i', TIMING.spark);
  has('.cind__dot path', TIMING.check);
  has('.cind__ln > span', TIMING.line1);
  has('.cind__nm path', TIMING.underline);
  has('.cind__btn', TIMING.button);
  has('.cind__meta', TIMING.meta);
  has('.cind__bar i', TIMING.bar);
  has('.cind__start', TIMING.start);
  has('.cind__start::after', TIMING.startRing);
  assert.ok(cind.includes(`.cind__d2 > span { animation-delay: ${TIMING.line2[0]}ms`) && cind.includes(`.cind__d3 > span { animation-delay: ${TIMING.line3[0]}ms`));
  assert.ok(page.includes(`(first ? ${TIMING.digitsFirst[0]} : ${TIMING.digits[0]}) + i * ${TIMING.digitStep}`));
  const table = (name: string) => (new RegExp(`${name}: linear\\(([^)]*)\\)`).exec(cind)?.[1] ?? '').split(',').map(Number);
  assert.deepEqual(SPRING, table('--sp'));
  assert.deepEqual(SPRING_BOUNCE, table('--spb'));
  assert.equal(sampled(SPRING, 0), 0);
  assert.equal(sampled(SPRING, 1), 1);
  assert.ok(Math.abs(sampled(SPRING, 0.0125) - 0.017) < 1e-9);
  assert.equal(SPARKS.length, 12);
  assert.ok(page.includes('-90 + (i - 5.5) * 14') && page.includes('70 + ((i * 37) % 5) * 14') && page.includes('(i % 4) * 30'));
  assert.deepEqual(SPARKS.map(({ size }, index) => (size === 6 ? index + 1 : 0)).filter(Boolean), [3, 6, 9, 12]);
});

test('그림의 선이 웹과 같다', () => {
  const sheet = app('ui/ResultSheet.tsx');
  const clock = app('ui/ClockDone.tsx');
  for (const [source, d] of [[sheet, 'M12 7v6M12 17h.01'], [sheet, 'M8 11V8a4 4 0 0 1 8 0v3'], [sheet, 'M5 12l5 5 9-10'], [clock, 'M5 12.5l4.5 4.5L19 7.5'], [clock, 'M2 7 C 30 3, 60 3, 98 6'], [app('ui/CaptureScreen.tsx'), 'M6 6l12 12M18 6L6 18']]) {
    assert.ok(source.includes(d) && page.includes(d), d);
  }
});

test('카메라 · 위치 부품을 부르는 곳은 정해진 파일뿐이고, 개발용 입력은 개발 빌드에만', () => {
  const files = readdirSync(new URL('..', import.meta.url), { recursive: true }).map(String).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'));
  const users = (name: string) => files.filter((file) => app(file).includes(`from '${name}'`)).sort();
  assert.deepEqual(users('expo-camera'), ['native.ts', 'ui/Scanner.tsx']);
  assert.deepEqual(users('expo-location'), ['native.ts']);
  const screen = app('ui/CaptureScreen.tsx');
  assert.match(screen, /if \(__DEV__\) \{[^}]*require\('\.\/DevScan'\)/);
  assert.doesNotMatch(screen, /from '\.\/DevScan'/);
  assert.match(screen, /\{live \? <Scanner /);
});
