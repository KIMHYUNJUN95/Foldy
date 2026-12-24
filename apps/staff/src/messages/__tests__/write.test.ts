import assert from 'node:assert/strict';
import test from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api';
import type { AppGuestThread } from '../../core/contract';
import { createWriter, type WriterDeps } from '../write.ts';
import { ID, messageOf, threadOf } from './fixtures.ts';

type Step = ApiResult<unknown> | 'hang';

/** 가짜 서버 — 요청을 적어 두고, 정해 둔 차례대로 답한다. `hang` 은 `release()` 가 풀어 줄 때까지 답하지 않는다. */
function harness(steps: Step[] = [], extra: Partial<WriterDeps> = {}) {
  const seen: ApiRequest[] = [];
  const waiting: ((result: ApiResult<unknown>) => void)[] = [];
  const rereads: string[] = [];
  const failures: string[] = [];
  let epoch = 0;
  let ready = true;
  let keys = 0;
  let thread: AppGuestThread | null = null;
  let afterReread: AppGuestThread | null | undefined;
  const deps: WriterDeps = {
    call: <T>(request: ApiRequest, signal: AbortSignal) => {
      seen.push(request);
      const step = steps.shift() ?? 'hang';
      if (step !== 'hang') return Promise.resolve(step as ApiResult<T>);
      return new Promise<ApiResult<T>>((resolve) => {
        waiting.push(resolve as (result: ApiResult<unknown>) => void);
        signal.addEventListener('abort', () => resolve({ kind: 'aborted' }));
      });
    },
    epoch: () => epoch,
    ready: () => ready,
    newKey: () => `key-${String((keys += 1)).padStart(4, '0')}`,
    sessionFailure: (result) => {
      if (result.kind !== 'error' || (result.errorKey !== 'unauthorized' && result.errorKey !== 'forbidden')) return false;
      failures.push(result.errorKey);
      return true;
    },
    reread: async (id) => {
      rereads.push(id);
      if (afterReread !== undefined) thread = afterReread;
    },
    thread: () => thread,
    ...extra,
  };
  const writer = createWriter(deps);
  return {
    writer,
    seen,
    rereads,
    failures,
    release: (result: ApiResult<unknown>) => waiting.shift()?.(result),
    /** 회사 바꾸기 · 로그아웃 — 저장소가 세대를 올리고 쓰기 쪽을 비운다. */
    leave: () => {
      epoch += 1;
      writer.drop();
    },
    setReady: (value: boolean) => (ready = value),
    setThread: (value: AppGuestThread | null) => (thread = value),
    setAfterReread: (value: AppGuestThread | null) => (afterReread = value),
  };
}

const C = ID(1);
const OK_REPLY: ApiResult<unknown> = { kind: 'ok', data: { ok: true, outboxId: ID(900), duplicate: false, sendEnabled: true, closedHandoffId: null } };
const bodyOf = (request: ApiRequest) => request.body as Record<string, unknown>;
const reply = (text: string, photos: { id: string; path: string }[] = []) => ({ text, body: text, original: null, bodyLang: null, photos });

// ── 답장: 중복 보내기 0 ───────────────────────────────────────────────────────────────────────────

test('답장은 키와 글을 몸통에 싣고 한 번 보낸다', async () => {
  const h = harness([OK_REPLY]);
  h.writer.setDraft(C, 'hello');
  const outcome = await h.writer.send(C, reply('hello'));
  assert.deepEqual(outcome, { kind: 'ok', sendEnabled: true, duplicate: false, rest: '', sentPhotoIds: [] });
  assert.equal(h.seen.length, 1);
  assert.equal(h.seen[0].method, 'POST');
  assert.equal(h.seen[0].path, `guest-messages/conversations/${C}/replies`);
  assert.deepEqual(bodyOf(h.seen[0]), { idempotencyKey: 'key-0001', body: 'hello' });
  assert.equal(h.writer.draft(C), '');
});

test('두 번 눌러도 요청은 하나 — 두 번째는 아무 일도 하지 않는다', async () => {
  const h = harness();
  const first = h.writer.send(C, reply('hello'));
  assert.equal(h.writer.getState().sending[C], true);
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'busy' });
  h.release(OK_REPLY);
  assert.equal((await first).kind, 'ok');
  assert.equal(h.seen.length, 1);
  assert.equal(h.writer.getState().sending[C], undefined);
});

test('응답을 못 받으면 결과 모름 — 대화를 다시 읽고, 같은 글은 같은 키로만 다시 보낸다', async () => {
  const h = harness([{ kind: 'network' }, { kind: 'network' }, { kind: 'ok', data: { ok: true, outboxId: ID(900), duplicate: true, sendEnabled: true, closedHandoffId: null } }]);
  h.writer.setDraft(C, 'hello');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'unknown' });
  assert.deepEqual(h.rereads, [C]);
  assert.equal(h.writer.draft(C), 'hello', '글을 지킨다');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'unknown' });
  const third = await h.writer.send(C, reply('hello'));
  assert.equal(third.kind === 'ok' && third.duplicate, true);
  assert.deepEqual(
    h.seen.map((request) => bodyOf(request).idempotencyKey),
    ['key-0001', 'key-0001', 'key-0001'],
  );
});

test('글을 고치면 새 키, 사진이 달라져도 새 키', async () => {
  const h = harness([{ kind: 'network' }, { kind: 'network' }, { kind: 'network' }, { kind: 'network' }]);
  await h.writer.send(C, reply('hello'));
  await h.writer.send(C, reply('hello!'), { confirmed: true });
  await h.writer.send(C, reply('hello!', [{ id: 'p1', path: 'a/1.jpg' }]), { confirmed: true });
  await h.writer.send(C, reply('hello!', [{ id: 'p1', path: 'a/1.jpg' }]));
  assert.deepEqual(
    h.seen.map((request) => bodyOf(request).idempotencyKey),
    ['key-0001', 'key-0002', 'key-0003', 'key-0003'],
  );
  assert.deepEqual(bodyOf(h.seen[2]).photos, ['a/1.jpg']);
});

test('보낸 뒤에는 같은 글이라도 새 키(다음 답장이다)', async () => {
  const h = harness([OK_REPLY, OK_REPLY]);
  await h.writer.send(C, reply('ok'));
  await h.writer.send(C, reply('ok'));
  assert.deepEqual(
    h.seen.map((request) => bodyOf(request).idempotencyKey),
    ['key-0001', 'key-0002'],
  );
});

test('앱이 뒤로 가서 요청이 끊겨도(시간 초과) 같은 키를 지킨다', async () => {
  const h = harness();
  const first = h.writer.send(C, reply('hello'));
  h.release({ kind: 'network' });
  assert.deepEqual(await first, { kind: 'unknown' });
  void h.writer.send(C, reply('hello'));
  assert.equal(bodyOf(h.seen[1]).idempotencyKey, bodyOf(h.seen[0]).idempotencyKey);
});

test('대화마다 키가 따로다', async () => {
  const h = harness([{ kind: 'network' }, { kind: 'network' }]);
  await h.writer.send(C, reply('hello'));
  await h.writer.send(ID(2), reply('hello'));
  assert.notEqual(bodyOf(h.seen[0]).idempotencyKey, bodyOf(h.seen[1]).idempotencyKey);
});

