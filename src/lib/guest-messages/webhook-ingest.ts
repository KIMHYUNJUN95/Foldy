/**
 * Beds24 예약 웹훅 → 손님 메시지 (2026-11-12, 47 §4). `/api/beds24/webhook` 이 예약 처리 **뒤에**, 응답 뒤(`after()`)에 부른다.
 *
 * - Beds24 를 새로 부르지 않는다(크레딧 0). 본문에 실린 `messages` 만 쓴다.
 * - 조직은 우리 DB 매핑만(`org-resolve.ts`) — 매핑이 정확히 한 회사일 때만 넣는다. 서버 기본값(`BEDS24_DEFAULT_ORGANIZATION_ID`)으로
 *   떨어지지 않는다(못 정하면 `skippedNoOrganization`, 매핑을 못 읽으면 `failedBookings` — 보정 조회가 다시 본다, 2026-12-03 점검 수정).
 * - 메시지가 없어도 그 조직의 `last_webhook_at` 은 고친다(「받는 통로 멈춤」 판단, §6-2).
 * - 「?」가 든 새 줄이 들어간 예약은 `emojiSuspects` 로 돌려준다 — 라우트가 응답 뒤 그 예약만 API 로 다시 읽어 이모지를 되살린다(47 §4-0-3).
 * - **절대 던지지 않는다** — 예약 처리는 이미 끝났고, 여기 실패가 웹훅 응답을 바꾸면 안 된다.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { Beds24JsonRecord } from "@/lib/beds24/booking-payload";
import type { ProcessWebhookBookingResult } from "@/lib/beds24/process-webhook-booking";
import type { EmojiHealSuspect } from "@/lib/guest-messages/emoji-repair";
import {
  extractBeds24WebhookMessages,
  hasNonEmptyMessagesArray,
  readBookingContext,
  redactMessageAttachments,
} from "@/lib/guest-messages/beds24-normalize";
import { createGuestMessageIngestWaitBudget, withGuestMessageIngestLock } from "@/lib/guest-messages/ingest-lock";
import { resolveMessageOrganization, type MessageOrganizationPin, type ResolvedOrganization } from "@/lib/guest-messages/org-resolve";
import {
  groupMessagesByBooking,
  ingestConversationMessages,
  recordChannelState,
  resolveConversationSeed,
} from "@/lib/guest-messages/store";
import type { NormalizedBookingContext, NormalizedMessage } from "@/lib/guest-messages/types";

/**
 * 임시 원문 기록(V1, 47 §3-4) — 환경변수 `BEDS24_WEBHOOK_CAPTURE_MESSAGES=1` 이고 본문에 비어 있지 않은 `messages` 가 있을 때만.
 * 실제 배달 모양을 확인하면 끈다(기본 꺼짐).
 */
export function shouldCaptureWebhookMessages(body: unknown, flag: string | undefined = process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES): boolean {
  if (flag?.trim() !== "1") return false;
  return hasNonEmptyMessagesArray(body);
}

/**
 * 회사별 원문 기록(PMS 0-A-1 ④) — env `=1` AND 이 배달에 든 예약들의 회사가 **모두** 칸(`beds24_webhook_capture_messages`)을 켰을 때만.
 * 원문 하나에 모든 예약이 같이 실리므로 한 회사라도 꺼 두었거나, 한 예약이라도 회사를 못 정하면 기록하지 않는다.
 * 회사 정하기 · 칸 읽기는 주입(라우트가 `resolveMessageOrganization` · `isWebhookCaptureEnabledForOrg` 를 넘긴다).
 */
export async function shouldCaptureWebhookMessagesForOrgs(args: {
  body: unknown;
  bookingPayloads: readonly Beds24JsonRecord[];
  resolveOrganizationId: (ids: { externalPropertyId: string | null; externalRoomId: string | null }) => Promise<string | null>;
  orgAllowsCapture: (organizationId: string) => Promise<boolean>;
  flag?: string | undefined;
}): Promise<boolean> {
  const flag = "flag" in args ? args.flag : process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES;
  if (!shouldCaptureWebhookMessages(args.body, flag)) return false;
  const organizationIds = new Set<string>();
  for (const payload of args.bookingPayloads) {
    const context = readBookingContext(payload);
    const organizationId = await args.resolveOrganizationId({
      externalPropertyId: context?.externalPropertyId ?? null,
      externalRoomId: context?.externalRoomId ?? null,
    });
    // 한 예약이라도 회사를 못 정하면 기록하지 않는다 — 원문에 그 예약도 같이 실린다(2026-12-02 검토 L1).
    if (!organizationId) return false;
    organizationIds.add(organizationId);
  }
  if (organizationIds.size === 0) return false;
  for (const organizationId of organizationIds) {
    if (!(await args.orgAllowsCapture(organizationId))) return false;
  }
  return true;
}

