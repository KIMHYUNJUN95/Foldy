import "server-only";

/**
 * R2-4 — 손님 메시지 **쓰기**의 몸통(답장 · 다시 보내기 · 내부 메모 · 처리 끝 · 나중에 · 사진 올릴 자리 · 번역 두 가지).
 * 웹 서버 액션(`src/actions/guest-messages.ts`)과 직원 앱 API(`/api/app/v1/guest-messages/*`)가 같이 부른다(planning/23a §5).
 *
 * - 여기는 **판정이 끝난 사람**(`GuestReadAuth`)을 받는다. 판정은 `guestWriteGate`(보기 + `guest_messages.reply`) ·
 *   번역 보기만 `guestReadGate`(보기). 세션을 어디서 얻는지(쿠키 · Bearer 토큰)만 부르는 쪽이 다르다.
 * - 쓰기는 service_role 로, **조직 필터를 항상 명시**한다. 조직 id 는 언제나 판정 결과에서 온다(요청 값을 쓰지 않는다).
 * - 부작용(활동 로그 · 넘긴 일 자동 닫기 · 큐 실행 · 번역 사용량 · 동의/한도 검사)은 웹과 앱이 한 벌이다 — 여기서만 한다.
 * - 기록(console)에는 단계 이름과 오류 종류만. 답장 · 메모 글, 손님 정보는 남기지 않는다.
 * - `revalidatePath` 를 부르지 않는다(2026-11-20, 47 §5-9) — 화면이 쓰기 뒤 스스로 고친다.
 */

import { after } from "next/server";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { closeOpenHandoffForConversation } from "@/lib/ai-handoffs/server";
import { loadDraftProfile } from "@/lib/ai/org-settings-server";
import { ASSIST_PLACEHOLDER_LABELS, hasUnfilledPlaceholder } from "@/lib/guest-messages/ai-assist-model";
import { attachReplyToPairs, draftPlaceholdersFor, recordAssistSent } from "@/lib/guest-messages/ai-assist-server";
import { hasVoyageKey } from "@/lib/guest-messages/ai-config";
import {
  MAX_NOTE_CHARS,
  MAX_REPLY_CHARS,
  UUID_RE,
  deeplTargetFor,
  defaultReplyTarget,
  isAllowedReplyTarget,
  isRetryableOutbox,
  isStaffViewLang,
  isValidIdempotencyKey,
  normalizeGuestLanguage,
  replyBlockReason,
  resolveSnoozeUntil,
  toChannelKey,
  type SnoozeInput,
} from "@/lib/guest-messages/inbox-model";
import { loadConversationRow } from "@/lib/guest-messages/inbox-server";
import { messageTextForTranslation } from "@/lib/guest-messages/message-body";
import { GUEST_MEDIA_BUCKET } from "@/lib/guest-messages/message-media";
import { isGuestMessageSendEnabled, runGuestOutbox } from "@/lib/guest-messages/outbox-runner";
import { guestReadGate, guestVisibilityOf, type GuestReadAuth } from "@/lib/guest-messages/read-core";
import {
  REPLY_PHOTO_LIMITS,
  isPhotoSendableChannel,
  isReplyPhotoMime,
  isReplyPhotoMimeForChannel,
  replyPhotoPath,
  validateReplyPhotoPaths,
  type ReplyPhotoMime,
} from "@/lib/guest-messages/reply-photos";
import { cancelledConversationIds, verifyReplyPhotoObjects } from "@/lib/guest-messages/reply-photos-server";
import { readReplyPreview, replyPreviewKey, writeReplyPreview } from "@/lib/guest-messages/reply-preview-cache";
import { splitReplySignature } from "@/lib/guest-messages/reply-signature";
import { guestStepError, logGuestFailure } from "@/lib/guest-messages/safe-log";
import { scheduleCloseGuestStalledIncidents } from "@/lib/notifications/sources/guest-messages";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { createTranslationBudget, deeplTranslate } from "@/lib/review-translate";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

const ALL_ASSIST_PLACEHOLDERS = Object.values(ASSIST_PLACEHOLDER_LABELS).flatMap((labels) => Object.values(labels));

export type GuestMessageErrorKey =
  | "forbidden"
  | "invalid"
  | "not_found"
  | "direct_booking"
  | "unknown_channel"
  | "too_long"
  | "stale"
  | "failed"
  | "translation_unavailable"
  | "translation_budget"
  | "translation_consent"
  /** AI 초안의 채우지 않은 자리 표시(「[출입 비밀번호]」 등)가 남은 채 보내려 함 — 49 §4. */
  | "assist_placeholder"
  /** 사진 답장(47 §4-1): Airbnb · Booking.com 이 아님 · 취소된 예약 · 6장 이상 · 올린 사진이 없음 · 3MB 넘음 · JPEG/PNG 아님. */
  | "photo_channel"
  | "booking_not_sendable"
  | "too_many_photos"
  | "photo_missing"
  | "photo_too_large"
  | "photo_type";

export type GuestWriteFailure = Failure;
type Failure = { ok: false; errorKey: GuestMessageErrorKey };
type Ok = { ok: true };
export type GuestWriteOk = Ok;

