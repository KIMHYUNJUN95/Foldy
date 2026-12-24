import assert from 'node:assert/strict';
import test from 'node:test';

import type { AppGuestAssistDraftSuccess, AppGuestComposerInserts, AppGuestConversationAiView, AppGuestEvidenceChip } from '../../core/contract';
import { guestCopyFor } from '../../i18n/copy.ts';
import {
  aiStatusOf,
  blockingSlots,
  buildTaskPrefill,
  capReopenDate,
  checkNowFailureText,
  checkNowText,
  checksLeft,
  createCodeVault,
  createInsertShelf,
  draftDroppedByEdit,
  draftEraseAction,
  evidenceChipLabel,
  highlightUsed,
  insertAt,
  insertLanguageFor,
  lateDraftDiscardId,
  overwriteNeedsConfirm,
  resolveDraftResult,
  sourceLineOf,
  stallText,
  TASK_RESEND_SAFE_MS,
  taskFailureView,
  taskResendStale,
  type AssistDraft,
} from '../assist.ts';
import { ID } from './fixtures.ts';

const copy = guestCopyFor('ko');
const DRAFT: AppGuestAssistDraftSuccess = {
  ok: true,
  kind: 'draft',
  draftId: ID(1),
  text: 'Hello [Door code]',
  lang: 'en',
  checks: [{ text: 'Hello', why: 'x' }],
  needsHuman: false,
  reason: null,
  placeholders: ['[Door code]'],
};
const prev: AssistDraft = { draftId: ID(9), checks: [], needsHuman: false, reason: null, placeholders: [], wrong: 'noted' };

// ── AI 초안 ───────────────────────────────────────────────────────────────────────────────────────

test('새 초안은 글을 주고, 앞 초안은 버림으로 알린다', () => {
  const out = resolveDraftResult(prev, { kind: 'ok', data: DRAFT });
  assert.equal(out.text, 'Hello [Door code]');
  assert.equal(out.discardId, ID(9));
  assert.deepEqual(out.state, { kind: 'draft', draftId: ID(1), checks: DRAFT.checks, needsHuman: false, reason: null, placeholders: ['[Door code]'], wrong: 'none' });
});

test('초안이 없던 자리: 직접 확인 · 한도 · 실패 · 질문 없음', () => {
  assert.deepEqual(resolveDraftResult(null, { kind: 'ok', data: { ok: true, kind: 'direct', draftId: ID(2), reason: 'why' } }).state, { kind: 'direct', reason: 'why' });
  assert.deepEqual(resolveDraftResult(null, { kind: 'failed', code: 'cap' }).state, { kind: 'cap' });
  assert.deepEqual(resolveDraftResult(null, { kind: 'failed', code: 'consent_required' }).state, { kind: 'consent' });
  assert.deepEqual(resolveDraftResult(null, { kind: 'failed', code: 'offline' }).state, { kind: 'fail' });
  assert.deepEqual(resolveDraftResult(null, { kind: 'failed', code: 'assist_unavailable' }).state, { kind: 'fail' });
  const none = resolveDraftResult(null, { kind: 'failed', code: 'invalid' });
  assert.deepEqual(none.state, { kind: 'idle' });
  assert.equal(none.noQuestion, true);
});

test('다시 만들기가 실패하면 앞 초안과 글을 지킨다', () => {
  const failed = resolveDraftResult(prev, { kind: 'failed', code: 'failed' });
  assert.equal(failed.text, null);
  assert.equal(failed.discardId, null);
  assert.deepEqual(failed.state, { kind: 'draft', ...prev, wrong: 'none', redo: 'fail' });
  assert.equal((resolveDraftResult(prev, { kind: 'failed', code: 'cap' }).state as AssistDraft).redo, 'cap');
  assert.equal((resolveDraftResult(prev, { kind: 'failed', code: 'consent_required' }).state as AssistDraft).redo, 'consent');
  assert.equal((resolveDraftResult(prev, { kind: 'ok', data: { ok: true, kind: 'direct', draftId: ID(3), reason: null } }).state as AssistDraft).redo, 'direct');
});

