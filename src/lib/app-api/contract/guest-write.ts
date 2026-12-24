// R2-4 — 손님 메시지 쓰기(`/api/app/v1/guest-messages/…`)의 주소 · 요청 · 응답 약속. 서버 모듈 없음(규칙은 `errors.ts` 머리).
//
// 웹 대화 화면이 서버 액션으로 하는 일과 같다 — 권한 · 부작용(활동 로그 · 넘긴 일 닫기 · 발송 큐 · 번역 사용량 · 동의/한도)은 서버가
// 웹과 같은 본체로 처리한다. 성공 응답 모양도 웹 액션의 반환값과 같다(서버 쪽 `src/lib/app-api/guest-write.ts` 가 컴파일 때 확인).
//
// 앱이 지킬 것
//  - **모든 주소는 `strict`** — 서버가 호출마다 계정 정지 · 잠금을 다시 확인한다. 403 `disabled` · `locked` 는 로그아웃,
//    503 `unavailable`(까닭 없음)은 「잠깐 뒤 다시」.
//  - 회사 id 는 보내지 않는다(세션의 회사). 주소의 id 는 그 회사 안에서 다시 확인된다 — 다른 회사 것 · 없는 것은 같은 404.
//  - **답장은 `idempotencyKey` 가 필수.** 글을 쓰기 시작할 때 `newGuestIdempotencyKey()` 로 하나 만들고, 그 답장이 끝날 때까지
//    (성공 응답을 받거나 사용자가 글 · 사진을 바꿀 때까지) 같은 키를 쓴다. 응답을 못 받았으면 **같은 키 · 같은 글 · 같은 사진**으로
//    다시 보낸다 — 서버는 한 번만 큐에 넣고 `duplicate: true` 로 첫 줄을 돌려준다. 같은 키에 다른 글 · 사진이면 409(`stale`).
//    글 · 사진을 바꾸면 새 키를 만든다. **키는 답장 하나의 것**이다 — 같은 키를 다른 대화에 쓰면 글이 같아도 409(`stale`)이고 아무것도
//    나가지 않는다(대화마다 새 키).
//  - **자동 재시도 금지**: 내부 메모(`notes`) · 다시 보내기(`retry`)는 키가 없다. 응답을 못 받았으면 대화를 다시 읽어 결과를 확인한 뒤
//    사용자가 다시 누르게 한다(메모는 두 줄이 될 수 있다). 상태 바꾸기 · 번역 · 미리 보기 · 사진 올릴 자리는 다시 불러도 된다.
//  - 본문 · 메모 · 번역할 글은 **몸통에만** 싣는다(주소 · 쿼리에 넣지 않는다). 그래서 쓰기 주소에 `GET` 이 없다.
//  - 오류는 `{ok:false, errorKey, reason?}`. **`reason` 이 있으면 그 까닭이 우선**이고(문구는 앱 사전), 모르는 `reason` 은
//    `errorKey` 의 기본 문구로 그린다. 새 까닭이 더해질 수 있다.
import type { AppApiError, AppApiErrorKey } from "./errors";
import { parseGuestConversationId } from "./guest-messages";

// ── 한도 ─────────────────────────────────────────────────────────────────────────────────────────

export const GUEST_WRITE_LIMITS = {
  /** 답장 글자 수(코드 포인트 — `Array.from(text).length`). 넘으면 400 `too_long`. */
  replyMaxChars: 4000,
  /** 내부 메모 글자 수(코드 포인트). */
  noteMaxChars: 2000,
  /** 답장 한 번의 사진 수. 넘으면 400 `too_many_photos`. */
  photoMaxCount: 5,
  /** 사진 한 장의 크기(바이트). 서버가 올라온 파일을 다시 잰다 — 넘으면 400 `photo_too_large`. */
  photoMaxBytes: 3 * 1024 * 1024,
  /**
   * 답장 · 미리 보기 요청 몸통의 크기(JSON 전체, **UTF-8 바이트** — 이름은 그대로 두었다). 넘으면 400(까닭 없음).
   * 이모지 4000자 답장 + 같은 길이 원문(32KB)이 들어가는 크기다.
   */
  replyBodyMaxChars: 64 * 1024,
  /** 중복 방지 키 길이. */
  idempotencyKeyMinLength: 8,
  idempotencyKeyMaxLength: 80,
} as const;

/** 손님 말을 볼 언어 · 직원 언어. */
export const GUEST_VIEW_LANGS = ["ko", "ja", "en"] as const;
export type AppGuestViewLang = (typeof GUEST_VIEW_LANGS)[number];