/** 임시 원문 상한(글자). 넘으면 앞부분 표본 + 길이만(거절 배달 `capRejectedBody` 와 같은 방식, 메시지 이력이 길어 상한은 넉넉히). */
export const MAX_CAPTURED_MESSAGES_CHARS = 60_000;
export const CAPTURED_MESSAGES_SAMPLE_CHARS = 12_000;

/** 임시 원문 기록에 넣을 값 — 첨부는 길이만, 크기 상한. */
export function prepareCapturedMessagesPayload(body: unknown): unknown {
  const redacted = redactMessageAttachments(body);
  let serialized: string;
  try {
    serialized = JSON.stringify(redacted) ?? "";
  } catch {
    return { unserializable: true };
  }
  if (serialized.length <= MAX_CAPTURED_MESSAGES_CHARS) return redacted;
  return { truncated: true, length: serialized.length, sample: serialized.slice(0, CAPTURED_MESSAGES_SAMPLE_CHARS) };
}

/** 시간대 없는 시각을 UTC 로 읽은 메시지 수 — 경고로 남긴다(V1 에서 실제 형식 확인). */
export function warnAssumedUtcTimes(messages: readonly NormalizedMessage[], label: string): number {
  const count = messages.filter((message) => message.timeAssumedUtc).length;
  if (count > 0) console.warn(`[guest-messages/${label}] message times without timezone read as UTC`, { count });
  return count;
}

type BookingEntry = {
  context: NormalizedBookingContext;
  organization: ResolvedOrganization;
  reservationId: string | null;
};

export type WebhookIngestSummary = {
  messages: number;
  inserted: number;
  merged: number;
  duplicates: number;
  skippedNoOrganization: number;
  assumedUtcTimes: number;
  failedBookings: number;
  /** 조직 → 이번에 새로 들어간 메시지 id — 응답 뒤 사진 사본(47 §5-8)은 이 줄들만(밀린 것은 따라잡기 라우트). */
  mediaMessageIds: Record<string, string[]>;
  /** 이모지가 「?」로 가려졌을 수 있는 새 줄이 들어간 예약(47 §4-0-3) — 응답 뒤 그 예약만 다시 읽는다. */
  emojiSuspects: EmojiHealSuspect[];
};

