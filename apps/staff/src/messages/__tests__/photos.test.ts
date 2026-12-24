import assert from 'node:assert/strict';
import test from 'node:test';

import { createPhotos, onAbort, photoGate, resizeFor, type PhotosDeps, type PreparedPhoto } from '../photos.ts';
import type { SlotsOutcome } from '../write.ts';
import { ID } from './fixtures.ts';

const C = ID(1);
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function harness(extra: Partial<PhotosDeps> = {}) {
  const discarded: string[] = [];
  const slotCalls: { conversationId: string; mimes: string[] }[] = [];
  const uploads: { path: string; uri: string; token: string; resolve: (ok: boolean) => void; progress: (value: number) => void; signal: AbortSignal }[] = [];
  const prepared = new Map<string, PreparedPhoto | 'hang'>();
  const hanging: ((value: PreparedPhoto) => void)[] = [];
  let slotSeq = 0;
  let ids = 0;
  let slotsAnswer: 'ok' | 'failed' | 'dropped' | 'hang' = 'ok';
  const slotGates: (() => void)[] = [];
  const deps: PhotosDeps = {
    prepare: (source) => {
      const answer = prepared.get(source.uri);
      if (answer === 'hang') return new Promise((resolve) => hanging.push(resolve));
      return Promise.resolve(answer ?? { ok: true, uri: `${source.uri}.jpg`, bytes: 1000, width: 100, height: 80 });
    },
    slots: async (conversationId, mimes): Promise<SlotsOutcome> => {
      slotCalls.push({ conversationId, mimes: [...mimes] });
      if (slotsAnswer === 'failed') return { kind: 'failed', code: 'offline', retryAfterSeconds: null };
      if (slotsAnswer === 'dropped') return { kind: 'dropped' };
      if (slotsAnswer === 'hang') await new Promise<void>((resolve) => slotGates.push(resolve));
      slotSeq += 1;
      return {
        kind: 'ok',
        data: {
          ok: true,
          uploadId: `u${slotSeq}`,
          bucket: 'b',
          maxBytes: 3_145_728,
          uploads: mimes.map((_mime, i) => ({ path: `u${slotSeq}/${i}.jpg`, token: `t${slotSeq}-${i}`, mime: 'image/jpeg' as const })),
        },
      };
    },
    upload: (slot, uri, onProgress, signal) =>
      new Promise<boolean>((resolve) => {
        uploads.push({ path: slot.path, uri, token: slot.token, resolve, progress: onProgress, signal });
        signal.addEventListener('abort', () => resolve(false));
      }),
    discard: (uri) => void discarded.push(uri),
    newId: () => `p${(ids += 1)}`,
    ...extra,
  };
  const photos = createPhotos(deps);
  photos.open(C);
  return {
    photos,
    discarded,
    slotCalls,
    uploads,
    prepared,
    releasePrepare: (value: PreparedPhoto) => hanging.shift()?.(value),
    setSlots: (value: typeof slotsAnswer) => (slotsAnswer = value),
    releaseSlots: () => slotGates.shift()?.(),
    view: () => photos.getState().items.map((item) => `${item.id}:${item.status}:${item.path ?? '-'}`),
  };
}

const src = (...names: string[]) => names.map((name) => ({ uri: `file:///pick/${name}` }));

test('고른 사진은 줄여서(원본은 지우고) 한 묶음으로 자리를 받아 올린다 — 고른 순서 그대로', async () => {
  const h = harness();
  assert.equal(await h.photos.add(src('a', 'b')), null);
  await tick();
  assert.deepEqual(h.discarded, ['file:///pick/a', 'file:///pick/b'], '위치 정보가 든 원본은 줄인 뒤 바로 지운다');
  assert.deepEqual(h.slotCalls, [{ conversationId: C, mimes: ['image/jpeg', 'image/jpeg'] }]);
  assert.deepEqual(h.view(), ['p1:uploading:-', 'p2:uploading:-']);
  assert.deepEqual(
    h.uploads.map((upload) => upload.uri),
    ['file:///pick/a.jpg', 'file:///pick/b.jpg'],
    '원본이 아니라 줄인 파일을 올린다',
  );
  h.uploads[1].resolve(true);
  h.uploads[0].resolve(true);
  await tick();
  assert.deepEqual(h.view(), ['p1:ready:u1/0.jpg', 'p2:ready:u1/1.jpg']);
  assert.equal(photoGate(h.photos.getState()), 'ready');
});

test('올리는 진행을 장마다 알려 준다', async () => {
  const h = harness();
  await h.photos.add(src('a'));
  await tick();
  h.uploads[0].progress(0.4);
  assert.equal(h.photos.getState().items[0].progress, 0.4);
  assert.equal(photoGate(h.photos.getState()), 'busy');
});

