import assert from 'node:assert/strict';
import test from 'node:test';

import { guestCopyFor, copyFor } from '../../i18n/copy.ts';
import {
  canRetryOutbox,
  canSendNow,
  photoBlock,
  photoChannelOk,
  previewFailureText,
  replyTargets,
  showsUnknownNotice,
  snoozeDays,
  snoozeTargetOk,
  snoozeTimeOf,
  stripOffset,
  textForTranslation,
  translationFailureText,
  translationView,
  writeErrorText,
} from '../compose.ts';

const copy = guestCopyFor('ko');
const t = copyFor('ko');

test('번역해서 보낼 언어: 손님 언어 먼저, 직원 언어는 뺀다', () => {
  assert.deepEqual(replyTargets('ko', 'fr'), ['fr', 'ja', 'en']);
  assert.deepEqual(replyTargets('ko', 'ko'), ['ja', 'en']);
  assert.deepEqual(replyTargets('en', null), ['ko', 'ja']);
  assert.deepEqual(replyTargets('ja', 'xx'), ['ko', 'en']);
  assert.deepEqual(replyTargets('ko', 'ja'), ['ja', 'en']);
});

test('사진: 에어비앤비 · 부킹닷컴만, 메모 · 취소 예약에는 못 붙인다(붙인 사진은 지키되 막는다)', () => {
  assert.equal(photoChannelOk('airbnb'), true);
  assert.equal(photoChannelOk('booking'), true);
  assert.equal(photoChannelOk('expedia'), false);
  assert.equal(photoChannelOk(null), false);
  assert.equal(photoBlock({ mode: 'note', bookingStatus: 'confirmed', channel: 'airbnb' }), 'note');
  assert.equal(photoBlock({ mode: 'reply', bookingStatus: ' Cancelled ', channel: 'airbnb' }), 'cancelled');
  assert.equal(photoBlock({ mode: 'reply', bookingStatus: 'confirmed', channel: 'agoda' }), 'channel');
  assert.equal(photoBlock({ mode: 'reply', bookingStatus: null, channel: 'booking' }), null);
});

test('다시 보내기 버튼: 잠긴 줄 · 권한 없음 · 자동 안내(관리 권한 없음)에는 없다', () => {
  const base = { id: 'o', kind: 'reply', status: 'failed', errorCode: 'http_500', nextTryAt: null, retryable: true, locked: false } as const;
  const can = { canReply: true, canManage: false };
  assert.equal(canRetryOutbox(base, can), true);
  assert.equal(canRetryOutbox({ ...base, status: 'uncertain' }, can), true);
  assert.equal(canRetryOutbox({ ...base, retryable: false }, can), false);
  // 채널이 거절한 것은 서버가 다시 보낼 수 없다고 해도 버튼을 보여 준다(웹과 같다).
  assert.equal(canRetryOutbox({ ...base, retryable: false, errorCode: 'provider_rejected' }, can), true);
  assert.equal(canRetryOutbox({ ...base, locked: true }, can), false);
  assert.equal(canRetryOutbox(base, { canReply: false, canManage: true }), false);
  assert.equal(canRetryOutbox({ ...base, kind: 'auto' }, can), false);
  assert.equal(canRetryOutbox({ ...base, kind: 'auto' }, { canReply: true, canManage: true }), true);
  assert.equal(canRetryOutbox({ ...base, status: 'sent' }, can), false);
  assert.equal(canRetryOutbox({ ...base, status: 'queued' }, can), false);
  assert.equal(canRetryOutbox(null, can), false);
});

