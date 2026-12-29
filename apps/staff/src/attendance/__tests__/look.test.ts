import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ICONS, shapesOf, type IconName } from '../icons.ts';
import { AMBER, FONT_HEIGHT, FROM_HSL, RING, SMEAR, TEXT_PAIRS, leading, look, size, tight } from '../look.ts';

const web = (path: string) => readFileSync(new URL(`../../../../../src/${path}`, import.meta.url), 'utf8');
const css = web('components/attendance/attendance.css').toLowerCase();
const globals = web('app/globals.css').toLowerCase();
const icons = web('components/attendance/att-icons.tsx');
const home = web('components/attendance/attendance-home.tsx');

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const hslToHex = (text: string) => {
  const [h, s, l] = (text.match(/[\d.]+/g) ?? []).map(Number).map((value, index) => (index === 0 ? value : value / 100));
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
};

test('색은 모두 웹 CSS 에 있는 값이다', () => {
  const missing = Object.entries(look).filter(([, color]) => !css.includes(color) && !globals.includes(color) && !home.toLowerCase().includes(color));
  assert.deepEqual(missing, []);
  for (const [hex, text] of [...Object.values(FROM_HSL), ...AMBER]) {
    assert.ok(css.includes(text) || icons.includes(text), text);
    assert.equal(hslToHex(text), hex);
  }
});

test('글자와 바탕의 대비', () => {
  const low = TEXT_PAIRS.filter(([ink, paper]) => contrast(ink, paper) < 4.5).map(([ink, paper]) => `${ink} on ${paper} ${contrast(ink, paper).toFixed(2)}`);
  assert.deepEqual(low, []);
});

test('치수가 웹과 같다', () => {
  assert.ok(home.includes(`const RADIUS = ${RING.radius};`) && home.includes(`<svg width="${RING.size}"`));
  const has = (rule: string) => assert.ok(css.includes(rule), rule);
  has(`.att.att--home .clockbtn, .att.att--home .breakbtn { height: ${size.button}px; }`);
  has(`.att.att--home .entryrow__ic { width: ${size.tile}px; height: ${size.tile}px; border-radius: 10px;`);
  has(`min-height: ${size.logRow}px; font-size: 16px;`);
  for (const value of [size.foldMax, size.tabletMax]) has(`max-width: ${value}px`);
  assert.match(css, new RegExp(`stroke-width: ${RING.width}(px)?;`));
});

test('아이콘 모양이 웹과 같다', () => {
  for (const name of Object.keys(ICONS) as IconName[]) {
    const block = new RegExp(`\\n  ${name}: \\(([\\s\\S]*?)\\n  \\),`).exec(icons)?.[1];
    assert.ok(block, name);
    const shapes = shapesOf(name);
    assert.equal((block.match(/<(path|rect|circle)/g) ?? []).length, shapes.length, name);
    for (const shape of shapes) {
      const text =
        'd' in shape
          ? `d="${shape.d}"`
          : 'rect' in shape
            ? `x="${shape.rect[0]}" y="${shape.rect[1]}" width="${shape.rect[2]}" height="${shape.rect[3]}" rx="${shape.rect[4]}"`
            : `cx="${shape.circle[0]}" cy="${shape.circle[1]}" r="${shape.circle[2]}"`;
      const line: string | undefined = block.split('\n').find((row) => row.includes(text));
      assert.ok(line, `${name}: ${text}`);
      assert.ok(line.includes(shape.w === null ? 'fill="currentColor"' : `strokeWidth="${shape.w}"`), `${name}: 획 ${shape.w}`);
    }
  }
});

