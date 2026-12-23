import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { PROMPT_DISMISS_PREFIXES, promptResetScript } from '../promptReset.ts';

const WEB = new URL('../../../../../src/', import.meta.url);

function browser(initial: Record<string, string>) {
  const data = new Map(Object.entries(initial));
  const localStorage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const window = { localStorage };
  return { data, open: (launch: string) => vm.runInNewContext(promptResetScript(launch), { window }) };
}

const NAME = 'foldy.identityPrompt.dismissed:u1:o1';
const CARD = 'foldy.idCardPrompt.dismissed:u1:o1';

test('앱을 새로 켜면 첫 문서에서 안내 「나중에」만 지운다 — 다른 저장 값은 그대로', () => {
  const b = browser({ [NAME]: '1', keep: 'x', [CARD]: '1', 'foldy.identityPrompt.other': 'y', [`${CARD}2`]: '1' });
  b.open('run1');
  assert.deepEqual([...b.data.keys()].filter((k) => k !== 'foldy.app.launch').sort(), ['foldy.identityPrompt.other', 'keep']);
});

test('같은 실행에서는 탭을 새로 열거나 문서를 다시 읽어도 지우지 않는다 — 다음 실행에서 지운다', () => {
  const b = browser({});
  b.open('run1');
  b.data.set(NAME, '1');
  b.open('run1');
  b.open('run1');
  assert.equal(b.data.get(NAME), '1');
  b.open('run2');
  assert.equal(b.data.has(NAME), false);
});

test('저장소를 못 쓰면 조용히 지나간다', () => {
  assert.doesNotThrow(() => vm.runInNewContext(promptResetScript('run1'), { window: {} }));
});

test('웹이 쓰는 키와 접두사가 같다', async () => {
  const prompt = readFileSync(new URL('components/identity/identity-fill-prompt.tsx', WEB), 'utf8');
  const keys = [...prompt.matchAll(/^const \w*KEY = "([^"]+)";$/gm)].map((m) => m[1]);
  assert.ok(prompt.includes('staffPromptDismissSlot('));
  const { staffPromptDismissSlot } = (await import(new URL('lib/staff-app.ts', WEB).href)) as {
    staffPromptDismissSlot: (key: string, app: boolean, who: object) => { key: string; storage: string };
  };
  const slots = keys.map((key) => staffPromptDismissSlot(key, true, { organizationId: 'o1', userId: 'u1' }));
  assert.equal(slots.length, PROMPT_DISMISS_PREFIXES.length);
  slots.forEach((slot, i) => {
    assert.equal(slot.storage, 'local');
    assert.equal(slot.key, `${PROMPT_DISMISS_PREFIXES[i]}u1:o1`);
  });
});