/** 쓰기 판정 — 읽기 판정(`guestReadGate`)에 `guest_messages.reply` 를 더 본다. 웹 · 앱 공용, 한 곳. */
export function guestWriteGate(session: AppSession | null): ({ ok: true } & GuestReadAuth) | Failure {
  const read = guestReadGate(session);
  if (!read.ok) return read;
  if (!read.capabilities.includes("guest_messages.reply")) return { ok: false, errorKey: "forbidden" };
  return read;
}

/** 코드 보기 · 자동 안내 줄 고치기 판정 — 읽기 본체와 같은 함수(`guestVisibilityOf`, 47 §5-6 · Q). */
const visibilityOf = guestVisibilityOf;

/** 자동 안내 큐 줄이면 manage 가 있어야 한다. 읽기 실패는 `failed`. */
async function guardAutoOutbox(organizationId: string, outboxId: string, capabilities: readonly string[]): Promise<Failure | null> {
  if (visibilityOf(capabilities).canManageAuto) return null;
  const found = await db().from("guest_message_outbox").select("kind").eq("organization_id", organizationId).eq("id", outboxId).maybeSingle();
  if (found.error) return { ok: false, errorKey: "failed" };
  return (found.data as { kind: string } | null)?.kind === "auto" ? { ok: false, errorKey: "forbidden" } : null;
}

function db() {
  return getSupabaseServiceClient();
}

/** 보낼 차례인 줄을 응답 뒤에 보낸다(발송이 꺼져 있으면 아무것도 안 함). 실패는 로그만 — 줄은 큐에 남는다. */
function kickOutbox(organizationId: string) {
  if (!isGuestMessageSendEnabled()) return;
  after(async () => {
    try {
      await runGuestOutbox(db(), organizationId);
    } catch (error) {
      logFailure("outbox run failed", error);
    }
  });
}

/** 번역을 못 한 까닭 → 화면 문구. 한도 · 동의 거둠은 고장이 아니라서 따로 말한다. */
function translationErrorKey(reason: string): GuestMessageErrorKey {
  if (reason === "budget_exhausted") return "translation_budget";
  if (reason === "consent_required") return "translation_consent";
  return "translation_unavailable";
}

/** 기록 — 단계 이름과 오류 이름 · 코드만(`safe-log.ts` 한 곳). 답장 · 메모 글, 손님 정보는 남기지 않는다. */
function logFailure(where: string, error: unknown) {
  logGuestFailure(`[guest-messages] ${where}`, error);
}

/** 답장 뒤 넘긴 일 자동 닫기 — 실패해도 답장은 이미 들어갔다(로그만, 빈 목록). */
async function closeHandoffsAfterReply(
  supabase: ReturnType<typeof db>,
  input: Parameters<typeof closeOpenHandoffForConversation>[1],
): Promise<string[]> {
  try {
    return await closeOpenHandoffForConversation(supabase, input);
  } catch (error) {
    logFailure("handoff auto close", error);
    return [];
  }
}

/**
 * 같은 키로 이미 들어가 있는 발송 줄 — **회사 조건과 함께** 읽는다. 못 읽었거나 줄이 없으면 던진다(확인 못 한 것을 성공이라 하지 않는다).
 */
async function readDuplicateOutbox(
  supabase: ReturnType<typeof db>,
  organizationId: string,
  outboxId: string,
): Promise<{ conversationId: string | null; createdAt: string }> {
  const found = await supabase
    .from("guest_message_outbox")
    .select("conversation_id, created_at")
    .eq("organization_id", organizationId)
    .eq("id", outboxId)
    .maybeSingle();
  if (found.error) throw new Error(`outbox lookup failed: ${found.error.code ?? "unknown"}`);
  const row = found.data as { conversation_id: string | null; created_at: string | null } | null;
  if (!row?.created_at) throw guestStepError("outbox_lookup");
  return { conversationId: row.conversation_id, createdAt: row.created_at };
}

// ── 답장 · 내부 메모 ─────────────────────────────────────────────────────────

export type SendGuestReplyResult =
  | {
      ok: true;
      outboxId: string;
      duplicate: boolean;
      sendEnabled: boolean;
      /** 이 답장으로 함께 닫힌 「넘긴 일」(51a §9 — 「넘긴 일도 함께 닫았어요 · 되돌리기」). 없으면 null. `closedHandoffIds[0]` 과 같다. */
      closedHandoffId: string | null;
      /** 함께 닫힌 넘긴 일 전부(대화 단위 · 메시지 단위가 같이 열려 있었으면 여럿) — 되돌리기는 이 전부를 되돌린다. */
      closedHandoffIds?: string[];
    }
  | Failure;

export type PrepareGuestReplyPhotoUploadResult =
  | {
      ok: true;
      /** 이 올림의 번호 — 같은 답장의 사진은 같은 폴더(`<조직>/<대화>/out/<uploadId>/`). */
      uploadId: string;
      /** 고른 순서대로. 화면은 `path` · `token` 으로 `storage.from(bucket).uploadToSignedUrl(path, token, file, { contentType: mime })`. */
      uploads: Array<{ path: string; token: string; mime: ReplyPhotoMime }>;
      bucket: string;
      maxBytes: number;
    }
  | Failure;