test('대화를 바꾼 뒤 보내도 앞 대화의 키가 따라오지 않는다 — 돌아오면 앞 대화는 제 키를 그대로 쓴다', async () => {
  const h = harness([{ kind: 'network' }, OK_REPLY, { kind: 'network' }]);
  await h.writer.send(C, reply('hello'));
  await h.writer.send(ID(2), reply('hello'));
  await h.writer.send(C, reply('hello'));
  const [first, other, again] = h.seen.map((request) => bodyOf(request).idempotencyKey);
  assert.notEqual(other, first);
  assert.equal(again, first);
  assert.ok(h.seen[1].path.includes(ID(2)));
});

test('보내는 동안 고친 글은 지우지 않는다', async () => {
  const h = harness();
  h.writer.setDraft(C, 'hello');
  const sending = h.writer.send(C, reply('hello'));
  h.writer.setDraft(C, 'hello and more');
  h.release(OK_REPLY);
  const outcome = await sending;
  assert.equal(outcome.kind === 'ok' && outcome.rest, 'hello and more');
  assert.equal(h.writer.draft(C), 'hello and more');
});

test('번역해서 보낼 때 원문 · 언어를 싣고, 보낸 사진 id 를 돌려준다', async () => {
  const h = harness([OK_REPLY]);
  h.writer.setDraft(C, '안녕하세요');
  const outcome = await h.writer.send(C, { text: '안녕하세요', body: 'Hello', original: '안녕하세요', bodyLang: 'en', photos: [{ id: 'p1', path: 'a/1.jpg' }] });
  assert.deepEqual(bodyOf(h.seen[0]), { idempotencyKey: 'key-0001', body: 'Hello', original: '안녕하세요', bodyLang: 'en', photos: ['a/1.jpg'] });
  assert.deepEqual(outcome, { kind: 'ok', sendEnabled: true, duplicate: false, rest: '', sentPhotoIds: ['p1'] });
});

test('글도 사진도 없으면 보내지 않는다 · 4000자를 넘으면 보내지 않는다', async () => {
  const h = harness();
  assert.deepEqual(await h.writer.send(C, reply('   ')), { kind: 'failed', code: 'empty', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.send(C, reply('가'.repeat(4001))), { kind: 'failed', code: 'too_long', retryAfterSeconds: null });
  // 코드 포인트로 센다 — 이모지 4000개는 보낼 수 있다.
  void h.writer.send(C, reply('😀'.repeat(4000)));
  assert.equal(h.seen.length, 1);
});

// ── 답장: 오류 ──────────────────────────────────────────────────────────────────────────────────

test('409 stale 은 대화를 다시 읽고 글을 지킨다 — 그 키는 버린다', async () => {
  const h = harness([{ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'stale' }, { kind: 'network' }]);
  h.writer.setDraft(C, 'hello');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'failed', code: 'stale', retryAfterSeconds: null });
  assert.deepEqual(h.rereads, [C]);
  assert.equal(h.writer.draft(C), 'hello');
  await h.writer.send(C, reply('hello'));
  assert.equal(bodyOf(h.seen[1]).idempotencyKey, 'key-0002');
});

test('서버가 거절하면 까닭을 주고 글 · 키를 지킨다(받지 않은 답장이다)', async () => {
  const h = harness([{ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'photo_channel' }, { kind: 'network' }]);
  h.writer.setDraft(C, 'hello');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'failed', code: 'photo_channel', retryAfterSeconds: null });
  assert.deepEqual(h.rereads, []);
  await h.writer.send(C, reply('hello'));
  assert.equal(bodyOf(h.seen[1]).idempotencyKey, 'key-0001');
});

test('모르는 까닭은 오류 키로 말한다 · 한도는 기다릴 시간을 준다 · 점검은 따로', async () => {
  const h = harness([
    { kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'something_new' },
    { kind: 'error', errorKey: 'rate_limited', retryAfterSeconds: 30 },
    { kind: 'maintenance' },
  ]);
  assert.deepEqual(await h.writer.send(C, reply('a')), { kind: 'failed', code: 'conflict', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.send(C, reply('a')), { kind: 'failed', code: 'rate_limited', retryAfterSeconds: 30 });
  assert.deepEqual(await h.writer.send(C, reply('a')), { kind: 'failed', code: 'maintenance', retryAfterSeconds: null });
});

// ── 세대: 다른 사람 · 회사로 보내지 않는다 ─────────────────────────────────────────────────────────

test('보내는 중 회사 바꾸기 — 요청을 끊고, 결과를 말하지 않고, 쓰던 글 · 키를 버린다', async () => {
  const h = harness();
  h.writer.setDraft(C, 'hello');
  const sending = h.writer.send(C, reply('hello'));
  h.leave();
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.writer.draft(C), '');
  assert.deepEqual(h.writer.getState().sending, {});
  assert.deepEqual(h.rereads, [], '다른 회사에서 앞 회사의 대화를 다시 읽지 않는다');
  // 새 회사에서 같은 글 — 앞 회사의 키를 쓰지 않는다.
  void h.writer.send(C, reply('hello'));
  assert.equal(bodyOf(h.seen[1]).idempotencyKey, 'key-0002');
});

test('늦게 온 응답은 새 회사의 글을 건드리지 않는다', async () => {
  const h = harness();
  h.writer.setDraft(C, 'hello');
  const sending = h.writer.send(C, reply('hello'));
  h.leave();
  h.writer.setDraft(C, 'hello');
  h.release(OK_REPLY);
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.writer.draft(C), 'hello');
});

test('회사가 준비되지 않았으면(바꾸는 중 · 로그아웃 중) 아예 보내지 않는다', async () => {
  const h = harness();
  h.setReady(false);
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'dropped' });
  assert.deepEqual(await h.writer.note(C, 'memo'), { kind: 'dropped' });
  assert.equal(h.seen.length, 0);
});

test('401 · 403 은 앱 틀에 맡기고 결과를 말하지 않는다', async () => {
  const h = harness([{ kind: 'error', errorKey: 'unauthorized', retryAfterSeconds: null }]);
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'dropped' });
  assert.deepEqual(h.failures, ['unauthorized']);
});

test('갱신하는 사이 사람이 바뀌어 끊긴 요청(aborted)은 다시 보내지 않는다', async () => {
  const h = harness([{ kind: 'aborted' }]);
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'dropped' });
  assert.equal(h.seen.length, 1);
});

// ── 내부 메모 ───────────────────────────────────────────────────────────────────────────────────

test('메모는 한 번만 보낸다 — 두 번 눌러도, 실패해도 스스로 다시 보내지 않는다', async () => {
  const h = harness();
  const first = h.writer.note(C, 'memo');
  assert.deepEqual(await h.writer.note(C, 'memo'), { kind: 'busy' });
  h.release({ kind: 'ok', data: { ok: true } });
  assert.deepEqual(await first, { kind: 'ok' });
  assert.equal(h.seen.length, 1);
  assert.equal(h.seen[0].path, `guest-messages/conversations/${C}/notes`);
  assert.deepEqual(h.seen[0].body, { body: 'memo' });
});