export const GUEST_SNOOZE_PRESETS = ["1h", "3h", "tomorrow9"] as const;
export type AppGuestSnoozePreset = (typeof GUEST_SNOOZE_PRESETS)[number];

/** 답장 사진 형식 — GIF 는 Airbnb 만(다른 채널이면 400 `photo_type`). */
export const GUEST_REPLY_PHOTO_MIMES = ["image/jpeg", "image/png", "image/gif"] as const;
export type AppGuestReplyPhotoMime = (typeof GUEST_REPLY_PHOTO_MIMES)[number];

// ── 오류의 까닭 ───────────────────────────────────────────────────────────────────────────────────

/**
 * 까닭(`reason`) → 함께 오는 `errorKey`. 웹 화면이 구분하는 것과 같은 목록이다.
 *  - 409 `conflict`: 지금 상태로는 안 됨 — 다시 읽거나(stale) 다른 길을 안내한다. 403 을 쓰지 않는 까닭: 앱은 403 에 화면을 비운다.
 *  - 400 `invalid_request`: 보낸 내용을 고치면 됨.
 *  - 429 `rate_limited`: 한도. 503 `unavailable`: 번역 서비스 고장 — 원문으로 보낼지 묻는다.
 */
export const GUEST_WRITE_REASON_ERROR = {
  /** 그 사이 바뀜 — 같은 키에 다른 글 · 사진, 이미 다시 보내는 중인 줄, 다시 보낼 수 없는 줄. 대화를 다시 읽는다. */
  stale: "conflict",
  /** 직접 예약 — 손님에게 보낼 통로가 없다(메모는 된다). */
  direct_booking: "conflict",
  /** 채널을 모름. */
  unknown_channel: "conflict",
  /** 사진을 보낼 수 없는 채널(Airbnb · Booking.com 만). */
  photo_channel: "conflict",
  /** 취소된 예약 — 사진을 보낼 수 없다. */
  booking_not_sendable: "conflict",
  /** 회사가 번역(바깥 서비스) 동의를 하지 않았거나 거뒀다. */
  translation_consent: "conflict",
  too_long: "invalid_request",
  too_many_photos: "invalid_request",
  /** 올린 사진이 없거나 이 대화의 것이 아님. */
  photo_missing: "invalid_request",
  photo_too_large: "invalid_request",
  photo_type: "invalid_request",
  /** AI 초안의 채우지 않은 빈칸(「[출입 비밀번호]」 등)이 남아 있다. */
  assist_placeholder: "invalid_request",
  /** 이번 달 번역 한도를 다 썼다. */
  translation_budget: "rate_limited",
  /** 번역 서비스가 답하지 않거나 그 언어로 번역할 수 없다. */
  translation_unavailable: "unavailable",
} as const satisfies Record<string, AppApiErrorKey>;

export type AppGuestWriteReason = keyof typeof GUEST_WRITE_REASON_ERROR;

/** 쓰기 주소의 오류 — `reason` 은 모르는 값일 수 있다(앞으로 더해진다). */
export type AppGuestWriteError = AppApiError & { reason?: AppGuestWriteReason | (string & {}) };

export function isGuestWriteReason(value: unknown): value is AppGuestWriteReason {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(GUEST_WRITE_REASON_ERROR, value);
}

// ── 요청 · 응답 ───────────────────────────────────────────────────────────────────────────────────

/** `POST …/conversations/:id/replies` */
export type AppGuestReplyRequest = {
  /** 필수 — 영문 · 숫자 · `-` 8~80자. `newGuestIdempotencyKey()`. */
  idempotencyKey: string;
  /** 손님에게 갈 글. 사진이 있으면 비워도 된다. */
  body?: string;
  /** 번역해서 보낼 때 직원이 쓴 원문(화면 표시용). */
  original?: string | null;
  /** 번역해서 보낼 때 고른 언어(미리 보기 응답의 `language`). */
  bodyLang?: string | null;
  /** AI 초안에서 시작한 답장이면 그 초안 id. */
  assistDraftId?: string | null;
  /** 올린 사진의 `path`(고른 순서). */
  photos?: string[] | null;
  /** 「넘긴 일」에서 보낼 때 그 줄 id. */
  handoffId?: string | null;
};
export type AppGuestReplyInput = {
  idempotencyKey: string;
  body: string;
  original: string | null;
  bodyLang: string | null;
  assistDraftId: string | null;
  photos: string[] | null;
  handoffId: string | null;
};
export type AppGuestReplySuccess = {
  ok: true;
  outboxId: string;
  /** 같은 키로 이미 받은 답장 — 새로 넣지 않았다. */
  duplicate: boolean;
  /** false 면 큐에만 들어갔다(회사 · 서버의 발송이 꺼져 있음) — 화면은 「발송 대기」로 그린다. */
  sendEnabled: boolean;
  /** 이 답장으로 함께 닫힌 「넘긴 일」(첫 번째). 없으면 null. */
  closedHandoffId: string | null;
  closedHandoffIds?: string[];
};
export type AppGuestReplyResponse = AppGuestReplySuccess | AppGuestWriteError;

