import "server-only";

import { requireAppSession } from "@/lib/app-api/auth";
import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import {
  GUEST_WRITE_LIMITS,
  GUEST_WRITE_REASON_ERROR,
  isGuestWriteReason,
  parseGuestNoteRequest,
  parseGuestPhotoUploadsRequest,
  parseGuestReplyPreviewRequest,
  parseGuestReplyRequest,
  parseGuestRetryRequest,
  parseGuestStateRequest,
  parseGuestTranslationRequest,
  parseGuestWriteId,
  type AppGuestPhotoUploadsSuccess,
  type AppGuestReplyPreviewSuccess,
  type AppGuestReplySuccess,
  type AppGuestStateSuccess,
  type AppGuestTranslationSuccess,
  type AppGuestWriteOk,
  type AppGuestWriteReason,
} from "@/lib/app-api/contract/guest-write";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { MAX_NOTE_CHARS, MAX_REPLY_CHARS } from "@/lib/guest-messages/inbox-model";
import { guestReadGate, type GuestReadAuth } from "@/lib/guest-messages/read-core";
import { REPLY_PHOTO_LIMITS } from "@/lib/guest-messages/reply-photos";
import {
  addGuestInternalNoteCore,
  guestWriteGate,
  prepareGuestReplyPhotoUploadCore,
  previewReplyTranslationCore,
  retryGuestOutboxCore,
  sendGuestReplyCore,
  setGuestConversationDoneCore,
  snoozeGuestConversationCore,
  translateGuestMessageCore,
  unsnoozeGuestConversationCore,
  type GuestMessageErrorKey,
  type PrepareGuestReplyPhotoUploadResult,
  type PreviewReplyTranslationResult,
  type SendGuestReplyResult,
  type TranslateResult,
} from "@/lib/guest-messages/write-core";
import { hasOrganizationContext } from "@/lib/session-context";

/**
 * R2-4 — 손님 메시지 쓰기 API 의 몸통. route 파일은 이 함수들만 부른다(docs/planning/23a §5 · §7).
 *
 * 여기에 **권한 규칙 · 업무 규칙은 없다** — 웹 액션과 같은 판정(`guestWriteGate` · 번역만 `guestReadGate`)과 같은 본체(`write-core`)를
 * 부른다. 그래서 반환값 · 부작용(활동 로그 · 넘긴 일 닫기 · 발송 큐 · 번역 사용량 · 동의/한도)이 웹과 같다. 다른 것은 셋:
 *  ① 세션이 쿠키가 아니라 Bearer 토큰에서 오고, **모든 주소가 `strict`** 다(호출마다 계정 정지 · 잠금을 다시 확인 — 손님 말 번역도
 *     바깥 서비스를 부르고 회사 사용량을 쓰므로 strict). ② 입력을 계약의 파서로 먼저 거른다(아는 칸의 틀린 모양 → `invalid_request`,
 *     모르는 칸은 무시 — 회사 id 를 넣어도 쓰지 않는다). ③ 본체의 오류 키를 계약의 `errorKey` + `reason` 으로 옮긴다.
 * 회사 id 는 요청에서 받지 않는다. 대화 · 메시지 · 발송 줄 · 사진 · 초안 · 넘긴 일 id 는 본체가 세션 회사 안에서 다시 확인한다.
 * 이 파일은 아무것도 기록하지 않는다(본체의 기록은 단계 이름과 오류 종류뿐 — 본문 · 손님 정보 없음).
 * 중복 발송 방지는 DB 함수(`guest_message_enqueue_reply`)가 한다 — 같은 회사 · 같은 키는 한 줄.
 */

// ── 계약 ↔ 서버 ──────────────────────────────────────────────────────────────────────────────────
// 계약 폴더는 서버 타입을 가져올 수 없어 모양을 손으로 적었다. 한쪽만 바뀌면 여기서 `tsc` 가 멈춘다(읽기 어댑터와 같은 방법).
type Expand<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer Item)[]
    ? Expand<Item>[]
    : T extends object
      ? { [K in keyof T]: Expand<T[K]> }
      : T;
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Same<A, B> = Exact<Expand<A>, Expand<B>>;
type Success<T> = Extract<T, { ok: true }>;