test('메모 결과를 모르면 대화를 다시 읽어 확인한다 — 새 메모가 보이면 저장된 것', async () => {
  const h = harness([{ kind: 'network' }]);
  h.setThread(threadOf(1, { messages: [messageOf(1, { direction: 'internal', body: 'memo' })] }));
  h.setAfterReread(threadOf(1, { messages: [messageOf(1, { direction: 'internal', body: 'memo' }), messageOf(2, { direction: 'internal', body: 'memo' })] }));
  assert.deepEqual(await h.writer.note(C, 'memo'), { kind: 'ok' });
  assert.deepEqual(h.rereads, [C]);
  assert.equal(h.seen.length, 1);
});

test('메모 결과를 모르고 다시 읽어도 안 보이면 결과 모름(다시 보내지 않는다)', async () => {
  const h = harness([{ kind: 'network' }]);
  h.setThread(threadOf(1, { messages: [messageOf(1, { direction: 'internal', body: 'memo' })] }));
  h.setAfterReread(threadOf(1, { messages: [messageOf(1, { direction: 'internal', body: 'memo' })] }));
  assert.deepEqual(await h.writer.note(C, 'memo'), { kind: 'unknown' });
  assert.equal(h.seen.length, 1);
});

test('메모가 2000자를 넘으면 보내지 않는다', async () => {
  const h = harness();
  assert.deepEqual(await h.writer.note(C, '가'.repeat(2001)), { kind: 'failed', code: 'too_long', retryAfterSeconds: null });
  assert.equal(h.seen.length, 0);
});

// ── 다시 보내기 ─────────────────────────────────────────────────────────────────────────────────

test('다시 보내기는 한 번만 — 결과 모름인 줄은 확인을 받았을 때만 confirmUncertain', async () => {
  const h = harness([
    { kind: 'ok', data: { ok: true } },
    { kind: 'ok', data: { ok: true } },
  ]);
  assert.deepEqual(await h.writer.retry(C, ID(900), false), { kind: 'ok' });
  assert.equal(h.seen[0].path, `guest-messages/outbox/${ID(900)}/retry`);
  assert.deepEqual(h.seen[0].body, {});
  await h.writer.retry(C, ID(900), true);
  assert.deepEqual(h.seen[1].body, { confirmUncertain: true });
  assert.deepEqual(h.rereads, [C, C], '성공하면 대화를 다시 읽어 서버 상태를 그린다');
});

test('다시 보내기 결과를 모르면 대화를 다시 읽고 스스로 다시 보내지 않는다 · 두 번 누름 막기', async () => {
  const h = harness();
  const first = h.writer.retry(C, ID(900), false);
  assert.equal(h.writer.getState().retrying[ID(900)], true);
  assert.deepEqual(await h.writer.retry(C, ID(900), false), { kind: 'busy' });
  h.release({ kind: 'network' });
  assert.deepEqual(await first, { kind: 'unknown' });
  assert.deepEqual(h.rereads, [C]);
  assert.equal(h.seen.length, 1);
});

test('다시 보내기 stale 은 대화를 다시 읽는다', async () => {
  const h = harness([{ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'stale' }]);
  assert.deepEqual(await h.writer.retry(C, ID(900), false), { kind: 'failed', code: 'stale', retryAfterSeconds: null });
  assert.deepEqual(h.rereads, [C]);
});

// ── 처리 끝 · 나중에 ────────────────────────────────────────────────────────────────────────────

test('상태 바꾸기는 PUT 으로 — 풀리는 시각을 돌려준다', async () => {
  const h = harness([{ kind: 'ok', data: { ok: true, snoozeUntil: '2026-12-24T03:00:00.000Z' } }]);
  const outcome = await h.writer.setState(C, { action: 'snooze', preset: '1h' });
  assert.deepEqual(outcome, { kind: 'ok', snoozeUntil: '2026-12-24T03:00:00.000Z' });
  assert.equal(h.seen[0].method, 'PUT');
  assert.equal(h.seen[0].path, `guest-messages/conversations/${C}/state`);
  assert.deepEqual(h.seen[0].body, { action: 'snooze', preset: '1h' });
  assert.deepEqual(h.rereads, [C]);
});

test('상태 바꾸기도 두 번 누름을 막고, 실패하면 까닭을 준다', async () => {
  const h = harness();
  const first = h.writer.setState(C, { action: 'done' });
  assert.equal(h.writer.getState().stating[C], true);
  assert.deepEqual(await h.writer.setState(C, { action: 'reopen' }), { kind: 'busy' });
  h.release({ kind: 'error', errorKey: 'invalid_request', retryAfterSeconds: null });
  assert.deepEqual(await first, { kind: 'failed', code: 'invalid_request', retryAfterSeconds: null });
});

// ── 번역 ────────────────────────────────────────────────────────────────────────────────────────

test('손님 말 번역 — 언어를 몸통으로 보내고 글을 받는다', async () => {
  const h = harness([{ kind: 'ok', data: { ok: true, text: '안녕하세요', cached: false } }]);
  assert.deepEqual(await h.writer.translate(ID(1001), 'ko'), { kind: 'ok', text: '안녕하세요' });
  assert.equal(h.seen[0].path, `guest-messages/messages/${ID(1001)}/translation`);
  assert.deepEqual(h.seen[0].body, { lang: 'ko' });
});

test('답장 번역 미리 보기 — 늦게 온 앞 미리 보기는 버린다', async () => {
  const h = harness();
  const first = h.writer.preview(C, '안녕', 'en');
  const second = h.writer.preview(C, '안녕하세요', 'en');
  h.release({ kind: 'ok', data: { ok: true, text: 'Hi', language: 'en' } });
  h.release({ kind: 'ok', data: { ok: true, text: 'Hello', language: 'en' } });
  assert.deepEqual(await first, { kind: 'dropped' });
  assert.deepEqual(await second, { kind: 'ok', text: 'Hello', language: 'en' });
  assert.deepEqual(h.seen[1].body, { text: '안녕하세요', targetLang: 'en' });
});

