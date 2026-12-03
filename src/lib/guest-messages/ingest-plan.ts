/**
 * 받은 메시지를 어떻게 넣을지 정한다 — **순수**. DB 는 `store.ts` 가 이 결과대로 쓴다.
 * docs/product/47-guest-messaging.md §4 「중복 막기」 · 「보낸 메시지 되돌아옴」 · §6-1
 */

import { isImagesOnlyEcho, splitEchoImages, isPhotoOutboxRow } from "@/lib/guest-messages/reply-photos";
import type { GuestConversationStatus, NormalizedMessage } from "@/lib/guest-messages/types";

/**
 * 보냈거나 보내는 중인 발송 큐 줄(status = sent · sending · uncertain) — 되돌아온 host 메시지와 맞춘다.
 * `sending` · `uncertain` 도 본다: 발송 작업이 결과를 저장하기 전에 웹훅이 먼저 올 수 있고(경합),
 * 결과를 모르는 줄은 되돌아옴이 곧 「나갔다」는 증거다.
 */
export type SentOutboxRow = {
  id: string;
  status?: "sent" | "sending" | "uncertain";
  external_id: string | null;
  body: string;
  sent_at: string | null;
  created_at?: string | null;
  /** 발송 작업이 마지막으로 잡은 시각 — 다시 보내기 · 429 로 밀린 줄은 만든 시각보다 실제로 나간 때에 가깝다. */
  claimed_at?: string | null;
  /** 사진 답장 줄이면 사진 하나(`[{ path, mime, bytes, name }]`). 글 줄 · 예전 줄은 비었거나 없음. */
  attachments?: unknown;
  group_index?: number | null;
  /** 답장 묶음 — 글이 있는 사진 답장이면 글 줄 id. Booking.com 글 + 첫 사진(한 줄로 나감)의 짝을 찾는 데 쓴다. */
  reply_group_id?: string | null;
};

export type EchoMerge = {
  message: NormalizedMessage;
  outboxId: string;
  /**
   * 외부 번호로 맞췄나 · 같은 글 + 가까운 시각 · 사진만 온 되돌아옴을 가장 오래된 사진 줄에(47 §4) · `merged` = Booking.com 글 +
   * 첫 사진을 한 줄로 보낸 것의 되돌아옴(글 + 사진)이 글 줄에 맞았을 때 그 짝 사진 줄(같은 번호를 같이 받는다).
   */
  matchedBy: "external_id" | "body" | "photo" | "merged";
};

export type IngestPlan = {
  inserts: NormalizedMessage[];
  echoMerges: EchoMerge[];
  /** 이미 있는 번호 — 건너뜀. */
  duplicates: number;
  /** 이미 있는데 읽음 표시가 없던 줄 중, 이번에 통로가 읽음이라고 준 것 — `read_at` 을 채운다. */
  markReadExternalIds: string[];
};

/** 번호를 모르는 보낸 줄을 글로 맞출 때 허용하는 시각 차이. */
export const ECHO_BODY_MATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * 사진만 온 되돌아옴을 번호 없는 사진 줄에 맞출 때 — 줄의 보낸 시각보다 5분 앞 ~ 15분 뒤(Beds24 사진 되돌아옴은 몇 초 뒤에 온다).
 * 글이 없으니 글로 맞출 수 없어 짧게 잡는다.
 */
export const ECHO_PHOTO_MATCH_BEFORE_MS = 5 * 60 * 1000;
export const ECHO_PHOTO_MATCH_AFTER_MS = 15 * 60 * 1000;

function rowTime(row: SentOutboxRow): number {
  return Date.parse(row.sent_at ?? row.claimed_at ?? row.created_at ?? "");
}

function normalizeBody(body: string): string {
  return body.replace(/\s+/g, " ").trim();
}

