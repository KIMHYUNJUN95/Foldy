// 메시지 쓰기 화면의 판정 — 웹(gm-parts · inbox-model · reply-photos · gm-format)의 규칙을 옮긴 순수 로직.
import { GUEST_VIEW_LANGS, GUEST_WRITE_LIMITS, type AppGuestMessage, type AppGuestMessageOutbox } from '../core/contract';
import { fill, type Copy, type GuestCopy } from '../i18n/copy';
import { parseMessageBody } from './body';
import { outboxErrorKey } from './format';
import { tokyoDateKey } from './model';
import { charCount, type DraftMode } from './write';

/** 번역 서비스가 아는 손님 언어(웹 `deeplTargetFor` 와 같은 목록). */
const TRANSLATABLE = new Set([
  'ko',
  'ja',
  'en',
  'zh',
  'zh-hant',
  'fr',
  'de',
  'es',
  'it',
  'pt',
  'nl',
  'pl',
  'ru',
  'id',
  'tr',
  'sv',
  'da',
  'fi',
  'nb',
  'no',
  'cs',
  'uk',
  'el',
  'hu',
  'ro',
  'bg',
  'sk',
  'sl',
  'et',
  'lv',
  'lt',
  'ar',
]);

function canTranslateReply(staffLocale: string, guestLanguage: string | null): guestLanguage is string {
  if (!guestLanguage || !TRANSLATABLE.has(guestLanguage)) return false;
  return guestLanguage !== staffLocale && !(guestLanguage.startsWith('zh') && staffLocale.startsWith('zh'));
}

/** 답장을 번역해서 보낼 수 있는 언어 — 손님 언어(번역할 수 있을 때) 먼저, 그다음 ko · ja · en 중 직원 언어가 아닌 것. */
export function replyTargets(staffLocale: string, guestLanguage: string | null): string[] {
  const out: string[] = [];
  if (canTranslateReply(staffLocale, guestLanguage)) out.push(guestLanguage);
  for (const lang of GUEST_VIEW_LANGS) if (lang !== staffLocale && !out.includes(lang)) out.push(lang);
  return out;
}

/** 사진을 보낼 수 있는 채널 — 앱은 언제나 JPEG 로 줄여 보내므로 두 채널 모두 받는다. */
export function photoChannelOk(channel: string | null | undefined): boolean {
  return channel === 'airbnb' || channel === 'booking';
}

export type PhotoBlock = 'note' | 'channel' | 'cancelled' | null;

/** 지금 사진을 붙일 수 없는 까닭. 막혀도 이미 붙인 사진은 지우지 않는다(답장으로 돌아오면 다시 쓴다). */
export function photoBlock(input: { mode: DraftMode; bookingStatus: string | null; channel: string | null }): PhotoBlock {
  if (input.mode === 'note') return 'note';
  if (!photoChannelOk(input.channel)) return 'channel';
  return input.bookingStatus?.trim().toLowerCase() === 'cancelled' ? 'cancelled' : null;
}

/** 「다시 보내기」를 보여 줄까 — 자동 안내 줄은 관리 권한도 있어야 한다(서버와 같은 규칙, 마지막 판정은 서버). */
export function canRetryOutbox(outbox: AppGuestMessageOutbox | null, can: { canReply: boolean; canManage: boolean }): boolean {
  if (!outbox || !can.canReply || outbox.locked) return false;
  if (outbox.kind === 'auto' && !can.canManage) return false;
  if (outbox.status === 'failed' && outboxErrorKey(outbox.errorCode) === 'rejected') return true;
  return (outbox.status === 'failed' || outbox.status === 'uncertain') && outbox.retryable;
}

/** 쓰기 오류 → 문구. 서버의 `reason` 이 있으면 그것, 없으면 오류 키. */
export function writeErrorText(code: string, copy: GuestCopy, t: Copy, mode: DraftMode = 'reply'): string {
  switch (code) {
    case 'forbidden':
      return copy.forbidden;
    case 'too_long':
      return fill(copy.tooLong, { n: mode === 'note' ? GUEST_WRITE_LIMITS.noteMaxChars : GUEST_WRITE_LIMITS.replyMaxChars });
    case 'stale':
      return copy.stale;
    case 'direct_booking':
      return copy.errDirectBooking;
    case 'unknown_channel':
      return copy.errUnknownChannel;
    case 'assist_placeholder':
      return copy.errAssistPlaceholder;
    case 'not_found':
      return copy.notFound;
    case 'translation_budget':
      return copy.translateBudget;
    case 'translation_consent':
      return copy.translateConsent;
    case 'translation_unavailable':
      return copy.translateFailed;
    case 'photo_channel':
      return copy.errPhotoChannel;
    case 'booking_not_sendable':
      return copy.errBookingNotSendable;
    case 'too_many_photos':
      return fill(copy.errTooManyPhotos, { n: GUEST_WRITE_LIMITS.photoMaxCount });
    case 'photo_missing':
      return copy.errPhotoMissing;
    case 'photo_too_large':
      return fill(copy.errPhotoTooLarge, { n: Math.round(GUEST_WRITE_LIMITS.photoMaxBytes / (1024 * 1024)) });
    case 'photo_type':
      return copy.errPhotoType;
    case 'offline':
      return t.errNetwork;
    case 'maintenance':
      return t.pauseBody;
    default:
      return copy.actionFailed;
  }
}