test('번역 실패는 까닭을 준다(동의 · 한도 · 고장)', async () => {
  const h = harness([
    { kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'translation_consent' },
    { kind: 'error', errorKey: 'unavailable', retryAfterSeconds: null, reason: 'translation_unavailable' },
    { kind: 'network' },
  ]);
  assert.deepEqual(await h.writer.preview(C, 'a', 'en'), { kind: 'failed', code: 'translation_consent', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.translate(ID(1001), null), { kind: 'failed', code: 'translation_unavailable', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.translate(ID(1001), null), { kind: 'failed', code: 'offline', retryAfterSeconds: null });
});

// ── 쓰던 글 ─────────────────────────────────────────────────────────────────────────────────────

test('쓰던 글은 대화마다 메모리에만 — 비우면 지운다, 회사 바꾸기 · 로그아웃 때 모두 버린다', () => {
  const h = harness();
  h.writer.setDraft(C, 'one');
  h.writer.setDraft(ID(2), 'two');
  assert.equal(h.writer.draft(C), 'one');
  h.writer.setDraft(C, '');
  assert.equal(h.writer.draft(C), '');
  h.leave();
  assert.equal(h.writer.draft(ID(2)), '');
});

// ── 2차: AI 도움 · 넣기 · 출입 번호 · AI 상태 · 업무 · 받는 통로 ───────────────────────────────────

const err = (errorKey: string, reason?: string, retryAfterSeconds: number | null = null) =>
  ({ kind: 'error', errorKey, retryAfterSeconds, ...(reason ? { reason } : {}) }) as ApiResult<unknown>;
const DRAFT_OK = { ok: true, kind: 'draft', draftId: ID(70), text: 'Hi', lang: 'en', checks: [], needsHuman: false, reason: null, placeholders: [] };

test('초안으로 쓴 답장은 초안 id 를 싣는다 — 응답을 잃으면 같은 키로 다시', async () => {
  const h = harness([{ kind: 'network' }, OK_REPLY]);
  assert.deepEqual(await h.writer.send(C, { ...reply('Hi'), assistDraftId: ID(70) }), { kind: 'unknown' });
  assert.equal((await h.writer.send(C, { ...reply('Hi'), assistDraftId: ID(70) })).kind, 'ok');
  assert.deepEqual(bodyOf(h.seen[0]), { idempotencyKey: 'key-0001', body: 'Hi', assistDraftId: ID(70) });
  assert.deepEqual(bodyOf(h.seen[1]), { idempotencyKey: 'key-0001', body: 'Hi', assistDraftId: ID(70) });
});

test('초안 만들기는 몸통 없이 한 번 — 두 번 눌러도 하나, 실패해도 스스로 다시 부르지 않는다', async () => {
  const h = harness(['hang', { kind: 'network' }, err('rate_limited', 'cap'), err('unavailable', 'assist_unavailable')]);
  const first = h.writer.assistDraft(C);
  assert.equal(h.writer.getState().drafting[C], true);
  assert.deepEqual(await h.writer.assistDraft(C), { kind: 'busy' });
  h.release({ kind: 'ok', data: DRAFT_OK });
  assert.deepEqual(await first, { kind: 'ok', data: DRAFT_OK });
  assert.equal(h.writer.getState().drafting[C], undefined);
  assert.equal(h.seen[0].method, 'POST');
  assert.equal(h.seen[0].path, `guest-messages/conversations/${C}/assist/draft`);
  assert.equal(h.seen[0].body, undefined);
  assert.deepEqual(await h.writer.assistDraft(C), { kind: 'failed', code: 'offline', retryAfterSeconds: null });
  assert.equal(h.seen.length, 2);
  assert.deepEqual(await h.writer.assistDraft(C), { kind: 'failed', code: 'cap', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.assistDraft(C), { kind: 'failed', code: 'assist_unavailable', retryAfterSeconds: null });
  assert.equal(h.seen.length, 4);
});

test('초안을 기다리다 회사를 바꾸면 결과를 버린다', async () => {
  const h = harness();
  const pending = h.writer.assistDraft(C);
  h.leave();
  assert.deepEqual(await pending, { kind: 'dropped' });
  assert.deepEqual(h.writer.getState().drafting, {});
});

test('초안 평가는 한 번만 보낸다', async () => {
  const h = harness([{ kind: 'ok', data: { ok: true } }, { kind: 'network' }]);
  assert.deepEqual(await h.writer.assistFeedback(ID(70), { kind: 'wrong', reason: 'tone' }), { kind: 'ok' });
  assert.equal(h.seen[0].path, `guest-messages/assist-drafts/${ID(70)}/feedback`);
  assert.deepEqual(h.seen[0].body, { kind: 'wrong', reason: 'tone' });
  assert.deepEqual(await h.writer.assistFeedback(ID(70), { kind: 'discarded' }), { kind: 'failed', code: 'offline', retryAfterSeconds: null });
  assert.equal(h.seen.length, 2);
});

test('읽기(추천 · 넣기 · AI 상태 · 근거 글 · 업무 양식 · 받는 통로)는 GET 으로, 몸통 없이', async () => {
  const overview = { kind: 'none' };
  const h = harness([
    { kind: 'ok', data: { ok: true, overview } },
    { kind: 'ok', data: { ok: true, data: { building: null, replies: [], canEditBuilding: false } } },
    { kind: 'ok', data: { ok: true, view: { paused: false } } },
    { kind: 'ok', data: { ok: true, item: { id: ID(5), body: 'x' } } },
    { kind: 'ok', data: { ok: true, kinds: [], places: [], place: null, stayingNow: false } },
    { kind: 'ok', data: { ok: true, stall: null } },
  ]);
  assert.deepEqual(await h.writer.assistOverview(C), { kind: 'ok', overview });
  assert.equal((await h.writer.inserts(C)).kind, 'ok');
  assert.deepEqual(await h.writer.aiView(C), { kind: 'ok', view: { paused: false } });
  assert.deepEqual(await h.writer.evidence(ID(5)), { kind: 'ok', item: { id: ID(5), body: 'x' } });
  assert.equal((await h.writer.taskForm(C)).kind, 'ok');
  assert.deepEqual(await h.writer.stall(), { kind: 'ok', stall: null });
  assert.deepEqual(
    h.seen.map((request) => [request.method, request.path, request.body]),
    [
      ['GET', `guest-messages/conversations/${C}/assist`, undefined],
      ['GET', `guest-messages/conversations/${C}/inserts`, undefined],
      ['GET', `guest-messages/conversations/${C}/ai`, undefined],
      ['GET', `guest-messages/kb-evidence/${ID(5)}`, undefined],
      ['GET', `guest-messages/conversations/${C}/task-form`, undefined],
      ['GET', 'guest-messages/stall', undefined],
    ],
  );
});

test('출입 번호는 몸통 없는 POST — 끊으면 결과를 버린다', async () => {
  const codes = [{ kind: 'shared', label: 'Front', code: '1234' }];
  const h = harness([{ kind: 'ok', data: { ok: true, codes } }, 'hang', err('forbidden')]);
  assert.deepEqual(await h.writer.accessCodes(C), { kind: 'ok', codes });
  assert.equal(h.seen[0].method, 'POST');
  assert.equal(h.seen[0].path, `guest-messages/conversations/${C}/access-codes`);
  assert.equal(h.seen[0].body, undefined);
  const controller = new AbortController();
  const pending = h.writer.accessCodes(C, controller.signal);
  controller.abort();
  assert.deepEqual(await pending, { kind: 'dropped' });
});

test('AI 멈추기/켜기는 PUT 한 번 — 두 번 눌러도 하나', async () => {
  const h = harness();
  const first = h.writer.aiToggle(C, true);
  assert.equal(h.writer.getState().toggling[C], true);
  assert.deepEqual(await h.writer.aiToggle(C, false), { kind: 'busy' });
  h.release({ kind: 'ok', data: { ok: true, pausedUntil: '2099-01-01T00:00:00Z' } });
  assert.deepEqual(await first, { kind: 'ok', pausedUntil: '2099-01-01T00:00:00Z' });
  assert.equal(h.seen.length, 1);
  assert.equal(h.seen[0].method, 'PUT');
  assert.deepEqual(h.seen[0].body, { paused: true });
});

test('업무 만들기: 응답을 잃으면 모름 — 스스로 다시 보내지 않고, 화면이 같은 id 로 다시 보낸다', async () => {
  const request = { kind: 'task' as const, submissionId: ID(80), title: 'Fix AC' };
  const created = { ok: true, kind: 'task', targetId: ID(81), adminHref: '/admin/x', mobileHref: '/mobile/x', linkFailed: false };
  const h = harness([{ kind: 'network' }, err('failed'), err('conflict', 'task_conflict'), { kind: 'ok', data: created }]);
  assert.deepEqual(await h.writer.createTask(C, request), { kind: 'unknown' });
  assert.equal(h.seen.length, 1);
  assert.deepEqual(await h.writer.createTask(C, request), { kind: 'failed', code: 'failed', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.createTask(C, request), { kind: 'failed', code: 'task_conflict', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.createTask(C, request), { kind: 'ok', data: created });
  assert.equal(h.seen[3].path, `guest-messages/conversations/${C}/tasks`);
  for (const seen of h.seen) assert.deepEqual(seen.body, request);
});

test('업무 만들기는 두 번 눌러도 요청이 하나', async () => {
  const request = { kind: 'task' as const, submissionId: ID(80), title: 'Fix AC' };
  const h = harness();
  const first = h.writer.createTask(C, request);
  assert.deepEqual(await h.writer.createTask(C, request), { kind: 'busy' });
  h.release({ kind: 'network' });
  assert.deepEqual(await first, { kind: 'unknown' });
  assert.equal(h.seen.length, 1);
  assert.deepEqual(h.writer.getState().tasking, {});
});

test('지금 확인하기는 한 번 — 너무 이르면 까닭과 기다릴 시간을 준다', async () => {
  const done = { ok: true, pages: 1, fetched: 2, added: 1, skipped: null, stoppedEarly: null };
  const h = harness(['hang', err('rate_limited', 'too_soon', 42), { kind: 'network' }]);
  const first = h.writer.checkNow();
  assert.deepEqual(await h.writer.checkNow(), { kind: 'busy' });
  h.release({ kind: 'ok', data: done });
  assert.deepEqual(await first, { kind: 'ok', data: done });
  assert.equal(h.seen[0].method, 'POST');
  assert.equal(h.seen[0].path, 'guest-messages/check-now');
  assert.equal(h.seen[0].body, undefined);
  assert.deepEqual(await h.writer.checkNow(), { kind: 'failed', code: 'too_soon', retryAfterSeconds: 42 });
  assert.deepEqual(await h.writer.checkNow(), { kind: 'failed', code: 'offline', retryAfterSeconds: null });
  assert.equal(h.seen.length, 3);
});

// ── 입력 바의 주인은 대화별 책상(desk)이다 — 화면이 사라졌다 돌아와도 같다 ──────────────────────────

const DUP_REPLY: ApiResult<unknown> = { kind: 'ok', data: { ok: true, outboxId: ID(900), duplicate: true, sendEnabled: true, closedHandoffId: null } };
const PREVIEW_OK: ApiResult<unknown> = { kind: 'ok', data: { ok: true, text: 'Hello', language: 'en' } };

test('보내는 중 나갔다 돌아와도 잠겨 있고, 성공하면 책상의 글이 비워진다 — 다시 눌러도 나가지 않는다', async () => {
  const h = harness();
  h.writer.setDraft(C, 'hello');
  const first = h.writer.send(C, reply('hello'));
  // 화면이 사라졌다 다시 생긴다 — 새 입력 바는 책상을 읽는다.
  assert.equal(h.writer.desk(C).reply, 'hello');
  assert.equal(h.writer.getState().sending[C], true);
  h.release(OK_REPLY);
  await first;
  assert.equal(h.writer.desk(C).reply, '', '성공 뒤에는 글이 남지 않는다');
  assert.deepEqual(await h.writer.send(C, reply(h.writer.desk(C).reply)), { kind: 'failed', code: 'empty', retryAfterSeconds: null });
  assert.equal(h.seen.length, 1);
});

test('책상이 바뀌면 구독자에게 알린다 · 같은 책상은 같은 객체다', async () => {
  const h = harness([OK_REPLY]);
  let calls = 0;
  h.writer.subscribe(() => (calls += 1));
  const empty = h.writer.desk(C);
  assert.equal(h.writer.desk(C), empty);
  h.writer.setDraft(C, 'a');
  assert.ok(calls > 0);
  const held = h.writer.desk(C);
  assert.equal(h.writer.desk(C), held);
  await h.writer.send(C, reply('a'));
  assert.notEqual(h.writer.desk(C), held);
});

test('보낸 사진은 화면이 없어도 치운다(photosSent)', async () => {
  const sent: string[][] = [];
  const h = harness([OK_REPLY], { photosSent: (_id, ids) => sent.push([...ids]) });
  await h.writer.send(C, reply('', [{ id: 'p1', path: 'a/1.jpg' }]));
  assert.deepEqual(sent, [['p1']]);
});

test('결과 모름은 책상에 남는다 — 같은 글 · 같은 사진은 묻지 않고 같은 키, 성공하면 풀린다', async () => {
  const h = harness([{ kind: 'network' }, DUP_REPLY]);
  h.writer.setDraft(C, 'hello');
  await h.writer.send(C, reply('hello'));
  assert.equal(h.writer.desk(C).unknown, true);
  assert.equal(h.writer.holds(C), true);
  h.writer.setDraft(ID(2), 'other');
  assert.equal(h.writer.desk(C).unknown, true, '다른 대화에 다녀와도 남는다');
  assert.equal((await h.writer.send(C, reply('hello'))).kind, 'ok');
  assert.equal(h.writer.desk(C).unknown, false);
  assert.equal(h.writer.holds(C), false);
  assert.deepEqual(
    h.seen.map((request) => bodyOf(request).idempotencyKey),
    ['key-0001', 'key-0001'],
  );
});

test('결과 모름 뒤 글이나 사진을 고치면 보내기 전에 묻는다 — 확인해야 새 키로 나간다', async () => {
  const h = harness([{ kind: 'network' }, OK_REPLY]);
  await h.writer.send(C, reply('hello', [{ id: 'p1', path: 'a/1.jpg' }]));
  assert.deepEqual(await h.writer.send(C, reply('hello!', [{ id: 'p1', path: 'a/1.jpg' }])), { kind: 'confirm' });
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'confirm' }, '사진을 뺐다');
  assert.equal(h.seen.length, 1, '묻는 동안은 보내지 않는다');
  assert.equal(h.writer.desk(C).unknown, true);
  assert.equal((await h.writer.send(C, reply('hello!'), { confirmed: true })).kind, 'ok');
  assert.equal(bodyOf(h.seen[1]).idempotencyKey, 'key-0002');
  assert.equal(h.writer.desk(C).unknown, false);
});

test('보내는 중인 대화도 지킨다(holds) — 끝나면 풀린다', async () => {
  const h = harness();
  const first = h.writer.send(C, reply('hello'));
  assert.equal(h.writer.holds(C), true);
  h.release(OK_REPLY);
  await first;
  assert.equal(h.writer.holds(C), false);
});

test('거절은 책상에 까닭으로 남고, 글을 고치면 지워진다', async () => {
  const h = harness([{ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'booking_not_sendable' }]);
  h.writer.setDraft(C, 'hello');
  await h.writer.send(C, reply('hello'));
  assert.deepEqual(h.writer.desk(C).failReply, { code: 'booking_not_sendable' });
  h.writer.setDraft(C, 'hello!');
  assert.equal(h.writer.desk(C).failReply, null);
});

test('메모도 책상이 주인이다 — 저장되면 비워지고, 모르면 까닭이 남는다', async () => {
  const h = harness();
  h.writer.setDraft(C, 'memo', 'note');
  const first = h.writer.note(C, 'memo');
  assert.equal(h.writer.getState().noting[C], true);
  h.release({ kind: 'ok', data: { ok: true } });
  await first;
  assert.equal(h.writer.desk(C).note, '');
  h.writer.setDraft(C, 'memo2', 'note');
  const second = h.writer.note(C, 'memo2');
  h.release({ kind: 'network' });
  await second;
  assert.equal(h.writer.desk(C).note, 'memo2');
  assert.deepEqual(h.writer.desk(C).failNote, { code: 'unknown' });
});

test('번역 대상과 미리 보기는 대화별로 남는다 — 고친 번역문도', async () => {
  const h = harness([PREVIEW_OK]);
  h.writer.setDraft(C, '안녕');
  h.writer.setTarget(C, 'en');
  await h.writer.requestPreview(C);
  assert.deepEqual(h.writer.desk(C).preview, { status: 'ready', source: '안녕', text: 'Hello', language: 'en' });
  h.writer.editPreview(C, 'Hello there');
  h.writer.setDraft(ID(2), 'x');
  assert.equal(h.writer.desk(C).target, 'en');
  assert.deepEqual(h.writer.desk(C).preview, { status: 'ready', source: '안녕', text: 'Hello there', language: 'en' });
  assert.equal(h.writer.desk(ID(2)).target, null);
});

test('번역을 기다리는 중 원문을 고치면 옛 미리 보기를 버린다', async () => {
  const h = harness();
  h.writer.setDraft(C, '안녕');
  h.writer.setTarget(C, 'en');
  const wait = h.writer.requestPreview(C);
  assert.deepEqual(h.writer.desk(C).preview, { status: 'loading' });
  h.writer.setDraft(C, '안녕하세요');
  assert.equal(h.writer.desk(C).preview, null);
  h.release(PREVIEW_OK);
  await wait;
  assert.equal(h.writer.desk(C).preview, null, '늦게 온 번역은 버린다');
});

test('원문이 바뀌면 받아 둔 번역문도 버린다 · 대상 언어를 바꿔도', async () => {
  const h = harness([PREVIEW_OK, PREVIEW_OK]);
  h.writer.setDraft(C, '안녕');
  h.writer.setTarget(C, 'en');
  await h.writer.requestPreview(C);
  h.writer.setDraft(C, '안녕!');
  assert.equal(h.writer.desk(C).preview, null);
  await h.writer.requestPreview(C);
  h.writer.setTarget(C, 'ja');
  assert.equal(h.writer.desk(C).preview, null);
  h.writer.setDraft(C, '안녕!');
  assert.equal(h.writer.desk(C).target, 'ja', '같은 글을 다시 넣어도 대상은 남는다');
});

test('번역이 안 되면 까닭이 미리 보기에 남는다 · 번역해서 보낸 뒤에는 글과 미리 보기가 비워진다', async () => {
  const h = harness([{ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'translation_consent' }, PREVIEW_OK, OK_REPLY]);
  h.writer.setDraft(C, '안녕');
  h.writer.setTarget(C, 'en');
  await h.writer.requestPreview(C);
  assert.deepEqual(h.writer.desk(C).preview, { status: 'failed', source: '안녕', code: 'translation_consent' });
  await h.writer.requestPreview(C);
  await h.writer.send(C, { text: '안녕', body: 'Hello', original: '안녕', bodyLang: 'en', photos: [] });
  assert.equal(h.writer.desk(C).reply, '');
  assert.equal(h.writer.desk(C).preview, null);
  assert.equal(h.writer.desk(C).target, 'en', '고른 언어는 다음 답장에도 쓴다');
});

test('원문 · 번역 언어가 달라지면 새 키(같은 번역문이라도)', async () => {
  const h = harness([{ kind: 'network' }, { kind: 'network' }, { kind: 'network' }]);
  const base = { text: '안녕', body: 'Hello', photos: [] };
  await h.writer.send(C, { ...base, original: '안녕', bodyLang: 'en' });
  await h.writer.send(C, { ...base, original: '안녕!', bodyLang: 'en' }, { confirmed: true });
  await h.writer.send(C, { ...base, original: '안녕!', bodyLang: 'ja' }, { confirmed: true });
  assert.deepEqual(
    h.seen.map((request) => bodyOf(request).idempotencyKey),
    ['key-0001', 'key-0002', 'key-0003'],
  );
});

test('회사 바꾸기 · 로그아웃이면 책상을 모두 버린다', async () => {
  const h = harness([{ kind: 'network' }]);
  h.writer.setDraft(C, 'hello');
  h.writer.setTarget(C, 'en');
  await h.writer.send(C, reply('hello'));
  h.leave();
  assert.deepEqual(h.writer.desk(C), { reply: '', note: '', target: null, preview: null, unknown: false, failReply: null, failNote: null, assist: null });
  assert.equal(h.writer.holds(C), false);
});

test('결과 모름 뒤 화면이 새로 떠서 초안 id 를 잊어도, 같은 글은 같은 키 · 같은 초안 id 로 간다', async () => {
  const h = harness([{ kind: 'network' }, OK_REPLY, OK_REPLY]);
  assert.deepEqual(await h.writer.send(C, { ...reply('Hi'), assistDraftId: ID(70) }), { kind: 'unknown' });
  // 대화를 나갔다 오면 화면의 초안 상태는 사라진다 — 키와 함께 지킨 것을 쓴다.
  assert.equal((await h.writer.send(C, reply('Hi'))).kind, 'ok');
  assert.deepEqual(bodyOf(h.seen[1]), { idempotencyKey: 'key-0001', body: 'Hi', assistDraftId: ID(70) });
  // 새 답장(새 키)에는 옛 초안 id 가 따라가지 않는다.
  assert.equal((await h.writer.send(C, reply('Bye'))).kind, 'ok');
  assert.deepEqual(bodyOf(h.seen[2]), { idempotencyKey: 'key-0002', body: 'Bye' });
});

// ── 세대 확인(`alive`) — 요청이 끊기지 않고 늦게 돌아와도 새 회사의 상태를 건드리지 않는다 ─────────────────────

/** 끊기 신호를 듣지 않는 가짜 서버 — 회사를 바꾼 뒤에도 답이 돌아온다. */
function deaf() {
  const waiting: ((result: ApiResult<unknown>) => void)[] = [];
  const call: WriterDeps['call'] = <T>() => new Promise<ApiResult<T>>((resolve) => waiting.push(resolve as (result: ApiResult<unknown>) => void));
  return { call, answer: (result: ApiResult<unknown>) => waiting.shift()?.(result) };
}

test('회사를 바꾼 뒤 늦게 온 성공 — 결과를 말하지 않고, 새 회사의 글 · 사진 · 대화를 건드리지 않는다', async () => {
  const server = deaf();
  const sent: string[] = [];
  const h = harness([], { call: server.call, photosSent: (id) => void sent.push(id) });
  h.writer.setDraft(C, 'hello');
  const sending = h.writer.send(C, reply('hello', [{ id: 'p1', path: 'a/1.jpg' }]));
  h.leave();
  h.writer.setDraft(C, 'hello');
  server.answer(OK_REPLY);
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.writer.draft(C), 'hello', '새 회사에서 쓴 글을 지우지 않는다');
  assert.deepEqual(h.rereads, []);
  assert.deepEqual(sent, []);
});

test('회사를 바꾼 뒤 늦게 온 거절 — 새 회사의 입력 바에 앞 회사의 실패 안내를 남기지 않는다', async () => {
  const server = deaf();
  const h = harness([], { call: server.call });
  const sending = h.writer.send(C, reply('hello'));
  h.leave();
  server.answer({ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'photo_channel' });
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.writer.desk(C).failReply, null);
});

test('거절 뒤 대화를 다시 읽는 사이 회사를 바꾸면 결과를 말하지 않는다', async () => {
  let open: () => void = () => {};
  const h = harness([{ kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'stale' }], { reread: () => new Promise<void>((resolve) => (open = resolve)) });
  const sending = h.writer.send(C, reply('hello'));
  await new Promise((resolve) => setImmediate(resolve));
  h.leave();
  open();
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.writer.desk(C).failReply, null);
});

