"use server";

/**
 * 손님 메시지함 서버 액션 — PC `/admin/messages` · 모바일 `/mobile/messages` 공용(2단계, 2026-11-13).
 * docs/product/47-guest-messaging.md §5 · §8 · §9
 *
 * - 권한은 서버가 본다: 읽기 `guest_messages.view`, 쓰기(답장 · 내부 메모 · 처리 끝 · 나중에 · 번역 · 큐 고치기)는 `view` **와** `reply`.
 *   공용 액션이라 거부는 redirect 없이 `forbidden` 결과로 돌려준다. 관리자 웹 권한은 요구하지 않는다 — §8 에 따라 알바 · 야간 직원에게
 *   권한 키만 개인 부여해도 폰에서 답장할 수 있어야 한다(키가 기준, 문서 14).
 * - 쓰기는 service_role 로, **조직 필터를 항상 명시**한다(RLS 는 일반 사용자에게 몇 칸만 연다 — 05 「손님 메시지」).
 * - 답장은 발송 큐 줄 + 대기 메시지 줄(같은 `outbox_id`)로 넣고, 실제 Beds24 발송은 `after()` 의 발송 작업이 한다.
 *   `GUEST_MESSAGES_SEND_ENABLED=1` AND 회사 칸(`organization_settings.guest_messages_send_enabled`)이 아니면 줄은 `queued` 그대로(화면: 「보낼 차례 기다림」).
 * - 조직 id 는 언제나 세션에서 온다(클라이언트가 보낸 값을 쓰지 않는다).
 */

import type { InboxListData, InboxThread, SnoozeInput } from "@/lib/guest-messages/inbox-model";
import type { InboxDonePage, InboxRowsResult, InboxSearchResult } from "@/lib/guest-messages/inbox-server";
import {
  getGuestConversationCore,
  getGuestConversationRowsCore,
  guestReadGate,
  listGuestConversationsCore,
  listMoreGuestConversationsCore,
  readOpenHandoffWith,
  searchGuestConversationsCore,
  type GuestReadDeps,
  type NavAwaitingCount as CoreNavAwaitingCount,
} from "@/lib/guest-messages/read-core";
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
  type GuestMessageErrorKey as CoreGuestMessageErrorKey,
  type PrepareGuestReplyPhotoUploadResult as CorePrepareGuestReplyPhotoUploadResult,
  type PreviewReplyTranslationResult as CorePreviewReplyTranslationResult,
  type SendGuestReplyResult as CoreSendGuestReplyResult,
  type TranslateResult as CoreTranslateResult,
} from "@/lib/guest-messages/write-core";
import { getCurrentAppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getSessionSupabaseClient } from "@/lib/supabase/server";

export type GuestMessageErrorKey = CoreGuestMessageErrorKey;

type Failure = { ok: false; errorKey: GuestMessageErrorKey };
type Ok = { ok: true };

/** 읽기 판정은 본체의 `guestReadGate`, 쓰기 판정은 `guestWriteGate`(읽기 + `guest_messages.reply`) — 앱 API 와 공용, 각각 한 곳. */
async function gate(write: boolean) {
  const session = await getCurrentAppSession().catch(() => null);
  return write ? guestWriteGate(session) : guestReadGate(session);
}

function db() {
  return getSupabaseServiceClient();
}

/*
 * 이 파일의 쓰기(답장 · 메모 · 처리 끝 · 나중에 · 다시 보내기)는 `revalidatePath` 를 부르지 않는다(2026-11-20, 47 §5-9).
 * 부르면 응답에 페이지 전체가 실리고(PC 28kB) 브라우저 라우터 캐시가 비워져 메뉴 링크 미리 받기가 전부 다시 나갔다.
 * 화면이 쓰기 뒤 스스로 고친다 — 대화는 `useThread` 다시 읽기, 목록 줄은 `applyIds`. 캐시에서 되살아난 목록 · 대화는
 * 이 창에서 쓴 뒤면 나타날 때 다시 읽는다(`write-freshness`). 메뉴 숫자는 읽기 액션의 `navAwaitingCount`(`nav-badge-overrides`).
 */