test('오류 문구는 까닭(reason)대로 — 웹과 같은 말', () => {
  assert.equal(writeErrorText('stale', copy, t), copy.stale);
  assert.equal(writeErrorText('too_long', copy, t), copy.tooLong.replace('{n}', '4000'));
  assert.equal(writeErrorText('too_long', copy, t, 'note'), copy.tooLong.replace('{n}', '2000'));
  assert.equal(writeErrorText('direct_booking', copy, t), copy.errDirectBooking);
  assert.equal(writeErrorText('unknown_channel', copy, t), copy.errUnknownChannel);
  assert.equal(writeErrorText('photo_channel', copy, t), copy.errPhotoChannel);
  assert.equal(writeErrorText('booking_not_sendable', copy, t), copy.errBookingNotSendable);
  assert.equal(writeErrorText('too_many_photos', copy, t), copy.errTooManyPhotos.replace('{n}', '5'));
  assert.equal(writeErrorText('photo_too_large', copy, t), copy.errPhotoTooLarge.replace('{n}', '3'));
  assert.equal(writeErrorText('photo_missing', copy, t), copy.errPhotoMissing);
  assert.equal(writeErrorText('photo_type', copy, t), copy.errPhotoType);
  assert.equal(writeErrorText('assist_placeholder', copy, t), copy.errAssistPlaceholder);
  assert.equal(writeErrorText('forbidden', copy, t), copy.forbidden);
  assert.equal(writeErrorText('not_found', copy, t), copy.notFound);
  assert.equal(writeErrorText('translation_budget', copy, t), copy.translateBudget);
  assert.equal(writeErrorText('translation_consent', copy, t), copy.translateConsent);
  assert.equal(writeErrorText('translation_unavailable', copy, t), copy.translateFailed);
  assert.equal(writeErrorText('offline', copy, t), t.errNetwork);
  assert.equal(writeErrorText('maintenance', copy, t), t.pauseBody);
  assert.equal(writeErrorText('whatever', copy, t), copy.actionFailed);
});

test('번역 실패 문구', () => {
  assert.equal(translationFailureText('translation_consent', copy), copy.translateConsent);
  assert.equal(translationFailureText('translation_budget', copy), copy.translateBudget);
  assert.equal(translationFailureText('x', copy), copy.translateFailed);
  assert.equal(previewFailureText('too_long', copy), copy.previewTooLong.replace('{n}', '4000'));
  assert.equal(previewFailureText('translation_consent', copy), copy.translateConsentAsk);
  // 채우지 않은 자리 표시가 남아 서버가 막았다 — 「번역 실패」가 아니라 그 까닭을 말한다.
  assert.equal(previewFailureText('assist_placeholder', copy), copy.errAssistPlaceholder);
  assert.equal(previewFailureText('translation_budget', copy), copy.translateBudgetAsk);
  assert.equal(previewFailureText('offline', copy), copy.translateFailedAsk);
});

test('손님 글 번역 보기: 서버가 준 번역은 화면 언어와 같을 때만 쓴다', () => {
  const message = { body: 'Hello', bodyTranslated: '안녕하세요', translatedLang: 'ko' };
  assert.deepEqual(translationView(message, 'ko', undefined), { translated: '안녕하세요', canAsk: false });
  assert.deepEqual(translationView(message, 'ja', undefined), { translated: null, canAsk: true });
  assert.deepEqual(translationView(message, 'ja', 'こんにちは'), { translated: 'こんにちは', canAsk: false });
  // 글이 없는 말(사진만)은 번역을 묻지 않는다.
  assert.deepEqual(translationView({ body: '', bodyTranslated: null, translatedLang: null }, 'ko', undefined), { translated: null, canAsk: false });
});

test('번역에 보내는 글: 링크는 글만, 주소 · 사진 주소는 보내지 않는다', () => {
  const body = '문 앞 <a href="https://example.com/a?token=1">안내</a> 를 보세요';
  assert.equal(textForTranslation(body), '문 앞 안내 를 보세요');
});