/** `POST …/outbox/:id/retry` — 몸통은 비워도 된다. 결과를 모르는 줄(`uncertain`)은 사용자가 확인한 뒤 `confirmUncertain: true`. */
export type AppGuestRetryRequest = { confirmUncertain?: boolean };
export type AppGuestRetryInput = { confirmUncertain: boolean };

/** `POST …/conversations/:id/notes` — 손님에게 가지 않는 내부 메모. **자동 재시도 금지.** */
export type AppGuestNoteRequest = { body: string };

/** `PUT …/conversations/:id/state` */
export type AppGuestStateRequest =
  | { action: "done" | "reopen" | "unsnooze" }
  | { action: "snooze"; preset: AppGuestSnoozePreset }
  /** 직접 고르기 — 회사 기준(도쿄) 날짜 `YYYY-MM-DD` · 시각 `HH:MM`. 지난 시각 · 30일 넘음은 400. */
  | { action: "snooze"; date: string; time: string };
export type AppGuestStateInput =
  | { action: "done" | "reopen" | "unsnooze" }
  | { action: "snooze"; snooze: { preset: AppGuestSnoozePreset } | { date: string; time: string } };
export type AppGuestStateSuccess = {
  ok: true;
  /** 「나중에」가 풀리는 시각(ISO). 그 밖의 동작은 null. */
  snoozeUntil: string | null;
};
export type AppGuestStateResponse = AppGuestStateSuccess | AppGuestWriteError;

/** `POST …/conversations/:id/photo-uploads` — 고른 순서대로 형식만 보낸다(장수 = 길이). */
export type AppGuestPhotoUploadsRequest = { mimes: string[] };
export type AppGuestPhotoUploadsSuccess = {
  ok: true;
  uploadId: string;
  /**
   * 고른 순서대로. 앱은 사진을 줄인 뒤(한 장 `maxBytes` 이하) Supabase 저장소에 바로 올린다:
   * `storage.from(bucket).uploadToSignedUrl(path, token, file, { contentType: mime })`. 다 올린 뒤 `path` 들을 답장의 `photos` 로.
   * `token` 은 그 자리에 한 번 올리는 표 — 기록하지 않는다.
   */
  uploads: Array<{ path: string; token: string; mime: AppGuestReplyPhotoMime }>;
  bucket: string;
  maxBytes: number;
};
export type AppGuestPhotoUploadsResponse = AppGuestPhotoUploadsSuccess | AppGuestWriteError;

/** `POST …/messages/:id/translation` — 손님 말을 내 언어(또는 `lang`)로. 몸통은 비워도 된다. 권한은 보기. */
export type AppGuestTranslationRequest = { lang?: AppGuestViewLang | null };
export type AppGuestTranslationInput = { lang: AppGuestViewLang | null };
export type AppGuestTranslationSuccess = { ok: true; text: string; cached: boolean };
export type AppGuestTranslationResponse = AppGuestTranslationSuccess | AppGuestWriteError;

/** `POST …/conversations/:id/reply-preview` — 보내기 전 번역 미리 보기. `targetLang` 을 비우면 손님 언어. */
export type AppGuestReplyPreviewRequest = { text: string; targetLang?: string | null };
export type AppGuestReplyPreviewInput = { text: string; targetLang: string | null };
export type AppGuestReplyPreviewSuccess = { ok: true; text: string; language: string };
export type AppGuestReplyPreviewResponse = AppGuestReplyPreviewSuccess | AppGuestWriteError;

/** 메모 · 다시 보내기의 성공. */
export type AppGuestWriteOk = { ok: true };
export type AppGuestWriteOkResponse = AppGuestWriteOk | AppGuestWriteError;