test('응답을 못 받아 대화를 다시 읽는 사이 회사를 바꾸면 결과 모름을 말하지 않는다', async () => {
  let open: () => void = () => {};
  const h = harness([{ kind: 'network' }], { reread: () => new Promise<void>((resolve) => (open = resolve)) });
  const sending = h.writer.send(C, reply('hello'));
  await new Promise((resolve) => setImmediate(resolve));
  h.leave();
  open();
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.writer.desk(C).unknown, false);
});

// ── 마지막 수정: 5xx 는 결과 모름 · 실패 안내는 답장과 메모가 따로 · 초안 정보 · 사진 · 업무 양식 ──────────

test('답장: 서버 500 은 저장됐는지 모른다 — 결과 모름으로 두고 같은 키를 지키며, 고치면 먼저 묻는다', async () => {
  const h = harness([err('failed'), OK_REPLY]);
  h.writer.setDraft(C, 'hello');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'unknown' });
  assert.equal(h.writer.desk(C).unknown, true);
  assert.equal(h.writer.desk(C).failReply, null);
  assert.deepEqual(h.rereads, [C]);
  assert.deepEqual(await h.writer.send(C, reply('hello!')), { kind: 'confirm' });
  assert.equal((await h.writer.send(C, reply('hello'))).kind, 'ok');
  assert.equal(bodyOf(h.seen[1]).idempotencyKey, 'key-0001');
});