/** 사진 답장 보낼 수 있는 대화인가 — 채널(Airbnb · Booking.com) · 예약 취소. 읽기 실패는 던진다. */
async function photoReplyBlock(
  supabase: ReturnType<typeof db>,
  organizationId: string,
  conversation: { id: string; channel: string | null; reservation_id: string | null; booking_status: string | null },
): Promise<Failure | null> {
  if (!isPhotoSendableChannel(toChannelKey(conversation.channel))) return { ok: false, errorKey: "photo_channel" };
  const cancelled = await cancelledConversationIds(supabase, organizationId, [conversation], { strict: true });
  return cancelled.has(conversation.id) ? { ok: false, errorKey: "booking_not_sendable" } : null;
}

/**
 * 답장 사진 올릴 자리 받기(47 §4-1) — 사진 바이트는 서버 액션을 지나지 않는다(1MB 한도). 서명된 올림 주소를 돌려주고,
 * 화면이 저장소에 바로 올린 뒤 그 `path` 들을 `sendGuestReply({ photos })` 로 보낸다. 권한은 답장과 같다.
 */
export async function prepareGuestReplyPhotoUploadCore(auth: GuestReadAuth, input: {
  conversationId: string;
  count: number;
  mimes: string[];
}): Promise<PrepareGuestReplyPhotoUploadResult> {
  if (typeof input?.conversationId !== "string" || !UUID_RE.test(input.conversationId)) return { ok: false, errorKey: "invalid" };
  const count = input.count;
  if (!Number.isInteger(count) || count < 1) return { ok: false, errorKey: "invalid" };
  if (count > REPLY_PHOTO_LIMITS.maxCount) return { ok: false, errorKey: "too_many_photos" };
  if (!Array.isArray(input.mimes) || input.mimes.length !== count) return { ok: false, errorKey: "invalid" };
  if (!input.mimes.every(isReplyPhotoMime)) return { ok: false, errorKey: "photo_type" };
  const mimes = input.mimes as ReplyPhotoMime[];

  const supabase = db();
  try {
    const conversation = await loadConversationRow(supabase, auth.organizationId, input.conversationId);
    if (!conversation) return { ok: false, errorKey: "not_found" };
    const block = replyBlockReason(conversation.channel);
    if (block) return { ok: false, errorKey: block };
    const photoBlock = await photoReplyBlock(supabase, auth.organizationId, conversation);
    if (photoBlock) return photoBlock;
    // 형식은 채널마다(Airbnb 만 GIF) — 화면이 Booking.com 에 GIF 를 그대로 올리려 하면 자리를 주지 않는다.
    const channelKey = toChannelKey(conversation.channel);
    if (!mimes.every((mime) => isReplyPhotoMimeForChannel(channelKey, mime))) return { ok: false, errorKey: "photo_type" };

    const uploadId = crypto.randomUUID();
    const uploads: Array<{ path: string; token: string; mime: ReplyPhotoMime }> = [];
    for (const [i, mime] of mimes.entries()) {
      const path = replyPhotoPath({ organizationId: auth.organizationId, conversationId: conversation.id, uploadId, index: i + 1, mime });
      const signed = await supabase.storage.from(GUEST_MEDIA_BUCKET).createSignedUploadUrl(path);
      if (signed.error || !signed.data) throw guestStepError("signed_upload");
      uploads.push({ path, token: signed.data.token, mime });
    }
    return { ok: true, uploadId, uploads, bucket: GUEST_MEDIA_BUCKET, maxBytes: REPLY_PHOTO_LIMITS.maxBytes };
  } catch (error) {
    logFailure("photo_upload", error);
    return { ok: false, errorKey: "failed" };
  }
}

/**
 * 답장 보내기 — 발송 큐 줄 + 대기 메시지 줄(`outbox_id` 로 이음). 같은 `idempotencyKey` 로 두 번 오면 첫 줄을 돌려준다.
 * `original` 은 번역해서 보낼 때 직원이 쓴 원문(화면 표시용 — `body_translated`, 언어는 세션 언어).
 */
