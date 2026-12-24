import assert from 'node:assert/strict';
import { test } from 'node:test';

import { guestCopyFor } from '../../i18n/copy';
import {
  languageName,
  autoRunStatusText,
  bookingStateLabel,
  durationLabel,
  formatDay,
  formatShortRange,
  formatTime,
  formatWhen,
  guestsText,
  hostFoot,
  lastLineText,
  nightsText,
  outboxErrorKey,
  searchHitText,
  waitBadge,
} from '../format';
import { messageOf, reservationOf, rowOf } from './fixtures';

const ko = guestCopyFor('ko');
const en = guestCopyFor('en');
const NOW = new Date('2026-12-23T03:00:00.000Z'); // 도쿄 12:00

test('기다린 시간은 분 · 시간 · 날로 바뀐다', () => {
  assert.equal(durationLabel(5, ko), ko.waitMinutes.replace('{n}', '5'));
  assert.equal(durationLabel(120, ko), ko.waitHoursOnly.replace('{h}', '2'));
  assert.equal(durationLabel(125, ko), ko.waitHours.replace('{h}', '2').replace('{m}', '5'));
  assert.equal(durationLabel(3000, ko), ko.waitDays.replace('{d}', '2'));
});

test('줄 오른쪽 글: 처리 끝 · 나중에 · 기다림(1시간 넘으면 급함) · 1분 안 됨은 빈 글', () => {
  assert.deepEqual(waitBadge(rowOf(1, { status: 'done' }), ko, 'ko', NOW), { text: ko.stateDone, tone: 'muted' });
  const snoozed = waitBadge(rowOf(1, { status: 'snoozed', snoozeUntil: '2026-12-23T09:00:00.000Z' }), ko, 'ko', NOW);
  assert.equal(snoozed.tone, 'muted');
  assert.ok(snoozed.text.includes('6:00'), snoozed.text);
  const long = waitBadge(rowOf(1, { lastGuestAt: '2026-12-23T01:00:00.000Z' }), ko, 'ko', NOW);
  assert.equal(long.tone, 'urgent');
  const short = waitBadge(rowOf(1, { lastGuestAt: '2026-12-23T02:50:00.000Z' }), ko, 'ko', NOW);
  assert.equal(short.tone, 'muted');
  assert.equal(waitBadge(rowOf(1, { lastGuestAt: '2026-12-23T02:59:40.000Z' }), ko, 'ko', NOW).text, '');
});

test('마지막 줄: 기다리는 손님 말은 그대로, 그 밖은 누가 한 말인지 붙인다 · 사진만이면 「사진」', () => {
  assert.equal(lastLineText(rowOf(1), ko, NOW), 'hello 1');
  const replied = rowOf(1, { status: 'done', lastLine: { direction: 'host', body: 'ok' } });
  assert.equal(lastLineText(replied, ko, NOW), ko.prefixReply.replace('{text}', 'ok'));
  const photo = rowOf(1, { lastLine: { direction: 'guest', body: '<a href="https://a0.muscache.com/im/pictures/abc/photo.jpg">photo</a>' } });
  assert.equal(lastLineText(photo, ko, NOW), ko.photoLabel);
  assert.equal(lastLineText(rowOf(1, { lastLine: null, replyBlock: 'direct_booking' }), ko, NOW), ko.directNoReply);
  assert.equal(lastLineText(rowOf(1, { lastLine: null }), ko, NOW), '');
});

test('예약 상태: 취소 먼저 · 오늘 체크인(도쿄) · 숙박 중 · 모르는 값은 그 밖', () => {
  assert.equal(bookingStateLabel(rowOf(1, { bookingStatus: 'cancelled' }), ko, NOW), ko.statusCancelled);
  assert.equal(bookingStateLabel(rowOf(1, { checkInDate: '2026-12-23', checkOutDate: '2026-12-25' }), ko, NOW), ko.statusCheckinToday);
  assert.equal(bookingStateLabel(rowOf(1), ko, NOW), ko.statusStaying);
  assert.equal(bookingStateLabel(rowOf(1, { bookingStatus: 'inquiry' }), ko, NOW, true), ko.statusInquiryLong);
  assert.equal(bookingStateLabel(rowOf(1, { bookingStatus: 'weird', checkInDate: null }), ko, NOW), ko.statusOther);
});

test('시각은 도쿄 기준', () => {
  assert.ok(formatTime('2026-12-23T03:05:00.000Z', 'en').startsWith('12:05'));
  assert.ok(formatWhen('2026-12-24T00:00:00.000Z', 'en', NOW).includes('12/24'));
  assert.equal(formatDay('2026-12-23', 'ko', NOW, ko), ko.dayToday);
  assert.equal(formatDay('2026-12-22', 'ko', NOW, ko), ko.dayYesterday);
  assert.ok(formatDay('2026-12-01', 'en', NOW, en).includes('December 1'));
  assert.equal(formatShortRange('2026-12-20', '2026-12-25'), '12/20–12/25');
  assert.equal(formatShortRange(null, '2026-12-25'), null);
});