test('답장: 저장 전에 멈춘 것이 분명한 거절(503 확인 불가 · 번역 고장 · 점검)은 그냥 실패다', async () => {
  const h = harness([err('unavailable'), err('unavailable', 'translation_unavailable'), { kind: 'maintenance' }]);
  h.writer.setDraft(C, 'hello');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'failed', code: 'unavailable', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'failed', code: 'translation_unavailable', retryAfterSeconds: null });
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'failed', code: 'maintenance', retryAfterSeconds: null });
  assert.equal(h.writer.desk(C).unknown, false);
  assert.deepEqual(h.rereads, []);
});

test('메모: 서버 500 도 결과 모름 — 다시 읽어 새 메모가 보이면 저장된 것이고, 안 보이면 모름으로 남긴다', async () => {
  const h = harness([err('failed'), err('failed')]);
  h.setThread(threadOf(1, { messages: [] }));
  h.setAfterReread(threadOf(1, { messages: [messageOf(1, { direction: 'internal', body: 'memo' })] }));
  h.writer.setDraft(C, 'memo', 'note');
  assert.deepEqual(await h.writer.note(C, 'memo'), { kind: 'ok' });
  assert.equal(h.writer.desk(C).note, '');
  h.writer.setDraft(C, 'memo2', 'note');
  assert.deepEqual(await h.writer.note(C, 'memo2'), { kind: 'unknown' });
  assert.deepEqual(h.writer.desk(C).failNote, { code: 'unknown' });
});