export function planIngest(args: {
  incoming: readonly NormalizedMessage[];
  existingExternalIds: ReadonlySet<string>;
  /** 이미 있는 줄 중 `read_at` 이 비어 있는 번호. */
  existingUnreadExternalIds?: ReadonlySet<string>;
  sentOutbox: readonly SentOutboxRow[];
  /** 메시지 줄이 이미 Beds24 번호를 가진 큐 줄 — 되돌아옴이 이미 붙었다(큐 줄 번호 쓰기만 놓침). 다시 짝짓지 않는다. */
  pairedOutboxIds?: ReadonlySet<string>;
}): IngestPlan {
  const inserts: NormalizedMessage[] = [];
  const markRead = new Set<string>();
  const echoMerges: EchoMerge[] = [];
  let duplicates = 0;
  const seen = new Set<string>();
  const usedOutbox = new Set<string>(args.pairedOutboxIds ?? []);
  const byExternal = new Map<string, SentOutboxRow>();
  for (const row of args.sentOutbox) {
    if (!row.external_id) continue;
    // Booking.com 글 + 첫 사진은 두 큐 줄이 같은 번호를 갖는다 — 글 줄(group_index 0)에 잇는다.
    const prev = byExternal.get(row.external_id);
    if (!prev || (row.group_index ?? 0) < (prev.group_index ?? 0)) byExternal.set(row.external_id, row);
  }

  // 사진만 온 되돌아옴: sent → uncertain → sending 순(앞 사진의 되돌아옴이 다음 sending 사진에 붙지 않게, 「모름」 사진이 뒤 sent 사진의
  // 되돌아옴을 가로채지 않게). sending 은 POST 성공 뒤 저장 전(함수 잘림 · 웹훅이 먼저)일 수 있어 후보로 두되, 잡은 시각이
  // 되돌아옴보다 앞인 줄만 — 직원이 Airbnb 앱에서 직접 보낸 사진이 그 뒤에 잡힌(아직 POST 전) 줄에 붙지 않게.
  const statusRank = (row: SentOutboxRow) => (row.status === "sending" ? 2 : row.status === "uncertain" ? 1 : 0);
  const photoRows = args.sentOutbox
    .filter((row) => !row.external_id && isPhotoOutboxRow(row))
    .sort(
      (a, b) =>
        statusRank(a) - statusRank(b) || rowTime(a) - rowTime(b) || (a.group_index ?? 0) - (b.group_index ?? 0),
    );

  const ordered = [...args.incoming].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
  for (const message of ordered) {
    if (seen.has(message.externalId) || args.existingExternalIds.has(message.externalId)) {
      if (message.read && args.existingUnreadExternalIds?.has(message.externalId)) markRead.add(message.externalId);
      duplicates += 1;
      continue;
    }
    seen.add(message.externalId);

    if (message.direction === "host") {
      const exact = byExternal.get(message.externalId);
      if (exact && !usedOutbox.has(exact.id)) {
        usedOutbox.add(exact.id);
        echoMerges.push({ message, outboxId: exact.id, matchedBy: "external_id" });
        continue;
      }
      const target = normalizeBody(message.body);
      // 글 + 사진이 한 메시지로 되돌아왔다(Booking.com 글 + 첫 사진) — 사진을 뺀 글로도 맞춘다(큐 줄 글도 같은 함수로 정리).
      const echoSplit = splitEchoImages(message.body);
      const withPhoto = (echoSplit.hadImages || message.attachments.length > 0) && echoSplit.text !== "";
      const sentAt = Date.parse(message.sentAt);
      // 사진을 뺀 글로 맞추는 건 첫 사진과 한 줄로 나간 글 줄만 — 같은 글을 앞서 글만 보낸 줄이 가로채지 않게.
      const mergedPhotoOf = (textRow: SentOutboxRow) =>
        args.sentOutbox.find(
          (row) =>
            !row.external_id &&
            !usedOutbox.has(row.id) &&
            isPhotoOutboxRow(row) &&
            row.group_index === 1 &&
            row.reply_group_id === textRow.id,
        ) ?? null;
      const byBody = args.sentOutbox.find(
        (row) =>
          !row.external_id &&
          !usedOutbox.has(row.id) &&
          !isPhotoOutboxRow(row) &&
          (normalizeBody(row.body) === target ||
            (withPhoto && splitEchoImages(row.body).text === echoSplit.text && mergedPhotoOf(row) !== null)) &&
          Math.abs(Date.parse(row.sent_at ?? row.created_at ?? message.sentAt) - sentAt) <= ECHO_BODY_MATCH_WINDOW_MS,
      );
      if (byBody) {
        usedOutbox.add(byBody.id);
        echoMerges.push({ message, outboxId: byBody.id, matchedBy: "body" });
        if (withPhoto) {
          // 같이 실려 나간 첫 사진 줄도 같은 되돌아옴으로 끝낸다(따로 오는 되돌아옴이 없다).
          const companion = mergedPhotoOf(byBody);
          if (companion) {
            usedOutbox.add(companion.id);
            echoMerges.push({ message, outboxId: companion.id, matchedBy: "merged" });
          }
        }
        continue;
      }
      if (isImagesOnlyEcho(message)) {
        const byPhoto = photoRows.find((row) => {
          if (usedOutbox.has(row.id)) return false;
          const diff = sentAt - rowTime(row);
          if (row.status === "sending") return diff >= 0 && diff <= ECHO_PHOTO_MATCH_AFTER_MS;
          return diff >= -ECHO_PHOTO_MATCH_BEFORE_MS && diff <= ECHO_PHOTO_MATCH_AFTER_MS;
        });
        if (byPhoto) {
          usedOutbox.add(byPhoto.id);
          echoMerges.push({ message, outboxId: byPhoto.id, matchedBy: "photo" });
          continue;
        }
      }
    }
    inserts.push(message);
  }
  return { inserts, echoMerges, duplicates, markReadExternalIds: [...markRead] };
}