export async function ingestBeds24WebhookMessages(args: {
  supabase: SupabaseClient<Database>;
  body: unknown;
  bookingPayloads: readonly Beds24JsonRecord[];
  results: readonly ProcessWebhookBookingResult[];
  /** 연결 주소(0-C-2a) — 연결 줄의 회사로 고정 · 연결이 본 숙소 번호(`org-resolve.ts`). */
  pinOrganization?: MessageOrganizationPin;
  now?: Date;
  /** 시험용 — 같은 예약 잠금을 다시 잡기 전 기다리는 간격(`ingest-lock.ts`). */
  ingestLockWaitsMs?: readonly number[];
  /** 시험용 — 배달 하나의 잠금 기다림 예산(기본 `GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS`). */
  ingestLockWaitBudgetMs?: number;
}): Promise<WebhookIngestSummary> {
  const summary: WebhookIngestSummary = {
    messages: 0,
    inserted: 0,
    merged: 0,
    duplicates: 0,
    skippedNoOrganization: 0,
    assumedUtcTimes: 0,
    failedBookings: 0,
    mediaMessageIds: {},
    emojiSuspects: [],
  };
  try {
    const now = args.now ?? new Date();
    const nowIso = now.toISOString();
    const messages = extractBeds24WebhookMessages(args.body, nowIso);
    summary.messages = messages.length;
    summary.assumedUtcTimes = warnAssumedUtcTimes(messages, "webhook");

    const resolveOrg = (externalPropertyId: string | null, externalRoomId: string | null) =>
      resolveMessageOrganization(args.supabase, { externalPropertyId, externalRoomId }, args.pinOrganization);

    // 예약마다 조직 찾기는 서로 기다릴 일이 없다 — 동시에(2026-11-19 성능). 같은 예약 번호는 처음 것만, 넣는 순서는 본문 순서 그대로.
    const pending: Array<{ context: NormalizedBookingContext; reservationId: string | null }> = [];
    const seenBookings = new Set<string>();
    for (let index = 0; index < args.bookingPayloads.length; index += 1) {
      const context = readBookingContext(args.bookingPayloads[index]);
      if (!context || seenBookings.has(context.providerBookingId)) continue;
      seenBookings.add(context.providerBookingId);
      const result = args.results[index];
      pending.push({ context, reservationId: result && result.ok ? result.reservationId ?? null : null });
    }
    const organizations = await Promise.all(
      pending.map((entry) => resolveOrg(entry.context.externalPropertyId, entry.context.externalRoomId)),
    );
    const bookings = new Map<string, BookingEntry>();
    pending.forEach((entry, index) => {
      bookings.set(entry.context.providerBookingId, { ...entry, organization: organizations[index] });
    });

    const touched = new Map<string, boolean>();
    for (const entry of bookings.values()) {
      const id = entry.organization.organizationId;
      if (id) touched.set(id, touched.get(id) ?? false);
    }

    const lockWaitBudget = createGuestMessageIngestWaitBudget(args.ingestLockWaitBudgetMs);
    for (const [providerBookingId, group] of groupMessagesByBooking(messages)) {
      const entry = bookings.get(providerBookingId) ?? null;
      const first = group[0];
      const context = entry?.context ?? group.find((message) => message.booking)?.booking ?? null;
      const organization = entry?.organization ?? (await resolveOrg(first.externalPropertyId, first.externalRoomId));
      const organizationId = organization.organizationId;
      if (organization.readFailed) {
        summary.failedBookings += 1;
        console.error("[guest-messages/webhook] organization mapping read failed — skipped", { providerBookingId, messages: group.length });
        continue;
      }
      if (!organizationId) {
        summary.skippedNoOrganization += group.length;
        console.warn("[guest-messages/webhook] no organization for booking — skipped", { providerBookingId, messages: group.length });
        continue;
      }
      touched.set(organizationId, true);
      try {
        // 같은 배달이 두 주소로 동시에 와도 같은 회사 · 예약은 하나씩(고유 키 대기 → 57014 방지). 진 쪽은 이긴 쪽이 넣은 뒤 읽기만 한다.
        const result = await withGuestMessageIngestLock(
          args.supabase,
          { organizationId, provider: "beds24", providerBookingId },
          async () => {
            const seed = await resolveConversationSeed(args.supabase, {
              organizationId,
              providerBookingId,
              booking: context,
              externalPropertyId: first.externalPropertyId,
              externalRoomId: first.externalRoomId,
              reservationId: entry?.reservationId ?? null,
            });
            return ingestConversationMessages(args.supabase, {
              organizationId,
              provider: "beds24",
              providerBookingId,
              seed,
              messages: group,
              now,
            });
          },
          { budget: lockWaitBudget, ...(args.ingestLockWaitsMs ? { waitsMs: args.ingestLockWaitsMs } : {}) },
        );
        summary.inserted += result.inserted;
        if (result.insertedIds?.length) {
          summary.mediaMessageIds[organizationId] = [...(summary.mediaMessageIds[organizationId] ?? []), ...result.insertedIds];
        }
        if (result.maskedInserted) {
          summary.emojiSuspects.push({
            organizationId,
            conversationId: result.conversationId,
            providerBookingId,
            insertedAt: new Date().toISOString(),
          });
        }
        summary.merged += result.merged;
        summary.duplicates += result.duplicates;
      } catch (error) {
        summary.failedBookings += 1;
        console.error("[guest-messages/webhook] booking ingest failed", {
          providerBookingId,
          error: error instanceof Error ? error.message : "unknown",
        });
      }
    }

    for (const [organizationId, hadMessages] of touched) {
      await recordChannelState(args.supabase, organizationId, {
        last_webhook_at: nowIso,
        ...(hadMessages ? { last_message_webhook_at: nowIso } : {}),
      });
    }
  } catch (error) {
    console.error("[guest-messages/webhook] ingest failed", error instanceof Error ? error.message : "unknown");
  }
  return summary;
}