test('실패 안내는 답장과 메모가 따로 — 한쪽이 다른 쪽을 덮거나 지우지 않는다', async () => {
  const h = harness([err('conflict', 'booking_not_sendable'), { kind: 'network' }, { kind: 'ok', data: { ok: true } }]);
  h.writer.setDraft(C, 'hello');
  h.writer.setDraft(C, 'memo', 'note');
  await h.writer.send(C, reply('hello'));
  await h.writer.note(C, 'memo');
  assert.deepEqual(h.writer.desk(C).failReply, { code: 'booking_not_sendable' });
  assert.deepEqual(h.writer.desk(C).failNote, { code: 'unknown' });
  h.writer.setDraft(C, 'memo!', 'note');
  assert.equal(h.writer.desk(C).failNote, null);
  assert.deepEqual(h.writer.desk(C).failReply, { code: 'booking_not_sendable' }, '메모를 고쳐도 답장 안내는 남는다');
  await h.writer.note(C, 'memo!');
  assert.deepEqual(h.writer.desk(C).failReply, { code: 'booking_not_sendable' }, '메모가 저장돼도 답장 안내는 남는다');
});

test('결과 모름 뒤 409 stale — 모름이 풀려, 고친 글은 묻지 않고 새 키로 나간다', async () => {
  const h = harness([{ kind: 'network' }, err('conflict', 'stale'), OK_REPLY]);
  h.writer.setDraft(C, 'hello');
  assert.deepEqual(await h.writer.send(C, reply('hello')), { kind: 'unknown' });
  assert.equal((await h.writer.send(C, reply('hello'))).kind, 'failed');
  assert.equal(h.writer.desk(C).unknown, false);
  assert.equal(h.writer.holds(C), false);
  assert.equal((await h.writer.send(C, reply('hello!'))).kind, 'ok');
  assert.equal(bodyOf(h.seen[2]).idempotencyKey, 'key-0002');
});

test('번역 결과 순번 — 끊기지 않고 늦게 온 앞 번역은 뒤 번역을 덮지 않는다', async () => {
  const server = deaf();
  const h = harness([], { call: server.call });
  h.writer.setDraft(C, '안녕');
  h.writer.setTarget(C, 'en');
  const first = h.writer.requestPreview(C);
  const second = h.writer.requestPreview(C);
  server.answer({ kind: 'ok', data: { ok: true, text: 'OLD', language: 'en' } });
  await first;
  assert.deepEqual(h.writer.desk(C).preview, { status: 'loading' }, '앞 번역은 버린다');
  server.answer(PREVIEW_OK);
  await second;
  assert.deepEqual(h.writer.desk(C).preview, { status: 'ready', source: '안녕', text: 'Hello', language: 'en' });
});

test('사진이 없다고 거절되면 보낸 사진을 알려 다시 올릴 수 있게 한다', async () => {
  const missing: [string, readonly string[]][] = [];
  const h = harness([err('invalid_request', 'photo_missing')], { photosMissing: (id, ids) => void missing.push([id, ids]) });
  const out = await h.writer.send(
    C,
    reply('hello', [
      { id: 'p1', path: 'a/1.jpg' },
      { id: 'p2', path: 'a/2.jpg' },
    ]),
  );
  assert.deepEqual(out, { kind: 'failed', code: 'photo_missing', retryAfterSeconds: null });
  assert.deepEqual(missing, [[C, ['p1', 'p2']]]);
});

const ASSIST = { draftId: ID(70), checks: [], needsHuman: false, reason: null, placeholders: ['[time]'], wrong: 'none' as const };