test('초안을 받은 뒤 글을 모두 지우면 그 초안은 버린다 — 고친 글은 그대로 초안이다', () => {
  const draft = { kind: 'draft' as const, ...prev };
  assert.equal(draftDroppedByEdit(draft, ''), true);
  assert.equal(draftDroppedByEdit(draft, '  \n '), true);
  assert.equal(draftDroppedByEdit(draft, 'Hello there'), false);
  assert.equal(draftDroppedByEdit({ kind: 'idle' }, ''), false);
  assert.equal(draftDroppedByEdit({ kind: 'loading' }, ''), false);
});

test('글을 모두 지웠을 때 — 결과를 모르는 답장의 초안은 버림으로 알리지 않고 조용히 내려놓는다', () => {
  const draft = { kind: 'draft' as const, ...prev };
  assert.equal(draftEraseAction(draft, '', false), 'discard');
  assert.equal(draftEraseAction(draft, ' ', true), 'release', '이미 나갔을 수 있는 답장의 초안이다');
  assert.equal(draftEraseAction(draft, 'Hello', true), 'keep');
  assert.equal(draftEraseAction({ kind: 'idle' }, '', true), 'keep');
});

test('빈칸이 글에 남아 있으면 보내기를 막는다 — 다른 언어 빈칸도', () => {
  assert.deepEqual(blockingSlots('코드는 [Door code] 입니다', []), ['[Door code]']);
  assert.deepEqual(blockingSlots('code [custom slot]', ['[custom slot]']), ['[custom slot]']);
  assert.deepEqual(blockingSlots('채운 글', ['[custom slot]']), []);
  assert.equal(checksLeft('Hello there', [{ text: ' Hello ' }, { text: 'gone' }, { text: ' ' }]), 1);
});

test('한도가 다시 열리는 날은 다음 달 1일', () => {
  assert.deepEqual(capReopenDate('2026-12-24'), { year: 2027, month: 1 });
  assert.deepEqual(capReopenDate('2026-03-01'), { year: 2026, month: 4 });
});

// ── 넣기 ──────────────────────────────────────────────────────────────────────────────────────────

test('넣을 글의 언어: 번역해서 보내면 직원 말, 아니면 손님 말, 모르면 영어', () => {
  assert.equal(insertLanguageFor('ja-JP', null, 'ko'), 'ja');
  assert.equal(insertLanguageFor('fr', null, 'ko'), 'en');
  assert.equal(insertLanguageFor(null, null, 'ko'), 'en');
  assert.equal(insertLanguageFor('ja', 'ja', 'ko'), 'ko');
});

test('커서 자리에 넣고 커서를 넣은 글 뒤로 — 고른 글은 바꾼다', () => {
  assert.deepEqual(insertAt('Hello world', { start: 5, end: 5 }, 'X'), { text: 'Hello X world', cursor: 7 });
  assert.deepEqual(insertAt('Hello world', { start: 6, end: 11 }, 'there'), { text: 'Hello there', cursor: 11 });
  assert.deepEqual(insertAt('', null, 'a\r\nb'), { text: 'a\nb', cursor: 3 });
  assert.deepEqual(insertAt('abc', null, 'X'), { text: 'abc X', cursor: 5 });
  // 자리가 글보다 뒤면(글이 그 사이 줄었다) 끝에 넣는다.
  assert.deepEqual(insertAt('ab', { start: 9, end: 12 }, 'X'), { text: 'ab X', cursor: 4 });
});

// ── 출입 번호 ─────────────────────────────────────────────────────────────────────────────────────

function vaultHarness() {
  const waiting: ((value: { kind: 'ok'; codes: { kind: 'shared'; label: string; code: string }[] } | { kind: 'failed'; code: string } | { kind: 'dropped' }) => void)[] = [];
  let aborted = 0;
  const vault = createCodeVault((signal) => {
    signal.addEventListener('abort', () => (aborted += 1));
    return new Promise((resolve) => waiting.push(resolve));
  });
  return { vault, waiting, aborted: () => aborted };
}
const CODES = [{ kind: 'shared' as const, label: 'Front', code: '1234' }];

