import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createPayMask } from '../payMask.ts';

test('급여 가리기 — 기본은 가림, 기기에는 가렸는지만 남고, 떠나면 다시 가린다', () => {
  const written: string[] = [];
  const disk = { load: () => written.at(-1) ?? null, save: (text: string) => void written.push(text) };
  const mask = createPayMask(disk);
  let told = 0;
  mask.subscribe(() => (told += 1));
  assert.equal(mask.getState(), true);
  mask.toggle();
  assert.equal(mask.getState(), false);
  assert.equal(createPayMask(disk).getState(), false);
  mask.reset();
  mask.reset();
  assert.equal(mask.getState(), true);
  assert.deepEqual([written, told], [['shown', 'masked'], 2]);
});

test('저장소가 안 되면 가린다', () => {
  const broken = () => {
    throw new Error('disk');
  };
  const mask = createPayMask({ load: broken, save: broken });
  assert.equal(mask.getState(), true);
  mask.toggle();
  assert.equal(mask.getState(), false);
});