/** 본체의 오류 키 가운데 까닭(`reason`)으로 나가지 않는 것 — 이 넷뿐이어야 한다. 본체에 새 키가 생기면 여기서 멈춘다. */
type PlainErrorKey = Exclude<GuestMessageErrorKey, AppGuestWriteReason>;
const PLAIN_ERROR_KEYS: Record<PlainErrorKey, AppApiErrorKey> = {
  invalid: "invalid_request",
  forbidden: "forbidden",
  not_found: "not_found",
  failed: "failed",
};

const CONTRACT_MATCHES_SERVER: [
  Same<Success<SendGuestReplyResult>, AppGuestReplySuccess>,
  Same<Success<PrepareGuestReplyPhotoUploadResult>, AppGuestPhotoUploadsSuccess>,
  Same<Success<TranslateResult>, AppGuestTranslationSuccess>,
  Same<Success<PreviewReplyTranslationResult>, AppGuestReplyPreviewSuccess>,
  // 계약의 까닭 목록에 본체가 모르는 것이 없다(거꾸로는 `PLAIN_ERROR_KEYS` 가 본다).
  Exact<Exclude<AppGuestWriteReason, GuestMessageErrorKey>, never>,
  Exact<typeof GUEST_WRITE_LIMITS.replyMaxChars, typeof MAX_REPLY_CHARS>,
  Exact<typeof GUEST_WRITE_LIMITS.noteMaxChars, typeof MAX_NOTE_CHARS>,
  Exact<typeof GUEST_WRITE_LIMITS.photoMaxCount, typeof REPLY_PHOTO_LIMITS.maxCount>,
] = [true, true, true, true, true, true, true, true];
void CONTRACT_MATCHES_SERVER;

// ── 공통 ─────────────────────────────────────────────────────────────────────────────────────────

function failure(result: { ok: false; errorKey: GuestMessageErrorKey }): Response {
  const key = result.errorKey;
  if (isGuestWriteReason(key)) return appError(GUEST_WRITE_REASON_ERROR[key], { reason: key });
  return appError(PLAIN_ERROR_KEYS[key] ?? "failed");
}

type Allowed = { ok: true; auth: GuestReadAuth } | { ok: false; response: Response };

/**
 * 토큰(strict) → 세션 → 회사 맥락 → 권한. 입력은 이 뒤에 본다(권한 없는 사람에게 입력 오류를 알려 주지 않는다).
 * `need` — 쓰기는 답장 권한까지(`guestWriteGate`), 손님 말 번역만 보기 권한(`guestReadGate`). 웹 액션과 같은 가름이다.
 */
async function allow(request: Request, need: "write" | "view"): Promise<Allowed> {
  const context = await requireAppSession(request, "strict");
  if (!context.ok) return context;
  if (!hasOrganizationContext(context.value.session)) return { ok: false, response: appError("operator_only") };
  const gate = need === "write" ? guestWriteGate(context.value.session) : guestReadGate(context.value.session);
  if (!gate.ok) return { ok: false, response: failure(gate) };
  const { ok: _ok, ...auth } = gate;
  void _ok;
  return { ok: true, auth };
}

const BAD = () => appError("invalid_request");

// ── 주소별 ───────────────────────────────────────────────────────────────────────────────────────

/** `POST /conversations/:id/replies` — 답장을 발송 큐에. 같은 `idempotencyKey` 는 한 번만. */
export async function handleGuestReply(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "write");
  if (!allowed.ok) return allowed.response;
  const conversationId = parseGuestWriteId(rawId);
  if (!conversationId) return BAD();
  const body = await readJsonBody(request, GUEST_WRITE_LIMITS.replyBodyMaxChars);
  if (!body.ok) return BAD();
  const input = parseGuestReplyRequest(body.value);
  if (!input.ok) return BAD();
  const result = await sendGuestReplyCore(allowed.auth, { conversationId, ...input.value });
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestReplySuccess);
}

/** `POST /outbox/:id/retry` — 실패 · 결과 모름 줄 다시 보내기. */
export async function handleGuestOutboxRetry(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "write");
  if (!allowed.ok) return allowed.response;
  const outboxId = parseGuestWriteId(rawId);
  if (!outboxId) return BAD();
  const body = await readJsonBody(request);
  if (!body.ok) return BAD();
  const input = parseGuestRetryRequest(body.value);
  if (!input.ok) return BAD();
  const result = await retryGuestOutboxCore(allowed.auth, outboxId, { confirmUncertain: input.value.confirmUncertain });
  if (!result.ok) return failure(result);
  return appJson({ ok: true } satisfies AppGuestWriteOk);
}