test('5장까지만 — 넘치면 들어갈 만큼만 넣고 알린다', async () => {
  const h = harness();
  await h.photos.add(src('a', 'b', 'c', 'd'));
  assert.equal(await h.photos.add(src('e', 'f', 'g')), 'max');
  await tick();
  assert.equal(h.photos.getState().items.length, 5);
  assert.equal(await h.photos.add(src('h')), 'max');
  assert.equal(h.photos.getState().items.length, 5);
  assert.ok(h.discarded.includes('file:///pick/f') && h.discarded.includes('file:///pick/h'), '안 넣은 원본도 지운다');
});

test('일부만 실패하면 그 장만 실패 — 다시 올리기는 새 자리를 받아 그 장만 올린다', async () => {
  const h = harness();
  await h.photos.add(src('a', 'b', 'c'));
  await tick();
  h.uploads[0].resolve(true);
  h.uploads[1].resolve(false);
  h.uploads[2].resolve(true);
  await tick();
  assert.deepEqual(h.view(), ['p1:ready:u1/0.jpg', 'p2:failed:-', 'p3:ready:u1/2.jpg']);
  assert.equal(photoGate(h.photos.getState()), 'failed');
  h.photos.retry('p2');
  await tick();
  assert.deepEqual(h.slotCalls[1], { conversationId: C, mimes: ['image/jpeg'] });
  assert.equal(h.uploads.length, 4, '성공한 장은 다시 올리지 않는다');
  h.uploads[3].resolve(true);
  await tick();
  assert.deepEqual(h.view(), ['p1:ready:u1/0.jpg', 'p2:ready:u2/0.jpg', 'p3:ready:u1/2.jpg']);
  assert.deepEqual(h.photos.ready(), [
    { id: 'p1', path: 'u1/0.jpg' },
    { id: 'p2', path: 'u2/0.jpg' },
    { id: 'p3', path: 'u1/2.jpg' },
  ]);
});

test('자리 받기가 실패하면 모두 실패로 두고 스스로 되풀이하지 않는다', async () => {
  const h = harness();
  h.setSlots('failed');
  await h.photos.add(src('a', 'b'));
  await tick();
  assert.deepEqual(h.view(), ['p1:failed:-', 'p2:failed:-']);
  assert.equal(h.slotCalls.length, 1);
  assert.equal(h.uploads.length, 0);
});

test('너무 큰 사진 · 못 여는 사진은 넣지 않고 알린다(원본은 지운다)', async () => {
  const h = harness();
  h.prepared.set('file:///pick/big', { ok: false, reason: 'too_large' });
  h.prepared.set('file:///pick/bad', { ok: false, reason: 'unreadable' });
  assert.equal(await h.photos.add(src('big', 'a')), 'too_large');
  assert.equal(await h.photos.add(src('bad')), 'unreadable');
  await tick();
  assert.deepEqual(h.view(), ['p1:uploading:-']);
  assert.ok(h.discarded.includes('file:///pick/big') && h.discarded.includes('file:///pick/bad'));
});

test('올리는 중에 빼면 올림을 끊고 임시 파일을 지운다 — 늦게 끝나도 되살아나지 않는다', async () => {
  const h = harness();
  await h.photos.add(src('a', 'b'));
  await tick();
  h.photos.remove('p1');
  assert.equal(h.uploads[0].signal.aborted, true);
  assert.ok(h.discarded.includes('file:///pick/a.jpg'));
  h.uploads[0].resolve(true);
  h.uploads[1].resolve(true);
  await tick();
  assert.deepEqual(h.view(), ['p2:ready:u1/1.jpg']);
});

test('보낸 사진만 빼고 임시 파일을 지운다', async () => {
  const h = harness();
  await h.photos.add(src('a', 'b'));
  await tick();
  h.uploads[0].resolve(true);
  h.uploads[1].resolve(true);
  await tick();
  h.photos.sent(['p1']);
  assert.deepEqual(h.view(), ['p2:ready:u1/1.jpg']);
  assert.ok(h.discarded.includes('file:///pick/a.jpg') && !h.discarded.includes('file:///pick/b.jpg'));
});

test('대화를 바꾸면 붙여 둔 사진을 버리고(끊고 · 지우고) 알린다', async () => {
  const h = harness();
  await h.photos.add(src('a'));
  await tick();
  assert.equal(h.photos.open(ID(2)), true);
  assert.equal(h.uploads[0].signal.aborted, true);
  assert.deepEqual(h.photos.getState().items, []);
  assert.ok(h.discarded.includes('file:///pick/a.jpg'));
  assert.equal(h.photos.open(ID(2)), false, '같은 대화를 다시 열면 그대로');
  assert.equal(h.photos.open(null), false, '사진이 없었으면 알리지 않는다');
});