export async function sendGuestReplyCore(auth: GuestReadAuth, input: {
  conversationId: string;
  body: string;
  idempotencyKey: string;
  original?: string | null;
  /** 번역해서 보낼 때 고른 언어(미리 보기와 같은 것). 원문 그대로면 비운다. */
  bodyLang?: string | null;
  /** AI 초안(`draftGuestReply` 의 `draftId`)에서 시작한 답장 — 자리 표시 검사 · 「그대로 / 고쳐 보냄」 기록(49 §8). */
  assistDraftId?: string | null;
  /** `prepareGuestReplyPhotoUpload` 로 올린 사진 경로(고른 순서, 5장까지). 사진이 있으면 글은 비워도 된다(47 §4-1). */
  photos?: string[] | null;
  /** 「넘긴 일」에서 보냄 — 이 대화의 그 줄이면 닫는 이유가 「메시지함에서 답함」 대신 「이미 답함」(51a §9). */
  handoffId?: string | null;
}): Promise<SendGuestReplyResult> {
  if (typeof input?.conversationId !== "string" || !UUID_RE.test(input.conversationId)) return { ok: false, errorKey: "invalid" };
  if (!isValidIdempotencyKey(input.idempotencyKey)) return { ok: false, errorKey: "invalid" };
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const photoPaths = validateReplyPhotoPaths(input.photos, auth.organizationId, input.conversationId);
  if (!photoPaths.ok) return { ok: false, errorKey: photoPaths.errorKey };
  const hasPhotos = photoPaths.paths.length > 0;
  if (!body && !hasPhotos) return { ok: false, errorKey: "invalid" };
  if (Array.from(body).length > MAX_REPLY_CHARS) return { ok: false, errorKey: "too_long" };
  const original =
    body && typeof input.original === "string" && input.original.trim() ? input.original.trim().slice(0, MAX_REPLY_CHARS) : null;
  const assistDraftId = typeof input.assistDraftId === "string" && UUID_RE.test(input.assistDraftId) ? input.assistDraftId : null;

  const supabase = db();
  try {
    const conversation = await loadConversationRow(supabase, auth.organizationId, input.conversationId);
    if (!conversation) return { ok: false, errorKey: "not_found" };
    const block = replyBlockReason(conversation.channel);
    if (block) return { ok: false, errorKey: block };
    let photos: Array<{ path: string; mime: string; bytes: number; name: string }> = [];
    if (hasPhotos) {
      const photoBlock = await photoReplyBlock(supabase, auth.organizationId, conversation);
      if (photoBlock) return photoBlock;
      const channelKey = toChannelKey(conversation.channel);
      if (!photoPaths.photos.every((photo) => isReplyPhotoMimeForChannel(channelKey, photo.mime)))
        return { ok: false, errorKey: "photo_type" };
      const verified = await verifyReplyPhotoObjects(
        supabase,
        photoPaths.photos.map((photo, i) => ({ ...photo, path: photoPaths.paths[i] })),
      );
      if (!verified.ok) {
        if (verified.errorKey === "failed") throw guestStepError("photo_verify");
        return { ok: false, errorKey: verified.errorKey };
      }
      photos = verified.photos;
    }
    // 초안 id 가 없어도 늘 본다 — 다시 만들기가 실패해 옛 초안이 답장 칸에 남은 채 보내는 경우도 막는다.
    // 직원 원문(original)과 손님에게 갈 글(body) 둘 다. 세 언어 자리 표시 전부 + 날것 토큰 + (있으면) 그 초안의 자리 표시.
    const draftPlaceholders = assistDraftId ? ((await draftPlaceholdersFor(supabase, auth.organizationId, assistDraftId)) ?? []) : [];
    const placeholders = [...draftPlaceholders, ...ALL_ASSIST_PLACEHOLDERS];
    if (hasUnfilledPlaceholder(body, placeholders) || (original !== null && hasUnfilledPlaceholder(original, placeholders)))
      return { ok: false, errorKey: "assist_placeholder" };
    // 고를 수 있는 언어만 남긴다(모르는 값은 버림 — 표시용 칸이라 거절하지 않는다).
    const bodyLang =
      original && isAllowedReplyTarget(auth.locale, normalizeGuestLanguage(conversation.guest_language), input.bodyLang)
        ? input.bodyLang
        : null;

    const sendEnabled = await isGuestMessageSendEnabledForOrg(supabase, auth.organizationId);
    const sentAt = new Date();
    // 큐 줄 + 대기 메시지 줄을 DB 함수 하나로(그 사이에 발송 작업이 큐 줄만 보내는 틈이 없게). 같은 키면 첫 줄을 돌려준다.
    const enqueued = await supabase.rpc("guest_message_enqueue_reply", {
      p_organization_id: auth.organizationId,
      p_conversation_id: conversation.id,
      p_provider: conversation.provider,
      p_body: body,
      p_original: original,
      p_original_lang: original ? auth.locale : null,
      p_idempotency_key: input.idempotencyKey,
      p_user_id: auth.userId,
      p_now: sentAt.toISOString(),
      p_body_lang: bodyLang,
      p_photos: photos,
    });
    if (enqueued.error) throw new Error(`enqueue failed: ${enqueued.error.code ?? "unknown"}`);
    const row = (Array.isArray(enqueued.data) ? enqueued.data[0] : enqueued.data) as
      { outbox_id: string; duplicate: boolean; same_body: boolean } | undefined;
    if (!row?.outbox_id) throw guestStepError("no_row");
    // 같은 키인데 글이 다르다 — 화면이 고친 글에 옛 키를 썼다. 새 글을 옛 줄로 덮지 않는다.
    if (row.duplicate && !row.same_body) return { ok: false, errorKey: "stale" };
    const handoffId = typeof input.handoffId === "string" && UUID_RE.test(input.handoffId) ? input.handoffId : null;
    if (row.duplicate) {
      // 같은 키 · 같은 글이라도 **다른 대화**의 줄이면 이 요청은 아무것도 보내지 않은 것이다(키는 회사 단위로 하나). 성공이라 하지 않고,
      // 요청한 대화의 넘긴 일도 닫지 않는다 — 화면이 새 키로 다시 보내게 `stale`. 줄을 못 읽으면 던져 `failed`.
      const first = await readDuplicateOutbox(supabase, auth.organizationId, row.outbox_id);
      if (first.conversationId !== conversation.id) return { ok: false, errorKey: "stale" };
      // 같은 키로 다시 보냄 — 첫 보내기 때 자동 닫기가 실패했을 수 있으니 한 번 더. 첫 답장 뒤에 새로 넘어온 일은 건드리지 않는다
      // (첫 답장 시각까지 열려 있던 것만).
      const closedHandoffIds = await closeHandoffsAfterReply(supabase, {
        organizationId: auth.organizationId,
        conversationId: conversation.id,
        userId: auth.userId,
        handoffId,
        openedBefore: first.createdAt,
        now: sentAt,
      });
      return {
        ok: true,
        outboxId: row.outbox_id,
        duplicate: true,
        sendEnabled,
        closedHandoffId: closedHandoffIds[0] ?? null,
        closedHandoffIds,
      };
    }
    const outboxId = row.outbox_id;

    // 도우미를 쓰는 조직에서만(키 있음) — 초안 결과 기록 · 질문 줄에 이번 답 붙이기. 실패는 삼킨다.
    if (body && (assistDraftId || hasVoyageKey())) {
      after(async () => {
        if (assistDraftId)
          await recordAssistSent(supabase, {
            organizationId: auth.organizationId,
            userId: auth.userId,
            conversationId: conversation.id,
            draftId: assistDraftId,
            sentText: original ?? body,
            outboxId,
          });
        await attachReplyToPairs(supabase, auth.organizationId, conversation, body, sentAt);
      });
    }
    kickOutbox(auth.organizationId);
    // 직원이 답했으니 이 대화의 열린 「넘긴 일」을 닫는다(51a §9 실무 규칙).
    const closedHandoffIds = await closeHandoffsAfterReply(supabase, {
      organizationId: auth.organizationId,
      conversationId: conversation.id,
      userId: auth.userId,
      handoffId,
      openedBefore: null,
      now: sentAt,
    });
    // 「답 없음」 사건은 여기서 닫지 않는다 — 큐에 넣었을 뿐이라 발송이 실패하면 대화는 그대로 대기다. 실제로 나간 뒤
    // (outbox-runner linkSentMessage) 또는 웹훅으로 답장이 들어와 done 이 될 때(store) 닫는다(24a guest_message.stalled · E4).
    // 활동 로그(docs/product/57) — 답장 글은 남기지 않는다(손님 대화는 메시지함이 원본). 누가 · 어느 대화 · 사진 수 · 번역 여부만.
    // 헤더만 지금 읽고 넣기는 응답 뒤(보내기 응답을 늦추지 않음).
    await logActivityAfterResponse({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      actorName: auth.userName,
      feature: "guest_messages",
      action: "guest_message.reply",
      targetType: "guest_conversation",
      targetId: conversation.id,
      targetLabel: conversation.guest_name,
      metadata: {
        outbox_id: outboxId,
        channel: conversation.channel,
        photos: photos.length,
        translated: Boolean(original),
        send_enabled: sendEnabled,
      },
    });
    return { ok: true, outboxId, duplicate: false, sendEnabled, closedHandoffId: closedHandoffIds[0] ?? null, closedHandoffIds };
  } catch (error) {
    logFailure("send", error);
    await logActivityAfterResponse({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      actorName: auth.userName,
      feature: "guest_messages",
      action: "guest_message.reply",
      targetType: "guest_conversation",
      targetId: input.conversationId,
      result: "failed",
      errorCode: "failed",
    });
    return { ok: false, errorKey: "failed" };
  }
}