test('출입 번호는 누를 때만 받고, 지우면 메모리에 남지 않는다', async () => {
  const h = vaultHarness();
  assert.deepEqual(h.vault.getState(), { phase: 'hidden' });
  assert.equal(h.waiting.length, 0);
  const shown = h.vault.show();
  assert.deepEqual(h.vault.getState(), { phase: 'loading' });
  h.waiting[0]({ kind: 'ok', codes: CODES });
  await shown;
  assert.deepEqual(h.vault.getState(), { phase: 'shown', codes: CODES });
  h.vault.wipe();
  assert.deepEqual(h.vault.getState(), { phase: 'hidden' });
});

test('지운 뒤에 도착한 답은 버리고 요청을 끊는다', async () => {
  const h = vaultHarness();
  const shown = h.vault.show();
  h.vault.wipe();
  assert.equal(h.aborted(), 1);
  h.waiting[0]({ kind: 'ok', codes: CODES });
  await shown;
  assert.deepEqual(h.vault.getState(), { phase: 'hidden' });
});

test('출입 번호 실패: 권한 없음은 다시 시도 없이, 나머지는 다시 시도', async () => {
  const h = vaultHarness();
  let shown = h.vault.show();
  h.waiting[0]({ kind: 'failed', code: 'forbidden' });
  await shown;
  assert.deepEqual(h.vault.getState(), { phase: 'forbidden' });
  shown = h.vault.show();
  h.waiting[1]({ kind: 'failed', code: 'offline' });
  await shown;
  assert.deepEqual(h.vault.getState(), { phase: 'failed' });
  shown = h.vault.show();
  h.waiting[2]({ kind: 'dropped' });
  await shown;
  assert.deepEqual(h.vault.getState(), { phase: 'hidden' });
});

// ── AI 상태 ───────────────────────────────────────────────────────────────────────────────────────

const view = (patch: Partial<AppGuestConversationAiView> = {}): AppGuestConversationAiView => ({
  paused: false,
  pausedByName: null,
  canToggle: true,
  supportView: false,
  kbEmpty: false,
  humanActive: null,
  handoff: null,
  provenance: [],
  ...patch,
});

test('AI 상태 줄: 멈춤 > 사람이 응대 중 > 근거 없음 > 지식 없음', () => {
  assert.equal(aiStatusOf(null), null);
  assert.equal(aiStatusOf(view()), null);
  assert.equal(aiStatusOf(view({ paused: true, humanActive: { name: 'A' } })), 'paused');
  assert.equal(aiStatusOf(view({ humanActive: { name: null }, kbEmpty: true })), 'human_active');
  assert.equal(aiStatusOf(view({ handoff: { id: ID(1), reasonCode: 'no_evidence' } })), 'no_evidence');
  assert.equal(aiStatusOf(view({ handoff: { id: ID(1), reasonCode: 'other' }, kbEmpty: true })), 'kb_empty');
  assert.equal(aiStatusOf(view({ kbEmpty: true, canToggle: false })), null);
});

test('보낸 글의 출처: 기록이 먼저, 없으면 보내기 종류, 그다음 이름', () => {
  const chip = { kind: 'kb', id: ID(5) } as AppGuestEvidenceChip;
  const prov = (source: 'auto_rule' | 'staff' | 'ai_draft' | 'ai_auto' | null) => ({
    messageId: ID(1),
    source,
    runId: null,
    decision: null,
    evidence: [chip],
    referenceConflict: false,
  });
  assert.deepEqual(sourceLineOf({ outbox: null, authorName: 'Mina' }, prov('ai_auto')), { kind: 'ai_auto', chips: [chip] });
  assert.deepEqual(sourceLineOf({ outbox: null, authorName: 'Mina' }, prov('ai_draft')), { kind: 'ai_draft', name: 'Mina', chips: [chip] });
  assert.deepEqual(sourceLineOf({ outbox: null, authorName: null }, prov('auto_rule')), { kind: 'auto' });
  assert.deepEqual(sourceLineOf({ outbox: { kind: 'ai' }, authorName: null }, null), { kind: 'ai_auto', chips: [] });
  assert.deepEqual(sourceLineOf({ outbox: { kind: 'auto' }, authorName: 'Mina' }, null), { kind: 'auto' });
  assert.deepEqual(sourceLineOf({ outbox: { kind: 'reply' }, authorName: 'Mina' }, prov('staff')), { kind: 'staff', name: 'Mina' });
  assert.deepEqual(sourceLineOf({ outbox: null, authorName: null }, null), { kind: 'none' });
});