test('보내기 버튼: 글이나 사진이 있고, 한도 안이고, 사진이 다 올라갔을 때만', () => {
  const ok = { mode: 'reply', text: '안녕', photos: 0, gate: 'ready', replyBlock: null, pending: false } as const;
  assert.equal(canSendNow(ok), true);
  assert.equal(canSendNow({ ...ok, text: '  ' }), false);
  assert.equal(canSendNow({ ...ok, text: '', photos: 2 }), true);
  assert.equal(canSendNow({ ...ok, gate: 'busy' }), false);
  assert.equal(canSendNow({ ...ok, gate: 'failed' }), false);
  assert.equal(canSendNow({ ...ok, pending: true }), false);
  assert.equal(canSendNow({ ...ok, replyBlock: 'direct_booking' }), false);
  assert.equal(canSendNow({ ...ok, text: 'ㄱ'.repeat(4001) }), false);
  assert.equal(canSendNow({ ...ok, text: '😀'.repeat(4000) }), true);
  // 메모는 사진 · 막힌 채널과 상관없다. 글만 본다(2000자).
  assert.equal(canSendNow({ ...ok, mode: 'note', replyBlock: 'direct_booking', gate: 'failed' }), true);
  assert.equal(canSendNow({ ...ok, mode: 'note', text: '', photos: 3 }), false);
  assert.equal(canSendNow({ ...ok, mode: 'note', text: 'a'.repeat(2001) }), false);
});

test('나중에: 도쿄 날짜로 오늘부터 30일, 시각은 0~23 · 0~59 만', () => {
  // 2026-12-24 23:30 UTC = 도쿄 12-25 08:30
  const days = snoozeDays(new Date('2026-12-24T23:30:00Z'));
  assert.equal(days.length, 31);
  assert.equal(days[0], '2026-12-25');
  assert.equal(days[7], '2027-01-01');
  assert.equal(days[30], '2027-01-24');
  assert.equal(snoozeTimeOf('9', '5'), '09:05');
  assert.equal(snoozeTimeOf('23', '59'), '23:59');
  assert.equal(snoozeTimeOf('24', '00'), null);
  assert.equal(snoozeTimeOf('', '10'), null);
  assert.equal(snoozeTimeOf('1a', '10'), null);
  assert.equal(snoozeTimeOf('10', '60'), null);
});

test('나중에: 지난 시각 · 30일보다 먼 시각은 고를 수 없다(도쿄 기준, 웹과 같은 판정)', () => {
  // 도쿄 2026-12-25 08:30
  const now = new Date('2026-12-24T23:30:00Z');
  assert.equal(snoozeTargetOk('2026-12-25', '08:20', now), false);
  assert.equal(snoozeTargetOk('2026-12-25', '08:30', now), false);
  assert.equal(snoozeTargetOk('2026-12-25', '08:40', now), true);
  assert.equal(snoozeTargetOk('2026-12-26', '00:00', now), true);
  assert.equal(snoozeTargetOk('2027-01-24', '08:30', now), true);
  assert.equal(snoozeTargetOk('2027-01-24', '08:40', now), false);
  assert.equal(snoozeTargetOk('2026-02-30', '09:00', now), false);
  assert.equal(snoozeTargetOk('bad', '09:00', now), false);
});

test('나중에: 고른 칸이 보이도록 줄을 옮길 자리 — 가운데에 두되 양 끝을 넘지 않는다', () => {
  // 칸 48 + 사이 6, 양옆 20, 보이는 너비 390, 24칸 → 내용 너비 20 + 24*54 - 6 + 20 = 1330
  const at = (index: number) => stripOffset({ x: 20 + index * 54, width: 48 }, 390, 1330);
  assert.equal(at(0), 0);
  assert.equal(at(9), 20 + 9 * 54 + 24 - 195);
  assert.equal(at(23), 1330 - 390);
  // 내용이 줄보다 짧으면 옮기지 않는다
  assert.equal(stripOffset({ x: 200, width: 48 }, 390, 300), 0);
});

test('결과 모름 안내는 보낼 것이 남아 있을 때만 — 글과 사진을 모두 비우면 숨긴다', () => {
  assert.equal(showsUnknownNotice({ unknown: true, sending: false, text: 'hello', photos: 0 }), true);
  assert.equal(showsUnknownNotice({ unknown: true, sending: false, text: '  ', photos: 1 }), true);
  assert.equal(showsUnknownNotice({ unknown: true, sending: false, text: ' \n', photos: 0 }), false);
  assert.equal(showsUnknownNotice({ unknown: true, sending: true, text: 'hello', photos: 0 }), false);
  assert.equal(showsUnknownNotice({ unknown: false, sending: false, text: 'hello', photos: 0 }), false);
});