/** 내부 메모 — 손님에게 안 보이고 상태를 바꾸지 않는다(§4-0). 직접 예약에도 쓸 수 있다. */
export async function addGuestInternalNoteCore(auth: GuestReadAuth, input: { conversationId: string; body: string }): Promise<Ok | Failure> {
  if (typeof input?.conversationId !== "string" || !UUID_RE.test(input.conversationId)) return { ok: false, errorKey: "invalid" };
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!body) return { ok: false, errorKey: "invalid" };
  if (Array.from(body).length > MAX_NOTE_CHARS) return { ok: false, errorKey: "too_long" };
  const supabase = db();
  try {
    const conversation = await loadConversationRow(supabase, auth.organizationId, input.conversationId);
    if (!conversation) return { ok: false, errorKey: "not_found" };
    const inserted = await supabase.from("guest_messages").insert({
      organization_id: auth.organizationId,
      conversation_id: conversation.id,
      provider: conversation.provider,
      direction: "internal",
      body,
      sent_at: new Date().toISOString(),
      author_user_id: auth.userId,
    });
    if (inserted.error) throw new Error(`query failed: ${inserted.error.code ?? "unknown"}`);
    // 메모 글은 남기지 않는다(대화가 원본).
    await logConversationActivity(auth, "guest_message.note", conversation.id, conversation.guest_name);
    return { ok: true };
  } catch (error) {
    logFailure("note", error);
    return { ok: false, errorKey: "failed" };
  }
}

/** 활동 로그 — 대화에 한 일(메모 · 처리 끝 · 나중에 · 다시 보내기). 글 내용은 남기지 않는다. */
async function logConversationActivity(
  auth: GuestReadAuth,
  action: string,
  conversationId: string,
  guestName: string | null,
  metadata?: Record<string, string>,
) {
  await logActivityAfterResponse({
    organizationId: auth.organizationId,
    actorUserId: auth.userId,
    actorName: auth.userName,
    feature: "guest_messages",
    action,
    targetType: "guest_conversation",
    targetId: conversationId,
    targetLabel: guestName,
    metadata: metadata ?? {},
  });
}