test('초안 정보는 글과 함께 책상에 남는다 — 보내면 비우고, 회사 바꾸기에서 버린다', async () => {
  const h = harness([OK_REPLY]);
  h.writer.setDraft(C, 'Hi [time]');
  h.writer.setAssist(C, ASSIST);
  assert.deepEqual(h.writer.desk(C).assist, ASSIST);
  h.writer.setDraft(C, 'Hi 3pm');
  assert.deepEqual(h.writer.desk(C).assist, ASSIST, '글을 고쳐도 남는다');
  await h.writer.send(C, { ...reply('Hi 3pm'), assistDraftId: ASSIST.draftId });
  assert.equal(h.writer.desk(C).assist, null);
  h.writer.setAssist(C, ASSIST);
  h.leave();
  assert.equal(h.writer.desk(C).assist, null);
});

const FIELDS = { picked: null, title: 'Fix AC', body: 'b', titleDirty: false, bodyDirty: false, urgent: null, category: 'other', building: null, room: null };
const TASK_REQ = { kind: 'task' as const, submissionId: ID(80), title: 'Fix AC' };
const TASK_OK: ApiResult<unknown> = { kind: 'ok', data: { ok: true, kind: 'task', targetId: ID(81), adminHref: '/admin/x', mobileHref: '/mobile/x', linkFailed: false } };
const MIN = 60_000;

test('업무 양식은 대화별로 남는다 — id · 적은 내용 · 단계', () => {
  const h = harness();
  h.writer.taskBegin(C, 'task', ID(80), FIELDS);
  h.writer.taskEdit(C, { title: 'Fix AC now', titleDirty: true });
  const draft = h.writer.taskDesk(C).draft;
  assert.deepEqual(draft?.form, { id: ID(80), firstSentAt: null, phase: 'editing' });
  assert.equal(draft?.kind, 'task');
  assert.equal(draft?.fields.title, 'Fix AC now');
  assert.equal(h.writer.taskDesk(ID(2)).draft, null);
  // 같은 종류로 다시 열면 쓰던 양식과 id 를 잇는다. 종류를 바꾸면 새 id.
  h.writer.taskBegin(C, 'task', ID(90), FIELDS);
  assert.equal(h.writer.taskDesk(C).draft?.form.id, ID(80));
  h.writer.taskBegin(C, 'maintenance', ID(91), FIELDS);
  assert.equal(h.writer.taskDesk(C).draft?.form.id, ID(91));
});

test('업무: 보내는 중에 화면이 없어도 응답이 오면 풀린다 — 성공은 만들어졌다고 남기고, 알린 뒤 비운다', async () => {
  const h = harness();
  h.writer.taskBegin(C, 'task', ID(80), FIELDS);
  const sending = h.writer.taskSubmit(C, TASK_REQ, 1000);
  assert.deepEqual(h.writer.taskDesk(C).draft?.form, { id: ID(80), firstSentAt: 1000, phase: 'sending' });
  assert.deepEqual(await h.writer.taskSubmit(C, TASK_REQ, 1001), { kind: 'held' }, '두 번 눌러도 요청은 하나');
  h.release(TASK_OK);
  assert.equal((await sending).kind, 'ok');
  assert.equal(h.seen.length, 1);
  assert.equal(h.writer.taskDesk(C).draft, null);
  assert.deepEqual(h.writer.taskDesk(C).created, { kind: 'task', mobileHref: '/mobile/x', linkFailed: false });
  h.writer.taskSeen(C);
  assert.equal(h.writer.taskDesk(C).created, null);
});

test('업무: 응답을 잃으면 결과 모름으로 남고, 다시 시도는 처음 보낸 요청 그대로다', async () => {
  const h = harness([{ kind: 'network' }, err('failed'), TASK_OK]);
  h.writer.taskBegin(C, 'task', ID(80), FIELDS);
  assert.deepEqual(await h.writer.taskSubmit(C, TASK_REQ, 1000), { kind: 'unknown' });
  assert.deepEqual(h.writer.taskDesk(C).draft?.form, { id: ID(80), firstSentAt: 1000, phase: 'unknown' });
  h.writer.taskEdit(C, { title: 'changed' });
  assert.equal(h.writer.taskDesk(C).draft?.fields.title, 'Fix AC', '잠긴 양식은 고쳐지지 않는다');
  h.writer.taskBegin(C, 'maintenance', ID(99), FIELDS);
  assert.equal(h.writer.taskDesk(C).draft?.form.id, ID(80), '결과를 모르면 종류도 못 바꾼다');
  await h.writer.taskSubmit(C, { ...TASK_REQ, title: 'changed' }, 2000);
  assert.equal(h.writer.taskDesk(C).draft?.form.phase, 'unknown', '500 도 결과 모름');
  assert.equal((await h.writer.taskSubmit(C, { ...TASK_REQ, title: 'changed' }, 3000)).kind, 'ok');
  for (const seen of h.seen) assert.deepEqual(seen.body, TASK_REQ);
});

test('업무: 10분이 지나면 다시 보내지 않는다 — 「새 양식으로」는 새 id, 적은 내용은 그대로', async () => {
  const h = harness([{ kind: 'network' }]);
  h.writer.taskBegin(C, 'task', ID(80), FIELDS);
  await h.writer.taskSubmit(C, TASK_REQ, 0);
  assert.deepEqual(await h.writer.taskSubmit(C, TASK_REQ, 11 * MIN), { kind: 'held' });
  assert.equal(h.seen.length, 1);
  h.writer.taskFresh(C, 1 * MIN, ID(81));
  assert.equal(h.writer.taskDesk(C).draft?.form.id, ID(80), '아직 다시 보낼 수 있으면 새 id 를 만들지 않는다');
  h.writer.taskFresh(C, 11 * MIN, ID(81));
  const draft = h.writer.taskDesk(C).draft;
  assert.deepEqual(draft?.form, { id: ID(81), firstSentAt: null, phase: 'editing' });
  assert.equal(draft?.fields.title, 'Fix AC');
  assert.equal(draft?.request, null);
});

test('업무: 분명한 거절은 까닭을 남기고 고칠 수 있게 푼다 · 겹침은 확인 필요로 잠근다', async () => {
  const h = harness([err('invalid_request', 'missing_title'), err('conflict', 'task_conflict')]);
  h.writer.taskBegin(C, 'task', ID(80), FIELDS);
  await h.writer.taskSubmit(C, TASK_REQ, 1000);
  let draft = h.writer.taskDesk(C).draft;
  assert.deepEqual(draft?.form, { id: ID(80), firstSentAt: null, phase: 'editing' });
  assert.equal(draft?.problem, 'missing_title');
  assert.equal(draft?.request, null);
  h.writer.taskEdit(C, { title: 'T' });
  assert.equal(h.writer.taskDesk(C).draft?.problem, null);
  await h.writer.taskSubmit(C, { ...TASK_REQ, title: 'T' }, 2000);
  draft = h.writer.taskDesk(C).draft;
  assert.equal(draft?.form.phase, 'conflict');
  assert.deepEqual(h.seen[1].body, { ...TASK_REQ, title: 'T' });
});

test('업무: 회사 바꾸기는 양식과 만들어졌다는 알림을 버린다 — 늦은 응답도 남기지 않는다', async () => {
  const server = deaf();
  const h = harness([], { call: server.call });
  h.writer.taskBegin(C, 'task', ID(80), FIELDS);
  const sending = h.writer.taskSubmit(C, TASK_REQ, 1000);
  h.leave();
  server.answer(TASK_OK);
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.deepEqual(h.writer.taskDesk(C), { draft: null, created: null });
});