/** 메뉴 숫자 — 레이아웃과 같은 세기(`countAwaitingOrNull`). 못 세면 싣지 않는다(화면이 메뉴 숫자를 덮지 않게). */
export type NavAwaitingCount = CoreNavAwaitingCount;

// ── 읽기 ─────────────────────────────────────────────────────────────────────
//
// 읽기 5개의 몸통은 `@/lib/guest-messages/read-core` 에 있다(R2-3, planning/23a §5) — 앱 API(`/api/app/v1/guest-messages/*`)와 같이 쓴다.
// 여기 남은 것은 웹 껍데기뿐: 쿠키 세션으로 `gate()` · service_role 클라이언트 · 「넘긴 일」을 읽을 쿠키 RLS 클라이언트.

/** 대화 머리 「넘긴 일」 표시용 — RLS 세션 클라이언트로 읽어 `guest_messages.view` 규칙이 다시 걸린다. */
async function readOpenHandoff(organizationId: string, conversationId: string): Promise<{ id: string; status: "open" | "claimed" } | null> {
  const session = await getCurrentAppSession();
  if (!session) return null;
  return readOpenHandoffWith(await getSessionSupabaseClient(session), organizationId, conversationId);
}

function readDeps(): GuestReadDeps {
  return { db: db(), readOpenHandoff };
}

export type ListGuestConversationsResult = ({ ok: true } & InboxListData & NavAwaitingCount) | Failure;

export async function listGuestConversations(
  input: {
    status?: string | null;
    building?: string | null;
    channel?: string | null;
    /** 따라잡기 — 이미 펼친 처리 끝의 끝(커서). 그 범위까지 다시 채운다(2026-11-26). */
    doneUntil?: string | null;
  } = {},
): Promise<ListGuestConversationsResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  return listGuestConversationsCore(auth, readDeps(), input);
}

export type ListMoreGuestConversationsResult = ({ ok: true } & InboxDonePage) | Failure;

/**
 * 처리 끝 다음 묶음(무한 스크롤, 47 §5 · §6-1, 2026-11-26) — 권한 · 조직 · 코드 가리기는 목록 읽기와 같다(`guest_messages.view`, 조직은 세션).
 * 커서는 화면이 받은 마지막 처리 끝 줄의 열쇠 — 모양(시각 · uuid)을 확인하고, 읽기는 언제나 세션 조직 안에서만.
 */
export async function listMoreGuestConversations(input: {
  status?: string | null;
  building?: string | null;
  channel?: string | null;
  cursor: string;
}): Promise<ListMoreGuestConversationsResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  return listMoreGuestConversationsCore(auth, readDeps(), input);
}

export type GetGuestConversationRowsResult = ({ ok: true } & InboxRowsResult & NavAwaitingCount) | Failure;

/**
 * 실시간 — 신호가 온 대화 몇 개만 목록 줄로 다시 읽는다(47 §5-9). 권한 · 조직은 목록 읽기와 같다(`guest_messages.view`, 조직은 세션).
 * id 는 신호에서 온 힌트일 뿐이라 조직 밖 id 는 `missing` 으로만 돌아온다.
 * `doneHasMore`(+ `doneCursor`)가 오면 화면이 받은 처리 끝 범위로 창을 판정한다(더 불러온 줄도 실시간으로 고쳐지게).
 */
export async function getGuestConversationRows(input: {
  ids: readonly string[];
  status?: string | null;
  building?: string | null;
  channel?: string | null;
  doneCursor?: string | null;
  doneHasMore?: boolean;
}): Promise<GetGuestConversationRowsResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  return getGuestConversationRowsCore(auth, readDeps(), input);
}

export type SearchGuestConversationsResult = ({ ok: true; query: string } & InboxSearchResult) | Failure;

/** 검색 — 그 조직의 대화 전체(목록 창 밖 포함). 상태 탭은 보지 않고(전체 상태) 건물 · 채널 필터는 그대로 건다. 47 §5-10. */
export async function searchGuestConversations(input: {
  query: string;
  building?: string | null;
  channel?: string | null;
}): Promise<SearchGuestConversationsResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  return searchGuestConversationsCore(auth, readDeps(), input);
}