export function translationFailureText(code: string, copy: GuestCopy): string {
  if (code === 'translation_consent') return copy.translateConsent;
  if (code === 'translation_budget') return copy.translateBudget;
  return copy.translateFailed;
}

/** 답장 번역 미리 보기가 안 됐을 때 — 「원문 그대로 보낼까요?」를 묻는 말. */
export function previewFailureText(code: string, copy: GuestCopy): string {
  if (code === 'too_long') return fill(copy.previewTooLong, { n: GUEST_WRITE_LIMITS.replyMaxChars });
  if (code === 'translation_consent') return copy.translateConsentAsk;
  if (code === 'translation_budget') return copy.translateBudgetAsk;
  if (code === 'assist_placeholder') return copy.errAssistPlaceholder;
  return copy.translateFailedAsk;
}

/** 번역에 보내는 글 — 링크는 글만, 사진 자리는 줄바꿈. 주소는 보내지 않는다. */
export function textForTranslation(body: string | null | undefined): string {
  let out = '';
  for (const segment of parseMessageBody(body)) {
    if (segment.type === 'image') out += '\n';
    else if (segment.type === 'link') out += segment.label;
    else out += segment.text;
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** 손님 글의 번역 — 서버가 같이 준 것(화면 언어와 같을 때만) 또는 이 화면에서 받은 것. */
export function translationView(
  message: Pick<AppGuestMessage, 'body' | 'bodyTranslated' | 'translatedLang'>,
  locale: string,
  fetched: string | undefined,
): { translated: string | null; canAsk: boolean } {
  const translated = fetched ?? (message.bodyTranslated && message.translatedLang === locale ? message.bodyTranslated : null);
  if (translated) return { translated, canAsk: false };
  return { translated: null, canAsk: textForTranslation(message.body).length > 0 };
}

/** 「보냈는지 확인하지 못했다」 안내 — 보낼 것이 남아 있을 때만. 글과 사진을 모두 비웠으면 숨긴다(새로 쓰면 묻는 규칙은 그대로). */
export function showsUnknownNotice(input: { unknown: boolean; sending: boolean; text: string; photos: number }): boolean {
  return input.unknown && !input.sending && (input.text.trim().length > 0 || input.photos > 0);
}

export function canSendNow(input: { mode: DraftMode; text: string; photos: number; gate: 'ready' | 'busy' | 'failed'; replyBlock: string | null; pending: boolean }): boolean {
  if (input.pending) return false;
  const has = input.text.trim().length > 0;
  if (input.mode === 'note') return has && charCount(input.text) <= GUEST_WRITE_LIMITS.noteMaxChars;
  if (input.replyBlock || input.gate !== 'ready') return false;
  return (has || input.photos > 0) && charCount(input.text) <= GUEST_WRITE_LIMITS.replyMaxChars;
}

export const SNOOZE_MAX_DAYS = 30;

/** 「나중에」 날짜 — 도쿄 날짜로 오늘부터 30일 뒤까지(웹과 같은 범위). */
export function snoozeDays(now: Date): string[] {
  const out: string[] = [];
  for (let offset = 0; offset <= SNOOZE_MAX_DAYS; offset += 1) out.push(tokyoDateKey(new Date(now.getTime() + offset * 86_400_000)));
  return out;
}

/** 시 · 분 입력 → `HH:MM`, 틀리면 null. */
export function snoozeTimeOf(hour: string, minute: string): string | null {
  if (!/^\d{1,2}$/.test(hour.trim()) || !/^\d{1,2}$/.test(minute.trim())) return null;
  const h = Number(hour);
  const m = Number(minute);
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 고른 날짜 · 시각(도쿄)이 지금보다 뒤이고 30일 안인가 — 서버 · 웹과 같은 판정이라 보내기 전에 알려 줄 수 있다. */
export function snoozeTargetOk(date: string, time: string, now: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return false;
  const start = Date.parse(`${date}T${time}:00+09:00`);
  if (Number.isNaN(start) || tokyoDateKey(new Date(start)) !== date) return false;
  const gap = start - now.getTime();
  return gap > 0 && gap <= SNOOZE_MAX_DAYS * 86_400_000;
}

/** 가로 줄에서 고른 칸을 가운데에 두는 스크롤 자리(양 끝은 넘지 않는다). */
export function stripOffset(chip: { x: number; width: number }, viewWidth: number, contentWidth: number): number {
  const max = Math.max(0, contentWidth - viewWidth);
  return Math.min(max, Math.max(0, Math.round(chip.x + chip.width / 2 - viewWidth / 2)));
}