// ── 처리 끝 · 나중에 ─────────────────────────────────────────────────────────

async function updateConversationStatus(
  auth: GuestReadAuth,
  conversationId: string,
  patch: {
    status: "awaiting" | "done" | "snoozed";
    snooze_until: string | null;
  },
  activityAction: string,
): Promise<Ok | Failure> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, errorKey: "invalid" };
  try {
    const updated = await db()
      .from("guest_conversations")
      .update(patch)
      .eq("organization_id", auth.organizationId)
      .eq("id", conversationId)
      .select("id, guest_name");
    if (updated.error) throw new Error(`query failed: ${updated.error.code ?? "unknown"}`);
    const row = (updated.data ?? [])[0] as { id: string; guest_name: string | null } | undefined;
    if (!row) return { ok: false, errorKey: "not_found" };
    if (patch.status !== "awaiting") scheduleCloseGuestStalledIncidents(auth.organizationId, row.id);
    await logConversationActivity(auth, activityAction, row.id, row.guest_name, patch.snooze_until ? { snooze_until: patch.snooze_until } : undefined);
    return { ok: true };
  } catch (error) {
    logFailure("status", error);
    return { ok: false, errorKey: "failed" };
  }
}

/** 「처리 끝」(done = true) · 되돌리기(done = false → 답장 기다림). */
export async function setGuestConversationDoneCore(auth: GuestReadAuth, conversationId: string, done: boolean): Promise<Ok | Failure> {
  return updateConversationStatus(
    auth,
    conversationId,
    { status: done ? "done" : "awaiting", snooze_until: null },
    done ? "guest_message.done" : "guest_message.reopen",
  );
}

/** 「나중에」 — 도쿄 기준 시각까지 목록 「나중에」로. 끝나면 다시 답장 기다림(§6-1). */
export async function snoozeGuestConversationCore(
  auth: GuestReadAuth,
  conversationId: string,
  input: SnoozeInput,
): Promise<(Ok & { snoozeUntil: string }) | Failure> {
  const until = input && typeof input === "object" ? resolveSnoozeUntil(input, new Date()) : null;
  if (!until) return { ok: false, errorKey: "invalid" };
  const result = await updateConversationStatus(auth, conversationId, { status: "snoozed", snooze_until: until }, "guest_message.snooze");
  return result.ok ? { ok: true, snoozeUntil: until } : result;
}

/** 「나중에」 풀기 — 손님 말이 답장보다 나중이면 답장 기다림, 아니면 처리 끝. */
export async function unsnoozeGuestConversationCore(auth: GuestReadAuth, conversationId: string): Promise<Ok | Failure> {
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, errorKey: "invalid" };
  try {
    const conversation = await loadConversationRow(db(), auth.organizationId, conversationId);
    if (!conversation) return { ok: false, errorKey: "not_found" };
    const guest = conversation.last_guest_at ? Date.parse(conversation.last_guest_at) : null;
    const reply = conversation.last_reply_at ? Date.parse(conversation.last_reply_at) : null;
    const waiting = guest !== null && (reply === null || guest > reply);
    return updateConversationStatus(
      auth,
      conversationId,
      { status: waiting ? "awaiting" : "done", snooze_until: null },
      "guest_message.unsnooze",
    );
  } catch (error) {
    logFailure("unsnooze", error);
    return { ok: false, errorKey: "failed" };
  }
}

// ── 번역 ─────────────────────────────────────────────────────────────────────

const STAFF_DEEPL: Record<"ko" | "ja" | "en", string> = {
  ko: "KO",
  ja: "JA",
  en: "EN-US",
};

async function recordTranslationUsage(organizationId: string, feature: "guest_message" | "guest_reply", chars: number) {
  const recorded = await db().from("translation_usage").insert({ organization_id: organizationId, feature, char_count: chars });
  if (recorded.error) console.error("[guest-messages] translation usage write failed", recorded.error.code ?? "unknown");
}

export type TranslateResult = { ok: true; text: string; cached: boolean } | Failure;

/**
 * 손님 말 → 보는 사람 언어. 원문은 서버가 DB 에서 읽는다(클라이언트 글을 번역하지 않음 — 문서 25 와 같은 이유).
 * 같은 언어 번역이 있으면 그대로(크레딧 · 한도 0). 리뷰 번역과 같은 DeepL 키 · 월 한도(`createTranslationBudget({ strict })`).
 */
