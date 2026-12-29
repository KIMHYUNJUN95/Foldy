import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createNoticeDismiss } from '../noticeDismiss';

const notice = (id: string, updatedAt = '1') => ({ id, updatedAt });

function disk(saved: string | null = null) {
  const box = { saved, writes: 0 };
  return { box, load: () => box.saved, save: (text: string) => ((box.saved = text), void (box.writes += 1)) };
}

test('닫은 안내는 앱을 다시 켜도 안 보이고, 고친 안내는 다시 보인다', () => {
  const d = disk();
  createNoticeDismiss(d).dismiss(notice('a'));
  const again = createNoticeDismiss(d);
  assert.deepEqual(again.visible([notice('a'), notice('b')], again.getState()), [notice('b')]);
  assert.deepEqual(again.visible([notice('a', '2')], again.getState()), [notice('a', '2')]);
});

test('닫으면 듣는 곳에 알린다. 저장이 막혀도 이번 실행 동안은 닫혀 있다', () => {
  const store = createNoticeDismiss({
    load: () => {
      throw new Error('no');
    },
    save: () => {
      throw new Error('no');
    },
  });
  let told = 0;
  store.subscribe(() => (told += 1));
  store.dismiss(notice('a'));
  assert.equal(told, 1);
  assert.deepEqual(store.visible([notice('a')], store.getState()), []);
});

test('내려간 안내의 기록은 지운다. 지울 것이 없으면 쓰지 않는다', () => {
  const d = disk();
  const store = createNoticeDismiss(d);
  store.dismiss(notice('a'));
  store.dismiss(notice('b'));
  store.keepOnly([notice('b'), notice('c')]);
  assert.equal(d.box.saved, 'b.1');
  const { writes } = d.box;
  store.keepOnly([notice('b')]);
  assert.equal(d.box.writes, writes);
});