/** `POST /conversations/:id/notes` — 내부 메모(손님에게 가지 않는다). */
export async function handleGuestNote(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "write");
  if (!allowed.ok) return allowed.response;
  const conversationId = parseGuestWriteId(rawId);
  if (!conversationId) return BAD();
  const body = await readJsonBody(request);
  if (!body.ok) return BAD();
  const input = parseGuestNoteRequest(body.value);
  if (!input.ok) return BAD();
  const result = await addGuestInternalNoteCore(allowed.auth, { conversationId, body: input.value.body });
  if (!result.ok) return failure(result);
  return appJson({ ok: true } satisfies AppGuestWriteOk);
}

/** `PUT /conversations/:id/state` — 처리 끝 · 되돌리기 · 나중에 · 풀기. */
export async function handleGuestState(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "write");
  if (!allowed.ok) return allowed.response;
  const conversationId = parseGuestWriteId(rawId);
  if (!conversationId) return BAD();
  const body = await readJsonBody(request);
  if (!body.ok) return BAD();
  const input = parseGuestStateRequest(body.value);
  if (!input.ok) return BAD();
  const action = input.value;
  if (action.action === "snooze") {
    const result = await snoozeGuestConversationCore(allowed.auth, conversationId, action.snooze);
    if (!result.ok) return failure(result);
    return appJson({ ok: true, snoozeUntil: result.snoozeUntil } satisfies AppGuestStateSuccess);
  }
  const result =
    action.action === "unsnooze"
      ? await unsnoozeGuestConversationCore(allowed.auth, conversationId)
      : await setGuestConversationDoneCore(allowed.auth, conversationId, action.action === "done");
  if (!result.ok) return failure(result);
  return appJson({ ok: true, snoozeUntil: null } satisfies AppGuestStateSuccess);
}

/** `POST /conversations/:id/photo-uploads` — 답장 사진 올릴 자리(서명된 올림 표). 사진 바이트는 이 서버를 지나지 않는다. */
export async function handleGuestPhotoUploads(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "write");
  if (!allowed.ok) return allowed.response;
  const conversationId = parseGuestWriteId(rawId);
  if (!conversationId) return BAD();
  const body = await readJsonBody(request);
  if (!body.ok) return BAD();
  const input = parseGuestPhotoUploadsRequest(body.value);
  if (!input.ok) return BAD();
  const { mimes } = input.value;
  const result = await prepareGuestReplyPhotoUploadCore(allowed.auth, { conversationId, count: mimes.length, mimes });
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestPhotoUploadsSuccess);
}

/** `POST /messages/:id/translation` — 손님 말 번역(보기 권한). 글은 서버가 DB 에서 읽는다. */
export async function handleGuestMessageTranslation(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "view");
  if (!allowed.ok) return allowed.response;
  const messageId = parseGuestWriteId(rawId);
  if (!messageId) return BAD();
  const body = await readJsonBody(request);
  if (!body.ok) return BAD();
  const input = parseGuestTranslationRequest(body.value);
  if (!input.ok) return BAD();
  const result = await translateGuestMessageCore(allowed.auth, messageId, input.value.lang);
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestTranslationSuccess);
}

/** `POST /conversations/:id/reply-preview` — 답장 번역 미리 보기. */
export async function handleGuestReplyPreview(request: Request, rawId: string): Promise<Response> {
  const allowed = await allow(request, "write");
  if (!allowed.ok) return allowed.response;
  const conversationId = parseGuestWriteId(rawId);
  if (!conversationId) return BAD();
  const body = await readJsonBody(request, GUEST_WRITE_LIMITS.replyBodyMaxChars);
  if (!body.ok) return BAD();
  const input = parseGuestReplyPreviewRequest(body.value);
  if (!input.ok) return BAD();
  const result = await previewReplyTranslationCore(allowed.auth, { conversationId, ...input.value });
  if (!result.ok) return failure(result);
  return appJson(result satisfies AppGuestReplyPreviewSuccess);
}