export async function translateGuestMessageCore(auth: GuestReadAuth, messageId: string, lang?: string | null): Promise<TranslateResult> {
  if (typeof messageId !== "string" || !UUID_RE.test(messageId)) return { ok: false, errorKey: "invalid" };
  // 볼 언어 — 한국어 · 일본어 · 영어 중 하나(기본은 보는 사람 언어).
  if (lang != null && !isStaffViewLang(lang)) return { ok: false, errorKey: "invalid" };
  const viewLang = lang ?? auth.locale;
  const supabase = db();
  try {
    const found = await supabase
      .from("guest_messages")
      .select("id, direction, body, body_translated, translated_lang")
      .eq("organization_id", auth.organizationId)
      .eq("id", messageId)
      .maybeSingle();
    if (found.error) throw new Error(`query failed: ${found.error.code ?? "unknown"}`);
    const message = found.data as {
      id: string;
      direction: string;
      body: string;
      body_translated: string | null;
      translated_lang: string | null;
    } | null;
    if (!message || message.direction !== "guest") return { ok: false, errorKey: "not_found" };
    // 언어별 캐시(202611130001) — 이 언어 번역이 있으면 그대로(크레딧 · 한도 0). 옛 칸(body_translated)도 같은 언어면 쓴다.
    const cached = await supabase
      .from("guest_message_translations")
      .select("body")
      .eq("organization_id", auth.organizationId)
      .eq("message_id", message.id)
      .eq("lang", viewLang)
      .maybeSingle();
    const cachedBody = (cached.data as { body: string } | null)?.body;
    if (cachedBody) return { ok: true, text: cachedBody, cached: true };
    if (message.body_translated && message.translated_lang === viewLang) {
      return { ok: true, text: message.body_translated, cached: true };
    }
    // 사진 · 링크 주소는 번역에 보내지 않는다(글 조각만, 47 §5-8). 글이 없으면(사진만) 번역할 것이 없다.
    const text = messageTextForTranslation(message.body);
    if (!text) return { ok: false, errorKey: "invalid" };
    const result = await deeplTranslate({
      organizationId: auth.organizationId,
      text,
      targetLang: STAFF_DEEPL[viewLang],
      budget: createTranslationBudget({ strict: true, organizationId: auth.organizationId }),
    });
    if (result.status !== "ok") {
      return {
        ok: false,
        errorKey: translationErrorKey(result.reason),
      };
    }
    await recordTranslationUsage(auth.organizationId, "guest_message", result.chars);
    // 없는 언어만 채운다 — 다른 언어 번역 · 이미 있는 같은 언어 번역은 덮지 않는다(보기 권한만으로도 안전).
    const saved = await supabase.from("guest_message_translations").upsert(
      {
        message_id: message.id,
        organization_id: auth.organizationId,
        lang: viewLang,
        body: result.text,
      },
      { onConflict: "message_id,lang", ignoreDuplicates: true },
    );
    if (saved.error) console.error("[guest-messages] translation cache write failed", saved.error.code ?? "unknown");
    return { ok: true, text: result.text, cached: false };
  } catch (error) {
    logFailure("translate", error);
    return { ok: false, errorKey: "translation_unavailable" };
  }
}

export type PreviewReplyTranslationResult = { ok: true; text: string; language: string } | Failure;

/**
 * 답장 → 고른 언어 미리 보기(보내기 전 확인 — §9). 기본은 손님 언어, 직원이 영어 · 일본어 · 한국어로 바꿀 수 있다.
 * 실패하면 화면이 「원문으로 보낼까요?」를 묻는다.
 */
export async function previewReplyTranslationCore(auth: GuestReadAuth, input: {
  conversationId: string;
  text: string;
  targetLang?: string | null;
}): Promise<PreviewReplyTranslationResult> {
  if (typeof input?.conversationId !== "string" || !UUID_RE.test(input.conversationId)) return { ok: false, errorKey: "invalid" };
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) return { ok: false, errorKey: "invalid" };
  if (Array.from(text).length > MAX_REPLY_CHARS) return { ok: false, errorKey: "too_long" };
  try {
    const conversation = await loadConversationRow(db(), auth.organizationId, input.conversationId);
    if (!conversation) return { ok: false, errorKey: "not_found" };
    const guestLanguage = normalizeGuestLanguage(conversation.guest_language);
    const language = input.targetLang == null ? defaultReplyTarget(auth.locale, guestLanguage) : input.targetLang;
    if (!isAllowedReplyTarget(auth.locale, guestLanguage, language)) return { ok: false, errorKey: "translation_unavailable" };
    const target = deeplTargetFor(language);
    if (!target) return { ok: false, errorKey: "translation_unavailable" };
    const sourceLang = STAFF_DEEPL[auth.locale].slice(0, 2);
    // 글 끝이 회사의 직원 언어 서명이면 본문만 번역하고 손님 언어 서명을 붙인다(51a §12). 말투를 못 읽으면 글 전체를 번역.
    const profile = await loadDraftProfile(db(), auth.organizationId).catch((error) => {
      logFailure("preview signature", error);
      return null;
    });
    const signed = profile
      ? splitReplySignature({ text, signature: profile.signature, staffLanguage: auth.locale, guestLanguage: language })
      : null;
    const finish = (translated: string): PreviewReplyTranslationResult => {
      if (!signed) return { ok: true, text: translated, language };
      const whole = `${translated.trimEnd()}${signed.gap}${signed.guestSignature}`;
      return Array.from(whole).length > MAX_REPLY_CHARS ? { ok: false, errorKey: "too_long" } : { ok: true, text: whole, language };
    };
    const source = signed ? signed.body : text;
    if (!source) return finish("");
    // 캐시에는 본문 번역만 — 서명은 꺼낸 뒤 붙이므로 서명을 바꿔도 옛 서명이 나오지 않는다.
    // 같은 글 · 같은 언어의 다시 미리보기는 짧은 캐시(회사 id 가 키에 — 회사끼리 섞이지 않음). 캐시에서 나가면 사용량도 안 센다.
    const cacheKey = replyPreviewKey({ organizationId: auth.organizationId, text: source, sourceLang, targetLang: target });
    const cached = readReplyPreview(cacheKey);
    if (cached !== null) return finish(cached);
    const result = await deeplTranslate({
      organizationId: auth.organizationId,
      text: source,
      targetLang: target,
      sourceLang,
      budget: createTranslationBudget({ strict: true, organizationId: auth.organizationId }),
    });
    if (result.status !== "ok") {
      return {
        ok: false,
        errorKey: translationErrorKey(result.reason),
      };
    }
    await recordTranslationUsage(auth.organizationId, "guest_reply", result.chars);
    writeReplyPreview(cacheKey, result.text);
    return finish(result.text);
  } catch (error) {
    logFailure("preview translate", error);
    return { ok: false, errorKey: "translation_unavailable" };
  }
}