export type GetGuestConversationResult = ({ ok: true; thread: InboxThread } & NavAwaitingCount) | Failure;

export async function getGuestConversation(conversationId: string): Promise<GetGuestConversationResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  return getGuestConversationCore(auth, readDeps(), conversationId);
}

// ── 쓰기 ─────────────────────────────────────────────────────────────────────
//
// 쓰기 9개의 몸통은 `@/lib/guest-messages/write-core` 에 있다(R2-4, planning/23a §5) — 앱 API 와 같이 쓴다.
// 여기 남은 것은 웹 껍데기뿐: 쿠키 세션으로 `gate()`. 반환값 · 권한 · 부작용은 본체가 한 벌로 가진다.

export type SendGuestReplyResult = CoreSendGuestReplyResult;
export type PrepareGuestReplyPhotoUploadResult = CorePrepareGuestReplyPhotoUploadResult;
export type TranslateResult = CoreTranslateResult;
export type PreviewReplyTranslationResult = CorePreviewReplyTranslationResult;

/** 답장 사진 올릴 자리 받기(47 §4-1). 권한은 답장과 같다. */
export async function prepareGuestReplyPhotoUpload(input: {
  conversationId: string;
  count: number;
  mimes: string[];
}): Promise<PrepareGuestReplyPhotoUploadResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return prepareGuestReplyPhotoUploadCore(auth, input);
}

/** 답장 보내기 — 같은 `idempotencyKey` 로 두 번 오면 첫 줄을 돌려준다. */
export async function sendGuestReply(input: {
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
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return sendGuestReplyCore(auth, input);
}

/** 내부 메모 — 손님에게 안 보이고 상태를 바꾸지 않는다(§4-0). 직접 예약에도 쓸 수 있다. */
export async function addGuestInternalNote(input: { conversationId: string; body: string }): Promise<Ok | Failure> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return addGuestInternalNoteCore(auth, input);
}

/** 「처리 끝」(done = true) · 되돌리기(done = false → 답장 기다림). */
export async function setGuestConversationDone(conversationId: string, done: boolean): Promise<Ok | Failure> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return setGuestConversationDoneCore(auth, conversationId, done);
}

/** 「나중에」 — 도쿄 기준 시각까지 목록 「나중에」로. 끝나면 다시 답장 기다림(§6-1). */
export async function snoozeGuestConversation(
  conversationId: string,
  input: SnoozeInput,
): Promise<(Ok & { snoozeUntil: string }) | Failure> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return snoozeGuestConversationCore(auth, conversationId, input);
}

/** 「나중에」 풀기 — 손님 말이 답장보다 나중이면 답장 기다림, 아니면 처리 끝. */
export async function unsnoozeGuestConversation(conversationId: string): Promise<Ok | Failure> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return unsnoozeGuestConversationCore(auth, conversationId);
}

/** 손님 말 → 보는 사람 언어. 번역은 「읽기」다 — 보기 권한만으로(게스트 피드백 리뷰 번역과 같다). */
export async function translateGuestMessage(messageId: string, lang?: string | null): Promise<TranslateResult> {
  const auth = await gate(false);
  if (!auth.ok) return auth;
  return translateGuestMessageCore(auth, messageId, lang);
}

/** 답장 → 고른 언어 미리 보기(보내기 전 확인 — §9). */
export async function previewReplyTranslation(input: {
  conversationId: string;
  text: string;
  targetLang?: string | null;
}): Promise<PreviewReplyTranslationResult> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return previewReplyTranslationCore(auth, input);
}

/** 다시 보내기 — 「나갔는지 모름」 줄은 화면이 먼저 확인을 받고 `confirmUncertain: true` 로 부른다. */
export async function retryGuestOutbox(outboxId: string, options: { confirmUncertain?: boolean } = {}): Promise<Ok | Failure> {
  const auth = await gate(true);
  if (!auth.ok) return auth;
  return retryGuestOutboxCore(auth, outboxId, options);
}