test('줄이는 사이 대화를 떠나면 늦게 나온 파일은 지우고 올리지 않는다', async () => {
  const h = harness();
  h.prepared.set('file:///pick/a', 'hang');
  const adding = h.photos.add(src('a'));
  assert.equal(h.photos.getState().preparing, 1);
  assert.equal(photoGate(h.photos.getState()), 'busy');
  h.photos.drop();
  h.releasePrepare({ ok: true, uri: 'file:///pick/a.jpg', bytes: 10, width: 1, height: 1 });
  await adding;
  await tick();
  assert.deepEqual(h.photos.getState(), { conversationId: null, items: [], preparing: 0 });
  assert.ok(h.discarded.includes('file:///pick/a.jpg') && h.discarded.includes('file:///pick/a'));
  assert.equal(h.slotCalls.length, 0);
});

test('자리를 받는 사이 회사가 바뀌면(dropped) 아무것도 올리지 않는다', async () => {
  const h = harness();
  h.setSlots('dropped');
  await h.photos.add(src('a'));
  await tick();
  assert.equal(h.uploads.length, 0);
});

test('사진이 없으면 보낼 수 있는 상태', () => {
  assert.equal(photoGate({ conversationId: C, items: [], preparing: 0 }), 'ready');
});

test('자리를 받는 사이 대화를 떠나면 늦게 온 자리로 올리지 않는다', async () => {
  const h = harness();
  h.setSlots('hang');
  await h.photos.add(src('a'));
  await tick();
  h.photos.open(ID(2));
  h.releaseSlots();
  await tick();
  assert.equal(h.uploads.length, 0);
  assert.deepEqual(h.photos.getState().items, []);
});

test('줄이는 사이 다른 대화로 가면 늦게 나온 사진이 새 대화에 붙지 않는다', async () => {
  const h = harness();
  h.prepared.set('file:///pick/a', 'hang');
  const adding = h.photos.add(src('a'));
  h.photos.open(ID(2));
  h.releasePrepare({ ok: true, uri: 'file:///pick/a.jpg', bytes: 10, width: 1, height: 1 });
  await adding;
  await tick();
  assert.deepEqual(h.photos.getState(), { conversationId: ID(2), items: [], preparing: 0 });
  assert.equal(h.slotCalls.length, 0);
  assert.ok(h.discarded.includes('file:///pick/a.jpg'));
});

test('여러 장을 줄이는 사이 다른 대화로 가면, 먼저 줄인 장도 새 대화 이름으로 자리를 받지 않는다', async () => {
  const h = harness();
  h.prepared.set('file:///pick/b', 'hang');
  const adding = h.photos.add(src('a', 'b'));
  await tick();
  h.photos.open(ID(2));
  h.releasePrepare({ ok: true, uri: 'file:///pick/b.jpg', bytes: 10, width: 1, height: 1 });
  await adding;
  await tick();
  assert.equal(h.slotCalls.length, 0);
  assert.deepEqual(h.photos.getState(), { conversationId: ID(2), items: [], preparing: 0 });
  assert.ok(h.discarded.includes('file:///pick/a.jpg') && h.discarded.includes('file:///pick/b.jpg'));
});

// ── 결과를 모르는 대화의 사진은 지킨다 ──────────────────────────────────────────────────────────

async function readyPair(h: ReturnType<typeof harness>) {
  await h.photos.add(src('a', 'b'));
  await tick();
  h.uploads[0].resolve(true);
  h.uploads[1].resolve(true);
  await tick();
}

test('지켜야 하는 대화(보내는 중 · 결과 모름)를 떠나면 올린 사진을 버리지 않고, 돌아오면 그대로 돌려준다', async () => {
  const held = new Set([C]);
  const h = harness({ held: (id) => held.has(id) });
  await readyPair(h);
  const before = h.photos.ready();
  assert.equal(h.photos.open(ID(2)), false, '버린 것이 없으니 알리지 않는다');
  assert.deepEqual(h.photos.getState().items, [], '다른 대화에는 보이지 않는다');
  assert.deepEqual(
    h.discarded.filter((uri) => uri.endsWith('.jpg')),
    [],
  );
  h.photos.open(null);
  h.photos.open(C);
  assert.deepEqual(h.photos.ready(), before, '같은 경로 — 같은 키로 다시 보낼 수 있다');
});