// ── 발송 큐 다시 보내기 ──────────────────────────────────────

function validOutboxId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * 보내지 못한 AI 답을 다시 보낼 때 — 답 줄을 결과 기다림으로 되돌리고(다음 발송 결과를 이어받게), 글에 든 안내 문구의 시각도 되살린다
 * (다음 AI 답에 문구가 또 붙지 않게). 실패해도 다시 보내기는 그대로 간다.
 */
async function reopenAiReply(supabase: ReturnType<typeof db>, organizationId: string, outboxId: string): Promise<void> {
  const reopened = await supabase
    .from("ai_auto_replies")
    .update({ status: "queued" })
    .eq("organization_id", organizationId)
    .eq("outbox_id", outboxId)
    .eq("status", "failed")
    .select("conversation_id, disclosed_at");
  if (reopened.error) return logFailure("retry ai reply", reopened.error);
  const reply = reopened.data?.[0];
  if (!reply?.disclosed_at) return;
  const disclosed = await supabase
    .from("guest_conversations")
    .update({ ai_disclosed_at: reply.disclosed_at })
    .eq("organization_id", organizationId)
    .eq("id", reply.conversation_id)
    .is("ai_disclosed_at", null);
  if (disclosed.error) logFailure("retry ai disclosure", disclosed.error);
}

/**
 * 다시 보내기 — 보내지 못한 줄(직접 예약 · 채널 모름 제외)과 「나갔는지 모름」 줄. 모름은 손님에게 두 번 갈 수 있어서
 * 화면이 먼저 확인을 받고 `confirmUncertain: true` 로 부른다.
 */
export async function retryGuestOutboxCore(auth: GuestReadAuth, outboxId: string, options: { confirmUncertain?: boolean } = {}): Promise<Ok | Failure> {
  if (!validOutboxId(outboxId)) return { ok: false, errorKey: "invalid" };
  const autoGuard = await guardAutoOutbox(auth.organizationId, outboxId, auth.capabilities);
  if (autoGuard) return autoGuard;
  const supabase = db();
  try {
    const found = await supabase
      .from("guest_message_outbox")
      .select("id, kind, status, error_code, conversation_id")
      .eq("organization_id", auth.organizationId)
      .eq("id", outboxId)
      .maybeSingle();
    if (found.error) throw new Error(`query failed: ${found.error.code ?? "unknown"}`);
    const row = found.data as {
      id: string;
      kind: string;
      status: "failed" | "uncertain" | "queued" | "sending" | "sent" | "cancelled";
      error_code: string | null;
      conversation_id: string | null;
    } | null;
    if (!row) return { ok: false, errorKey: "not_found" };
    if (!isRetryableOutbox(row.status, row.error_code)) return { ok: false, errorKey: "stale" };
    if (row.status === "uncertain" && options.confirmUncertain !== true) return { ok: false, errorKey: "invalid" };
    const wasAi = row.kind === "ai";
    const updated = await supabase
      .from("guest_message_outbox")
      .update({
        status: "queued",
        next_try_at: new Date().toISOString(),
        error_code: null,
        attempts: 0,
        // AI 답을 사람이 다시 보내면 직원 발송이다 — `ai` 로 두면 보내기 직전 재확인(1시간 · 멈춤)이 줄과 메시지를 조용히 지운다.
        ...(wasAi ? { kind: "reply" } : {}),
      })
      .eq("organization_id", auth.organizationId)
      .eq("id", outboxId)
      .eq("status", row.status)
      .select("id");
    if (updated.error) throw new Error(`query failed: ${updated.error.code ?? "unknown"}`);
    if ((updated.data ?? []).length === 0) return { ok: false, errorKey: "stale" };
    if (wasAi) await reopenAiReply(supabase, auth.organizationId, outboxId);
    kickOutbox(auth.organizationId);
    if (row.conversation_id) {
      await logConversationActivity(auth, "guest_message.outbox_retry", row.conversation_id, null, {
        outbox_id: row.id,
        previous_status: row.status,
      });
    }
    return { ok: true };
  } catch (error) {
    logFailure("retry outbox", error);
    return { ok: false, errorKey: "failed" };
  }
}