test('급여 눈 · 가림 자국 — 웹처럼 바탕이 없고 옅다', () => {
  const side = readFileSync(new URL('../ui/Side.tsx', import.meta.url), 'utf8');
  assert.ok(css.includes('.att.att--home .eyemini { background: none; }'));
  const eye = /\n {2}eye: \{([^\n]*)\}/.exec(side)?.[1] ?? '';
  assert.ok(eye.includes('width: TOUCH, height: TOUCH') && !eye.includes('backgroundColor'), eye);
  // 웹: 15px 글자 뒤 8px 흐림. 획이 덮는 넓이가 적어 진한 곳도 1/4 쯤이다.
  assert.match(css, /\.entryrow__val\.masked \{\s*color: transparent;\s*text-shadow: 0 0 8px var\(--done\)/);
  assert.ok(SMEAR.amount.opacity <= 0.25 && SMEAR.none.opacity < SMEAR.amount.opacity && SMEAR.spread <= 8);
  // 겹친 선의 진하기가 「숫자 높이(글꼴 0.71배) 띠를 표준편차 4 로 흐린 값」과 같다.
  const half = (15 * 0.71) / 2;
  const bell = (from: number, to: number) => {
    const step = (to - from) / 400;
    return Array.from({ length: 400 }, (_, i) => Math.exp(-((from + (i + 0.5) * step) ** 2) / 32) * step).reduce((a, b) => a + b, 0);
  };
  SMEAR.layers.forEach((thick, index) => {
    const depth = bell(thick / 2 - half, thick / 2 + half) / bell(-half, half);
    assert.ok(Math.abs(depth - (index + 0.5) / SMEAR.layers.length) < 0.01, `${thick}: ${depth}`);
  });
  assert.ok(SMEAR.layers[0] <= SMEAR.height + SMEAR.spread * 2);
  // 금액 글자를 자국에 넘기지 않는다.
  assert.ok(side.includes('<Smear none={month.pay === null} />') && !/textShadow/.test(side));
});

test('세로 자리 — 웹의 줄 높이에서 나온 값', () => {
  const preflight = readFileSync(new URL('../../../../../node_modules/tailwindcss/preflight.css', import.meta.url), 'utf8');
  assert.match(preflight, /html,\s*:host \{\s*line-height: 1\.5;/);
  const last = (selector: string, name: string) => {
    const found = [...css.matchAll(new RegExp(`\\.att\\.att--home ${selector} \\{([^}]*)\\}`, 'g'))].flatMap((rule) => new RegExp(`(?:^|[ ;])${name}: ([\\d.]+)`).exec(rule[1])?.[1] ?? []);
    assert.ok(found.length > 0, `${selector} ${name}`);
    return Number(found.at(-1));
  };
  // 앱의 글자가 차지하는 높이: 줄 높이 + 위아래 여백.
  const box = (style: { lineHeight: number; marginVertical?: number }) => style.lineHeight + 2 * (style.marginVertical ?? 0);
  const [state, big, label] = [leading(last('\\.ring__state', 'font-size')), tight(last('\\.ring__big', 'font-size')), leading(last('\\.ring__lbl', 'font-size'))].map(box);
  const gap = last('\\.ring__center', 'gap');
  const top = (RING.size - (state + big + label + gap * 2)) / 2;
  assert.deepEqual([top + state / 2, top + state + gap + big / 2, top + state + big + gap * 2 + label / 2], [87.25, 121.5, 154.25]);
  // 막기 고리: 숫자 ↔ 설명. 바로가기: 제목 ↔ 설명.
  assert.equal(box(tight(32)) / 2 + gap + label / 2, 31.75);
  assert.equal(box(leading(last('\\.entryrow__t', 'font-size'))) / 2 + last('\\.entryrow__s', 'margin-top') + box(leading(last('\\.entryrow__s', 'font-size'))) / 2, 23.75);
  assert.equal(size.gap, last('\\.att-gap', 'height'));
  // iOS 는 글꼴 높이보다 작은 줄 높이를 가운데로 맞추지 않는다 — 화면 파일에 그런 숫자를 직접 적지 않는다.
  for (const file of ['../AttendanceScreen.tsx', '../ui/Panels.tsx', '../ui/Ring.tsx', '../ui/Side.tsx']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const [text, font, line] of source.matchAll(/fontSize: ([\d.]+), lineHeight: ([\d.]+)/g)) assert.ok(Number(line) >= Number(font) * FONT_HEIGHT - 0.2, `${file} ${text}`);
  }
});

test('단추 아이콘 — 웹에 있는 것만', () => {
  const panels = readFileSync(new URL('../ui/Panels.tsx', import.meta.url), 'utf8');
  const icon = (label: string) => [...panels.matchAll(/<ActionButton kind="(\w+)"( icon="\w+")? label=\{([^}]*)/g)].filter((found) => found[3].startsWith(label)).map((found) => `${found[1]}${found[2] ?? ''}`);
  assert.deepEqual(icon('t.startBreak'), ['soft']);
  assert.deepEqual(icon('t.clockOutDisabled'), ['off icon="logout"']);
  assert.deepEqual(icon('t.clockOut').filter((kind) => !kind.startsWith('off')), ['main', 'soft']);
  assert.deepEqual(icon('t.clockIn'), ['soft', 'main icon="qr"', 'main icon="qr"']);
  assert.match(home, /onClick=\{onStartBreak\} disabled=\{busy\}>\s*\{copy\.startBreak\}/);
  assert.match(home, /clockbtn--out">\s*\{copy\.clockOut\}/);
  assert.ok(home.includes('mode=in" className="breakbtn">{copy.clockIn}<') && home.includes('mode=out" className="breakbtn">{copy.clockOut}<'));
});