test('지키는 대화라도 아직 올리는 중인 장은 끊고 버린다', async () => {
  const h = harness({ held: () => true });
  await h.photos.add(src('a', 'b'));
  await tick();
  h.uploads[0].resolve(true);
  await tick();
  assert.equal(h.photos.open(ID(2)), true);
  assert.equal(h.uploads[1].signal.aborted, true);
  h.photos.open(C);
  assert.deepEqual(h.view(), ['p1:ready:u1/0.jpg']);
});

test('떠나 있는 사이 보내졌으면 맡아 둔 사진을 치운다', async () => {
  const h = harness({ held: () => true });
  await readyPair(h);
  h.photos.open(ID(2));
  h.photos.sent(['p1', 'p2'], C);
  assert.ok(h.discarded.includes('file:///pick/a.jpg') && h.discarded.includes('file:///pick/b.jpg'));
  h.photos.open(C);
  assert.deepEqual(h.photos.getState().items, []);
});

test('다른 대화가 열려 있을 때 온 「보냄」은 지금 대화의 사진을 건드리지 않는다', async () => {
  const h = harness();
  await readyPair(h);
  h.photos.sent(['p1'], ID(2));
  assert.equal(h.photos.getState().items.length, 2);
});

test('회사 바꾸기 · 로그아웃이면 맡아 둔 사진도 모두 지운다', async () => {
  const h = harness({ held: () => true });
  await readyPair(h);
  h.photos.open(ID(2));
  h.photos.drop();
  assert.ok(h.discarded.includes('file:///pick/a.jpg') && h.discarded.includes('file:///pick/b.jpg'));
  h.photos.open(C);
  assert.deepEqual(h.photos.getState().items, []);
});

test('줄이기: 한도보다 큰 사진만 긴 쪽을 맞추고, 작은 사진은 키우지 않는다', () => {
  assert.deepEqual(resizeFor(4000, 3000, 2000), { width: 2000 });
  assert.deepEqual(resizeFor(3000, 4000, 2000), { height: 2000 });
  assert.equal(resizeFor(800, 600, 2000), null);
  assert.equal(resizeFor(2000, 1500, 2000), null);
  // 크기를 모르면 맞추지 않는다 — 부르는 쪽이 먼저 그려서 크기를 알아낸다.
  assert.equal(resizeFor(0, 0, 2000), null);
});

test('올림이 끝나면 끊기 신호에 건 리스너를 푼다 — 이미 끊긴 신호면 바로 부른다', () => {
  const controller = new AbortController();
  let added = 0;
  let removed = 0;
  const add = controller.signal.addEventListener.bind(controller.signal);
  const remove = controller.signal.removeEventListener.bind(controller.signal);
  controller.signal.addEventListener = ((...args: Parameters<typeof add>) => ((added += 1), add(...args))) as typeof add;
  controller.signal.removeEventListener = ((...args: Parameters<typeof remove>) => ((removed += 1), remove(...args))) as typeof remove;
  let calls = 0;
  const unlink = onAbort(controller.signal, () => (calls += 1));
  assert.equal(added, 1);
  unlink();
  assert.equal(removed, 1);
  controller.abort();
  assert.equal(calls, 0, '푼 뒤에는 부르지 않는다');

  const again = new AbortController();
  onAbort(again.signal, () => (calls += 1));
  again.abort();
  assert.equal(calls, 1);
  const done = new AbortController();
  done.abort();
  onAbort(done.signal, () => (calls += 1));
  assert.equal(calls, 2);
});

test('서버가 사진이 없다고 하면 그 장들을 실패로 돌려 다시 올릴 수 있게 한다', async () => {
  const h = harness();
  await readyPair(h);
  h.photos.missing(['p1', 'p2'], C);
  assert.deepEqual(h.view(), ['p1:failed:-', 'p2:failed:-']);
  assert.deepEqual(h.photos.ready(), []);
  const before = h.uploads.length;
  h.photos.retry('p1');
  await tick();
  assert.equal(h.uploads.length, before + 1, '다시 올리기를 누르면 줄인 파일을 다시 올린다');
});

test('떠나 있는 사이 「사진 없음」으로 거절됐으면 맡아 둔 사진을 실패로 돌린다 · 다른 대화의 것은 건드리지 않는다', async () => {
  const h = harness({ held: () => true });
  await readyPair(h);
  h.photos.missing(['p1'], ID(2));
  assert.deepEqual(h.view(), ['p1:ready:u1/0.jpg', 'p2:ready:u1/1.jpg']);
  h.photos.open(ID(2));
  h.photos.missing(['p1'], C);
  h.photos.open(C);
  assert.deepEqual(h.view(), ['p1:failed:-', 'p2:ready:u1/1.jpg']);
});