// ── 파서 ─────────────────────────────────────────────────────────────────────────────────────────
// 서버와 앱이 같은 판정을 쓴다. 아는 칸의 틀린 모양은 실패, 모르는 칸은 무시. 길이 · 장수 · 형식처럼 까닭이 따로 있는 것은
// 여기서 막지 않는다(서버가 `reason` 과 함께 답한다) — 몸통 크기만 넉넉히 막는다.

type Parsed<T> = { ok: true; value: T } | { ok: false };
const FAIL = { ok: false } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 없음 → null, 글 → 그 글, 그 밖 → false. */
function optionalText(raw: unknown, maxLength: number): string | null | false {
  if (raw === undefined || raw === null) return null;
  return typeof raw === "string" && raw.length <= maxLength ? raw : false;
}

function optionalId(raw: unknown): string | null | false {
  if (raw === undefined || raw === null) return null;
  return parseGuestConversationId(raw) ?? false;
}

const KEY_RE = /^[A-Za-z0-9-]{8,80}$/;

export function isGuestIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && KEY_RE.test(value);
}

/** 안전한 난수 16바이트를 주는 함수 — 예: `(n) => Crypto.getRandomBytes(n)`(expo-crypto). */
export type GuestRandomBytes = (length: number) => ArrayLike<number>;

/**
 * 새 중복 방지 키(영문 · 숫자 · `-`, 36자 — uuid 모양).
 *
 * 키가 겹치면 다른 답장이 「이미 보낸 것」으로 처리될 수 있어 **안전한 난수로만** 만든다(`Math.random` 을 쓰지 않는다).
 * - 인자 없이: 기기의 `crypto.randomUUID` → `crypto.getRandomValues` 차례로 쓴다. 둘 다 없으면 **던진다**(약한 키를 만들지 않는다).
 * - `randomBytes` 를 주면 그것만 쓴다 — 전역 `crypto` 가 없는 기기(React Native)는 앱이 난수 함수를 넣는다.
 *   16바이트(각 0~255 정수)를 돌려주지 않으면 던진다.
 */
export function newGuestIdempotencyKey(randomBytes?: GuestRandomBytes): string {
  const cryptoObject = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (!randomBytes && typeof cryptoObject?.randomUUID === "function") return cryptoObject.randomUUID();
  let source: ArrayLike<number>;
  if (randomBytes) source = randomBytes(16);
  else if (typeof cryptoObject?.getRandomValues === "function") source = cryptoObject.getRandomValues(new Uint8Array(16));
  else throw new Error("secure_random_unavailable");
  const bytes: number[] = [];
  for (let i = 0; i < 16; i += 1) {
    const value = source?.[i];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) throw new Error("secure_random_invalid");
    bytes.push(value);
  }
  // uuid v4 자리 표시(판 · 변형 비트) — 서버는 모양만 본다.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 주소의 id(대화 · 메시지 · 발송 줄) — uuid 가 아니면 null. */
export const parseGuestWriteId = parseGuestConversationId;

const PHOTO_PATH_MAX = 400;
/** 장수는 서버가 판정한다(`too_many_photos`) — 여기는 몸통이 터무니없이 큰 것만 막는다. */
const PHOTO_LIST_MAX = 20;

export function parseGuestReplyRequest(body: unknown): Parsed<AppGuestReplyInput> {
  if (!isRecord(body)) return FAIL;
  if (!isGuestIdempotencyKey(body.idempotencyKey)) return FAIL;
  const text = body.body === undefined || body.body === null ? "" : body.body;
  if (typeof text !== "string") return FAIL;
  const original = optionalText(body.original, GUEST_WRITE_LIMITS.replyBodyMaxChars);
  const bodyLang = optionalText(body.bodyLang, 20);
  const assistDraftId = optionalId(body.assistDraftId);
  const handoffId = optionalId(body.handoffId);
  if (original === false || bodyLang === false || assistDraftId === false || handoffId === false) return FAIL;
  let photos: string[] | null = null;
  if (body.photos !== undefined && body.photos !== null) {
    if (!Array.isArray(body.photos) || body.photos.length > PHOTO_LIST_MAX) return FAIL;
    if (!body.photos.every((path): path is string => typeof path === "string" && path.length > 0 && path.length <= PHOTO_PATH_MAX)) return FAIL;
    photos = body.photos.length > 0 ? [...body.photos] : null;
  }
  return { ok: true, value: { idempotencyKey: body.idempotencyKey, body: text, original, bodyLang, assistDraftId, photos, handoffId } };
}