test('근거 칩 이름: 주제 말 · 직접 지은 이름 · 참고 자료 쪽수', () => {
  const labels = { topics: { wifi: '와이파이' }, topicFallback: '안내', refChip: '자료 {name}', refChipPage: '자료 {name} {page}쪽' };
  const base = { id: ID(1), sourceId: null, page: null, scope: 'org', buildingId: null, roomId: null, deleted: false } as const;
  assert.equal(evidenceChipLabel({ ...base, kind: 'kb', name: 'wifi', topicKey: 'wifi' }, labels), '와이파이');
  assert.equal(evidenceChipLabel({ ...base, kind: 'kb', name: '수건 교체', topicKey: 'custom_1' }, labels), '수건 교체');
  assert.equal(evidenceChipLabel({ ...base, kind: 'kb', name: '', topicKey: 'toString' }, labels), '안내');
  assert.equal(evidenceChipLabel({ ...base, kind: 'reference', name: ' Guide ', topicKey: '', page: 3 }, labels), '자료 Guide 3쪽');
  assert.equal(evidenceChipLabel({ ...base, kind: 'reference', name: '', topicKey: '' }, labels), '자료 안내');
});

test('근거 글에서 답장에 쓰인 문장만 표시한다', () => {
  const parts = highlightUsed('Check-in is from 3 PM. Parking is not available. Ok.', ['Hello! check-in is from 3 pm, see you']);
  assert.deepEqual(parts, [
    { text: 'Check-in is from 3 PM.', used: true },
    { text: ' Parking is not available. Ok.', used: false },
  ]);
  assert.deepEqual(highlightUsed('', ['x']), []);
});

// ── 업무 만들기 ───────────────────────────────────────────────────────────────────────────────────

test('업무 글 미리 채우기: 번역문을 먼저, 원문을 함께, 길면 자른다', () => {
  const labels = { guestSaid: '손님 말({time})', original: '원문' };
  assert.deepEqual(buildTaskPrefill([], labels), { title: '', body: '' });
  assert.deepEqual(buildTaskPrefill([{ body: ' ', translated: null, timeLabel: '1:00' }], labels), { title: '', body: '' });
  const one = buildTaskPrefill([{ body: 'The AC is broken\nplease help', translated: '에어컨이 고장났어요\n도와주세요', timeLabel: '1:00' }], labels);
  assert.equal(one.title, '에어컨이 고장났어요');
  assert.equal(one.body, '손님 말(1:00): 에어컨이 고장났어요\n도와주세요\n원문: The AC is broken\nplease help');
  const long = buildTaskPrefill([{ body: '가'.repeat(300), translated: null, timeLabel: '1:00' }], labels);
  assert.equal(Array.from(long.title).length, 80);
  assert.ok(long.title.endsWith('…'));
});

test('업무 만들기 실패: 결과를 모르는 것 · 이미 다른 내용이 접수된 것 · 분명한 거절을 가른다', () => {
  for (const code of ['unknown', 'offline', 'failed', 'unavailable', 'rate_limited', 'maintenance']) {
    assert.deepEqual(taskFailureView(code), { outcome: 'unknown', field: null }, code);
  }
  assert.deepEqual(taskFailureView('task_conflict'), { outcome: 'conflict', field: null });
  assert.deepEqual(taskFailureView('missing_title'), { outcome: 'refused', field: 'title' });
  assert.deepEqual(taskFailureView('missing_building'), { outcome: 'refused', field: 'building' });
  assert.deepEqual(taskFailureView('invalid_room'), { outcome: 'refused', field: 'room' });
  assert.deepEqual(taskFailureView('forbidden'), { outcome: 'refused', field: null });
});

test('같은 id 로 다시 보내도 안전한 것은 처음 보낸 뒤 10분까지', () => {
  assert.equal(TASK_RESEND_SAFE_MS, 10 * 60 * 1000);
  assert.equal(taskResendStale(null, 5_000_000), false);
  assert.equal(taskResendStale(1_000, 1_000 + TASK_RESEND_SAFE_MS - 1), false);
  assert.equal(taskResendStale(1_000, 1_000 + TASK_RESEND_SAFE_MS), true);
});

// ── 받는 통로 멈춤 ────────────────────────────────────────────────────────────────────────────────