export type ConversationStateFields = {
  status: GuestConversationStatus;
  snooze_until: string | null;
  last_guest_at: string | null;
  last_reply_at: string | null;
  last_message_at: string | null;
};

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

const ms = (iso: string | null) => (iso ? Date.parse(iso) : null);

/** 대화를 새로 만들 때, 이보다 오래된 손님 말은 「답장 기다림」을 만들지 않는다(웹훅은 이력 전체를 싣는다). */
export const NEW_CONVERSATION_STALE_MS = 48 * 60 * 60 * 1000;

/** DB 함수 `guest_conversation_apply_messages` 에 넘길 값. */
export type ApplyMessagesParams = {
  guestAt: string | null;
  /** 「답장 기다림」을 만들 수 있는 손님 말(안 읽음)의 가장 늦은 시각. */
  unreadGuestAt: string | null;
  replyAt: string | null;
  messageAt: string | null;
};

/**
 * 새로 들어온 메시지(넣은 것 + 합친 것) → DB 함수 인자.
 * - 통로가 이미 읽음(`read = true`)이라고 준 손님 말은 기다림을 만들지 않는다(누군가 Beds24 에서 이미 봤다).
 * - 새 대화이고 가장 늦은 안 읽은 손님 말이 48시간보다 오래됐으면 기다림을 만들지 않는다(첫 웹훅의 옛 이력).
 * - 내부 메모 · 시스템 줄(리뷰 알림 등)은 답장으로 치지 않고 last_message_at(목록 순서)도 올리지 않는다 — 순서는 손님 말 · 우리 답장만.
 */
export function summarizeAddedMessages(
  added: readonly Pick<NormalizedMessage, "direction" | "sentAt" | "read">[],
  options: { isNewConversation: boolean; now: Date },
): ApplyMessagesParams {
  let guestAt: string | null = null;
  let unreadGuestAt: string | null = null;
  let replyAt: string | null = null;
  let messageAt: string | null = null;
  for (const message of added) {
    if (message.direction === "guest" || message.direction === "host") {
      messageAt = maxIso(messageAt, message.sentAt);
    }
    if (message.direction === "guest") {
      guestAt = maxIso(guestAt, message.sentAt);
      if (!message.read) unreadGuestAt = maxIso(unreadGuestAt, message.sentAt);
    } else if (message.direction === "host") {
      replyAt = maxIso(replyAt, message.sentAt);
    }
  }
  if (
    options.isNewConversation &&
    unreadGuestAt &&
    Date.parse(unreadGuestAt) < options.now.getTime() - NEW_CONVERSATION_STALE_MS
  ) {
    unreadGuestAt = null;
  }
  return { guestAt, unreadGuestAt, replyAt, messageAt };
}

/**
 * 대화 상태 바꾸기 — **DB 함수 `guest_conversation_apply_messages`(마이그레이션 202611120002 → 202611130001 에서 다시 정의)의 거울**. 실제 저장은 DB 함수가
 * 한 문장으로 한다(읽고 → 고치기 사이에 직원 「처리 끝」이 덮이지 않게). 이 함수는 규칙 시험용이고, 둘을 고칠 때는 함께 고친다.
 *
 * - 시각 칸은 뒤로 가지 않는다.
 * - 「답장 기다림」: 새 안 읽은 손님 말이 지금까지의 손님 말 · 답장보다 모두 나중일 때만. 「나중에」가 안 끝났으면 snoozed 그대로.
 * - 답장이 마지막 손님 말 이후면 awaiting → done.
 */
export function nextConversationState(
  current: ConversationStateFields,
  params: ApplyMessagesParams,
  now: Date,
): ConversationStateFields {
  const lastGuest = maxIso(current.last_guest_at, params.guestAt);
  const lastReply = maxIso(current.last_reply_at, params.replyAt);
  const lastMessage = maxIso(current.last_message_at, params.messageAt);
  const unread = ms(params.unreadGuestAt);
  const reopens =
    unread !== null &&
    (current.last_guest_at === null || unread > Date.parse(current.last_guest_at)) &&
    (lastReply === null || unread > Date.parse(lastReply));
  const snoozeActive =
    current.status === "snoozed" && !!current.snooze_until && Date.parse(current.snooze_until) > now.getTime();

  let status = current.status;
  let snoozeUntil = current.snooze_until;
  if (reopens) {
    if (!snoozeActive) {
      status = "awaiting";
      snoozeUntil = null;
    }
  } else if (
    // 끝난 「나중에」는 답장 기다림과 같이 본다(202611130001 판).
    (current.status === "awaiting" || (current.status === "snoozed" && !snoozeActive)) &&
    params.replyAt !== null &&
    lastReply !== null &&
    Date.parse(lastReply) >= (lastGuest ? Date.parse(lastGuest) : -Infinity)
  ) {
    status = "done";
    snoozeUntil = null;
  }
  return { status, snooze_until: snoozeUntil, last_guest_at: lastGuest, last_reply_at: lastReply, last_message_at: lastMessage };
}