export function parseGuestRetryRequest(body: unknown): Parsed<AppGuestRetryInput> {
  if (body === undefined || body === null) return { ok: true, value: { confirmUncertain: false } };
  if (!isRecord(body)) return FAIL;
  const confirm = body.confirmUncertain;
  if (confirm !== undefined && confirm !== null && typeof confirm !== "boolean") return FAIL;
  return { ok: true, value: { confirmUncertain: confirm === true } };
}

export function parseGuestNoteRequest(body: unknown): Parsed<AppGuestNoteRequest> {
  if (!isRecord(body) || typeof body.body !== "string" || !body.body.trim()) return FAIL;
  return { ok: true, value: { body: body.body } };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

export function parseGuestStateRequest(body: unknown): Parsed<AppGuestStateInput> {
  if (!isRecord(body)) return FAIL;
  const { action } = body;
  if (action === "done" || action === "reopen" || action === "unsnooze") return { ok: true, value: { action } };
  if (action !== "snooze") return FAIL;
  const hasPreset = body.preset !== undefined && body.preset !== null;
  const hasCustom = (body.date !== undefined && body.date !== null) || (body.time !== undefined && body.time !== null);
  if (hasPreset === hasCustom) return FAIL;
  if (hasPreset) {
    const preset = GUEST_SNOOZE_PRESETS.find((item) => item === body.preset);
    return preset ? { ok: true, value: { action, snooze: { preset } } } : FAIL;
  }
  const { date, time } = body;
  if (typeof date !== "string" || typeof time !== "string" || !DATE_RE.test(date) || !TIME_RE.test(time)) return FAIL;
  return { ok: true, value: { action, snooze: { date, time } } };
}

export function parseGuestPhotoUploadsRequest(body: unknown): Parsed<AppGuestPhotoUploadsRequest> {
  if (!isRecord(body) || !Array.isArray(body.mimes)) return FAIL;
  const { mimes } = body;
  if (mimes.length < 1 || mimes.length > PHOTO_LIST_MAX) return FAIL;
  if (!mimes.every((mime): mime is string => typeof mime === "string" && mime.length > 0 && mime.length <= 60)) return FAIL;
  return { ok: true, value: { mimes: [...mimes] } };
}

export function parseGuestTranslationRequest(body: unknown): Parsed<AppGuestTranslationInput> {
  if (body === undefined || body === null) return { ok: true, value: { lang: null } };
  if (!isRecord(body)) return FAIL;
  if (body.lang === undefined || body.lang === null) return { ok: true, value: { lang: null } };
  const lang = GUEST_VIEW_LANGS.find((item) => item === body.lang);
  return lang ? { ok: true, value: { lang } } : FAIL;
}

export function parseGuestReplyPreviewRequest(body: unknown): Parsed<AppGuestReplyPreviewInput> {
  if (!isRecord(body) || typeof body.text !== "string" || !body.text.trim()) return FAIL;
  const targetLang = optionalText(body.targetLang, 20);
  if (targetLang === false || targetLang === "") return FAIL;
  return { ok: true, value: { text: body.text, targetLang } };
}

// ── 주소 ─────────────────────────────────────────────────────────────────────────────────────────

const BASE = "/api/app/v1/guest-messages";

/** id 는 uuid 만 — 아니면 던진다(주소에 다른 글이 실리지 않게). */
function idPath(prefix: string, id: string, suffix: string): string {
  const parsed = parseGuestWriteId(id);
  if (!parsed) throw new Error("guest write path: id is not a uuid");
  return `${BASE}/${prefix}/${parsed}/${suffix}`;
}

/** `POST` 답장. */
export const guestRepliesPath = (conversationId: string) => idPath("conversations", conversationId, "replies");
/** `POST` 내부 메모. */
export const guestNotesPath = (conversationId: string) => idPath("conversations", conversationId, "notes");
/** `PUT` 처리 끝 · 되돌리기 · 나중에 · 풀기. */
export const guestStatePath = (conversationId: string) => idPath("conversations", conversationId, "state");
/** `POST` 사진 올릴 자리. */
export const guestPhotoUploadsPath = (conversationId: string) => idPath("conversations", conversationId, "photo-uploads");
/** `POST` 답장 번역 미리 보기. */
export const guestReplyPreviewPath = (conversationId: string) => idPath("conversations", conversationId, "reply-preview");
/** `POST` 다시 보내기 — id 는 대화 응답의 `messages[].outbox.id`. */
export const guestOutboxRetryPath = (outboxId: string) => idPath("outbox", outboxId, "retry");
/** `POST` 손님 말 번역 — id 는 메시지 id. */
export const guestMessageTranslationPath = (messageId: string) => idPath("messages", messageId, "translation");