test('받는 통로 멈춤 줄: 멈췄을 때만, 한 번도 못 받은 경우는 다른 말', () => {
  const notice = { stalled: true, never: false, hoursSince: 7, lastWebhookAt: null, lastReconcileAt: null, stallHours: 6 };
  assert.equal(
    stallText(null, copy, () => 'T'),
    null,
  );
  assert.equal(
    stallText({ ...notice, stalled: false }, copy, () => 'T'),
    null,
  );
  assert.deepEqual(
    stallText(notice, copy, () => 'T'),
    { line: copy.stallLine.replace('{h}', '6'), checked: null },
  );
  assert.deepEqual(
    stallText({ ...notice, never: true, lastReconcileAt: '2026-12-24T00:00:00Z' }, copy, () => 'T'),
    { line: copy.stallLineNever, checked: copy.stallLineChecked.replace('{time}', 'T') },
  );
});

test('지금 확인하기 결과: 가져왔으면 건수, 못 돌았으면 까닭', () => {
  const base = { ok: true as const, pages: 1, fetched: 4, added: 2, skipped: null, stoppedEarly: null };
  assert.deepEqual(checkNowText(base, copy), { text: copy.checkNowDone.replace('{n}', '2'), good: true });
  assert.deepEqual(checkNowText({ ...base, pages: 0, added: 0, skipped: 'cooldown' }, copy), {
    text: copy.checkNowSkipped.replace('{reason}', copy.reasonCooldown),
    good: false,
  });
  assert.deepEqual(checkNowText({ ...base, pages: 0, added: 0, stoppedEarly: 'rate_limited' }, copy), {
    text: copy.checkNowSkipped.replace('{reason}', copy.reasonRateLimited),
    good: false,
  });
  // 돌긴 돌았으면 중간에 멈춘 까닭이 있어도 건수를 알린다(웹과 같다).
  assert.equal(checkNowText({ ...base, stoppedEarly: 'time_budget' }, copy).text, copy.checkNowDone.replace('{n}', '2'));
  assert.equal(checkNowText({ ...base, pages: 0, added: 0 }, copy).text, copy.checkNowDone.replace('{n}', '0'));
});

test('지금 확인하기 실패 문구: 너무 이름 · 권한 없음 · 그 밖', () => {
  assert.equal(checkNowFailureText('too_soon', copy), copy.checkNowTooSoon);
  assert.equal(checkNowFailureText('forbidden', copy), copy.forbidden);
  assert.equal(checkNowFailureText('offline', copy), copy.checkNowFailed);
});

// ── 넣기 자료(직원용 번호 포함) ───────────────────────────────────────────────────────────────────

const byLang = (text: string) => ({ ko: { text, lang: 'ko' as const, missing: [] }, ja: null, en: null }) as unknown as AppGuestComposerInserts['replies'][number]['byLang'];
const INSERTS = {
  building: { canonicalName: 'Fake House', inserts: { ko: [], ja: [], en: [] }, staffCodes: [{ label: 'Staff door', code: 'ZZ91' }] },
  replies: [{ id: ID(7), title: 'Hello', byLang: byLang('Fake hello') }],
  canEditBuilding: false,
} as unknown as AppGuestComposerInserts;

function shelfHarness() {
  const waiting: ((result: { kind: 'ok'; data: AppGuestComposerInserts } | { kind: 'failed'; code: string }) => void)[] = [];
  const shelf = createInsertShelf(() => new Promise((resolve) => waiting.push(resolve)));
  return { shelf, waiting };
}

test('추천 문구 때문에 미리 읽을 때는 문구만 남기고 건물 정보 · 직원용 번호는 들고 있지 않는다', async () => {
  const h = shelfHarness();
  const loading = h.shelf.preload();
  h.waiting[0]({ kind: 'ok', data: INSERTS });
  const data = await loading;
  assert.equal(data?.building, null);
  assert.equal(data?.replies.length, 1);
  assert.equal(h.shelf.getState().partial, true);
  assert.equal(JSON.stringify(h.shelf.getState()).includes('ZZ91'), false);
});

