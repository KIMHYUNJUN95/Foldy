import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AppGuestMessage, AppGuestMessageImage } from '../../core/contract';
import { initialPhoto, photoAfterEpoch, photoAfterError, photoSource, threadRows } from '../rows';

function message(id: string, sentAt: string): AppGuestMessage {
  return {
    id,
    direction: 'guest',
    body: id,
    bodyTranslated: null,
    translatedLang: null,
    bodyLang: null,
    sentAt,
    authorName: null,
    attachmentCount: 0,
    images: [],
    outbox: null,
  };
}

function image(patch: Partial<AppGuestMessageImage> = {}): AppGuestMessageImage {
  return { sourceUrl: 'src', thumb: 'thumb', full: 'full', fallback: null, stored: false, unavailable: false, ...patch };
}

test('뒤집힌 목록용 줄 — 최신이 0번이고, 날짜 줄은 그날 가장 옛 메시지 뒤(화면에서는 위)에 온다', () => {
  // 도쿄 날짜: a · b = 1월 1일, c = 1월 2일(UTC 15:30 은 도쿄 다음 날 00:30).
  const rows = threadRows([
    message('a', '2027-01-01T01:00:00Z'),
    message('b', '2027-01-01T02:00:00Z'),
    message('c', '2027-01-01T15:30:00Z'),
  ]);
  assert.deepEqual(
    rows.map((row) => (row.type === 'day' ? `day:${row.ymd}` : row.message.id)),
    ['c', 'day:2027-01-02', 'b', 'a', 'day:2027-01-01'],
  );
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
});

test('메시지가 없으면 줄도 없다', () => {
  assert.deepEqual(threadRows([]), []);
});

test('사진 주소 — 작은 그림 · 큰 그림 · 보관본 실패 뒤의 원래 주소', () => {
  const stored = image({ stored: true, fallback: 'origin' });
  assert.equal(photoSource(stored, initialPhoto(0), 'thumb'), 'thumb');
  assert.equal(photoSource(stored, initialPhoto(0), 'full'), 'full');
  assert.equal(photoSource(stored, { ...initialPhoto(0), stage: 'fallback' }, 'thumb'), 'origin');
  assert.equal(photoSource(stored, { ...initialPhoto(0), stage: 'broken' }, 'thumb'), null);
  assert.equal(photoSource(image({ unavailable: true }), initialPhoto(0), 'thumb'), null);
});

// 저장소(store.imageFailed)와 같은 약속: 같은 사진은 한 번만 다시 읽고, 그다음부터는 포기한다.
function fakeStore() {
  const asked = new Set<string>();
  let calls = 0;
  return {
    ask(sourceUrl: string): 'retrying' | 'gave-up' {
      calls += 1;
      if (asked.has(sourceUrl)) return 'gave-up';
      asked.add(sourceUrl);
      return 'retrying';
    },
    calls: () => calls,
  };
}

test('채널 주소 사진이 안 열리면 — 대화를 한 번 다시 읽고, 새 주소도 안 되면 대체 모양에서 멈춘다', () => {
  const store = fakeStore();
  const photo = image();
  let state = initialPhoto(0);
  state = photoAfterError(state, photo, store.ask);
  assert.equal(state.stage, 'waiting');
  // 다시 읽기가 끝나기 전에는 그대로 기다린다.
  assert.equal(photoAfterEpoch(state, 0), state);
  state = photoAfterEpoch(state, 1);
  assert.equal(state.stage, 'primary');
  state = photoAfterError(state, photo, store.ask);
  assert.equal(state.stage, 'broken');
  // 멈춘 뒤에는 오류가 더 와도 · 다시 읽기가 또 끝나도 다시 묻지 않는다.
  assert.equal(photoAfterError(state, photo, store.ask), state);
  assert.equal(photoAfterEpoch(state, 2), state);
  assert.equal(store.calls(), 2);
});

test('보관본이 안 열리면 원래 주소를 먼저 쓰고, 그것도 안 되면 다시 읽기 → 대체 모양 순서', () => {
  const store = fakeStore();
  const photo = image({ stored: true, fallback: 'origin' });
  let state = initialPhoto(0);
  state = photoAfterError(state, photo, store.ask);
  assert.equal(state.stage, 'fallback');
  assert.equal(store.calls(), 0);
  state = photoAfterError(state, photo, store.ask);
  assert.equal(state.stage, 'waiting');
  state = photoAfterEpoch(state, 1);
  assert.equal(state.stage, 'primary');
  state = photoAfterError(state, photo, store.ask);
  assert.equal(state.stage, 'fallback');
  state = photoAfterError(state, photo, store.ask);
  assert.equal(state.stage, 'broken');
  assert.equal(store.calls(), 2);
});

test('다시 읽기가 실패해 포기했으면(gave-up) 기다리던 사진도 대체 모양으로 간다', () => {
  const photo = image();
  let state = photoAfterError(initialPhoto(0), photo, () => 'retrying');
  assert.equal(state.stage, 'waiting');
  state = photoAfterEpoch(state, 1);
  state = photoAfterError(state, photo, () => 'gave-up');
  assert.equal(state.stage, 'broken');
});