test('보낸 글 아래 줄: 보냄 · 기다림 · 실패(까닭) · 확인 못 함', () => {
  const sent = hostFoot(messageOf(1, { direction: 'host' }), { copy: ko, locale: 'ko', channel: 'Airbnb', sendEnabled: true });
  assert.equal(sent.urgent, false);
  assert.ok(sent.text.endsWith(ko.sentLabel));
  const outbox = { id: 'o', kind: 'reply', status: 'failed', errorCode: 'rate_limited', nextTryAt: null, retryable: true, locked: false } as const;
  const failed = hostFoot(messageOf(1, { direction: 'host', outbox: { ...outbox } as never }), { copy: ko, locale: 'ko', channel: 'Airbnb', sendEnabled: true });
  assert.deepEqual(failed, { text: `${ko.failedLabel} · ${ko.errRateLimited}`, urgent: true, icon: 'alert' });
  const queued = hostFoot(messageOf(1, { direction: 'host', outbox: { ...outbox, status: 'queued', errorCode: null } as never }), {
    copy: ko,
    locale: 'ko',
    channel: 'Airbnb',
    sendEnabled: false,
  });
  assert.deepEqual(queued, { text: `${ko.queuedLabel} · ${ko.queuedHintDisabled}`, urgent: false, icon: 'clock' });
});

test('보내기 오류 코드 → 문구 키(모르는 코드는 그 밖)', () => {
  assert.equal(outboxErrorKey('provider_rejected'), 'rejected');
  assert.equal(outboxErrorKey('http_403'), 'rejected');
  assert.equal(outboxErrorKey('missing_env'), 'notConfigured');
  assert.equal(outboxErrorKey(null), 'other');
  assert.equal(outboxErrorKey('brand_new_code'), 'other');
});

test('자동 안내 상태: 큐 상태가 먼저 · 빈 값은 급함 · 모르는 값에도 멈추지 않는다', () => {
  const base = { status: 'scheduled', skipReason: null, outboxStatus: null, missingVariables: [] } as const;
  assert.deepEqual(autoRunStatusText(base, ko), { text: ko.autoRunScheduled, urgent: false });
  assert.deepEqual(autoRunStatusText({ ...base, status: 'queued', outboxStatus: 'failed' }, ko), { text: ko.autoRunFailed, urgent: true });
  const blocked = autoRunStatusText({ ...base, status: 'skipped', skipReason: 'empty_variable', missingVariables: ['wifi_name', 'x_new'] }, ko);
  assert.deepEqual(blocked, { text: ko.autoRunBlocked.replace('{fields}', `${ko.fieldWifiName} · x_new`), urgent: true });
  assert.deepEqual(autoRunStatusText({ ...base, status: 'skipped', skipReason: 'past_due' }, ko), { text: ko.autoSkipPast, urgent: false });
  assert.deepEqual(autoRunStatusText({ ...base, status: 'future_value' as never }, ko), { text: ko.autoRunCancelled, urgent: false });
});

test('예약 요약 글: 박 수 · 인원 · 검색에서 맞은 곳', () => {
  assert.equal(nightsText(reservationOf({ nights: 1 }), en), en.nightOne);
  assert.equal(nightsText(reservationOf({ nights: 3 }), en), en.nights.replace('{n}', '3'));
  assert.equal(nightsText(reservationOf({ nights: null }), en), null);
  assert.equal(guestsText(reservationOf({ adults: 2, children: 1 }), en), `${en.adults.replace('{n}', '2')} · ${en.children.replace('{n}', '1')}`);
  assert.equal(guestsText(reservationOf({ adults: null, totalGuests: 3 }), en), en.guestsTotal.replace('{n}', '3'));
  assert.equal(guestsText(reservationOf({ adults: null, totalGuests: null }), en), null);
  assert.equal(searchHitText(['name', 'message'], ko), ko.searchMatched.replace('{hits}', `${ko.searchHitName} · ${ko.searchHitMessage}`));
});

test('언어 이름 — 기기가 Intl.DisplayNames 를 몰라도 코드가 아니라 이름으로 보여 준다', () => {
  const intl = Intl as unknown as { DisplayNames?: unknown };
  const kept = intl.DisplayNames;
  intl.DisplayNames = undefined;
  try {
    assert.equal(languageName('en', 'ko'), '영어');
    assert.equal(languageName('ja', 'ko'), '일본어');
    assert.equal(languageName('ko', 'ja'), '韓国語');
    assert.equal(languageName('zh-hant', 'en'), 'Traditional Chinese');
    assert.equal(languageName('xx', 'ko'), 'xx');
    assert.equal(languageName(null, 'ko'), null);
  } finally {
    intl.DisplayNames = kept;
  }
});