test('넣기 시트를 열면 모두 읽고, 닫으면 번호를 지우고, 다시 열면 다시 읽는다', async () => {
  const h = shelfHarness();
  const first = h.shelf.open();
  h.waiting[0]({ kind: 'ok', data: INSERTS });
  await first;
  assert.equal(h.shelf.getState().data?.building?.staffCodes[0].code, 'ZZ91');
  assert.equal(h.shelf.getState().partial, false);
  h.shelf.close();
  assert.equal(h.shelf.getState().data?.building, null);
  assert.equal(h.shelf.getState().data?.replies.length, 1, '추천 문구는 바로 넣을 수 있게 남긴다');
  assert.equal(JSON.stringify(h.shelf.getState()).includes('ZZ91'), false);
  void h.shelf.open();
  assert.equal(h.waiting.length, 2);
});

test('시트를 닫은 뒤 늦게 온 답에서도 번호는 남기지 않는다', async () => {
  const h = shelfHarness();
  const first = h.shelf.open();
  h.shelf.close();
  h.waiting[0]({ kind: 'ok', data: INSERTS });
  await first;
  assert.equal(h.shelf.getState().data?.building, null);
  assert.equal(h.shelf.getState().status, 'idle');
});

test('시트가 열려 있는 동안 미리 읽기가 겹쳐도 건물 정보를 지우지 않는다', async () => {
  const h = shelfHarness();
  void h.shelf.open();
  const second = h.shelf.preload();
  h.waiting[0]({ kind: 'ok', data: INSERTS });
  h.waiting[1]({ kind: 'ok', data: INSERTS });
  await second;
  assert.equal(h.shelf.getState().data?.building?.canonicalName, 'Fake House');
});

test('앱이 뒤로 가면 넣기 자료를 모두 지우고 늦은 답도 버린다 — 돌아오면 열린 시트만 다시 읽는다', async () => {
  const h = shelfHarness();
  const first = h.shelf.open();
  h.waiting[0]({ kind: 'ok', data: INSERTS });
  await first;
  const late = h.shelf.open();
  h.shelf.hide();
  assert.deepEqual(h.shelf.getState(), { status: 'idle', data: null, partial: false });
  h.waiting[1]({ kind: 'ok', data: INSERTS });
  assert.equal(await late, null);
  assert.equal(h.shelf.getState().data, null);
  h.shelf.resume();
  assert.equal(h.waiting.length, 3, '시트가 열려 있었으니 다시 읽는다');
  h.shelf.close();
  h.shelf.hide();
  h.shelf.resume();
  assert.equal(h.waiting.length, 3, '닫혀 있으면 스스로 읽지 않는다');
});

test('못 읽으면 앞서 읽은 것을 그대로 두고 실패로 표시한다', async () => {
  const h = shelfHarness();
  const first = h.shelf.preload();
  h.waiting[0]({ kind: 'ok', data: INSERTS });
  await first;
  const second = h.shelf.preload();
  h.waiting[1]({ kind: 'failed', code: 'unavailable' });
  assert.equal(await second, null);
  assert.equal(h.shelf.getState().status, 'failed');
  assert.equal(h.shelf.getState().data?.replies.length, 1);
});

// ── 초안: 늦은 답 · 덮어쓰기 ──────────────────────────────────────────────────────────────────────

test('늦게 온 초안 결과는 초안일 때만 버렸다고 알린다 — 직접 답하라는 결과에는 평가를 보내지 않는다', () => {
  const draft = { kind: 'draft', draftId: ID(3), text: 'x', lang: 'ko', checks: [], needsHuman: false, reason: null, placeholders: [] } as unknown as AppGuestAssistDraftSuccess;
  const direct = { kind: 'direct', draftId: ID(4), reason: 'no_evidence' } as unknown as AppGuestAssistDraftSuccess;
  assert.equal(lateDraftDiscardId({ kind: 'ok', data: draft }), ID(3));
  assert.equal(lateDraftDiscardId({ kind: 'ok', data: direct }), null);
  assert.equal(lateDraftDiscardId({ kind: 'failed', code: 'cap' }), null);
});

test('쓰던 글이 있으면 초안 쓰기 · 다시 시도 모두 덮어쓰기 전에 묻는다', () => {
  assert.equal(overwriteNeedsConfirm('쓰던 글'), true);
  assert.equal(overwriteNeedsConfirm('   \n'), false);
  assert.equal(overwriteNeedsConfirm(''), false);
});
