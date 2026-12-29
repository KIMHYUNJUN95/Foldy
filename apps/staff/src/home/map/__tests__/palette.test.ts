import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DARKER_THAN_WEB, TEXT_PAIRS, map } from '../palette';

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test('글자와 바탕의 대비가 4.5:1 이상이다', () => {
  for (const [ink, paper] of TEXT_PAIRS) assert.ok(contrast(ink, paper) >= 4.5, `${ink} on ${paper}: ${contrast(ink, paper).toFixed(2)}`);
});

test('색은 웹 CSS 에 있는 값이다 — 대비 때문에 어둡게 한 둘만 다르다', () => {
  const css = readFileSync(new URL('../../../../../../src/components/admin/dashboard-building-map.css', import.meta.url), 'utf8').toLowerCase();
  const own = Object.entries(map).filter(([, color]) => !css.includes(color.toLowerCase()));
  assert.deepEqual(own.map(([name]) => name).sort(), Object.keys(DARKER_THAN_WEB).sort());
  for (const web of Object.values(DARKER_THAN_WEB)) assert.ok(css.includes(web), web);
});
