/**
 * 발송 작업 — 발송 큐 한 바퀴를 DB 에 잇는다(2단계, 2026-11-13). docs/product/47-guest-messaging.md §4 「발송 계약」 · §4-1
 *
 * 순서: 보낼 차례인 줄 읽기 → `sending` 으로 잡기(같은 줄을 두 작업이 동시에 보내지 않게, `status = queued` 조건) →
 * `processOutboxBatch`(순위 · 크레딧 선 · 429 · 보내기 전 실패 · uncertain) → 결과 저장(`status = sending` 조건) →
 * `sent` 면 메시지 줄을 `outbox_id` 로 잇고(되돌아옴이 먼저 만든 줄이 있으면 그 줄) 대화 상태를 DB 함수로 바꾼다.
 * 이번에 안 보낸 줄(크레딧 선 · 앞 묶음 멈춤)은 다시 `queued`.
 *
 * **실제 Beds24 호출은 `GUEST_MESSAGES_SEND_ENABLED=1` 일 때만**(기본 꺼짐). 꺼져 있으면 아무것도 하지 않는다 —
 * 줄은 `queued` 그대로, 화면은 「보낼 차례 기다림」. docs/engineering/07-environment-setup.md
 *
 * 서버 전용(service_role). 본문 · 손님 이름은 로그에 남기지 않는다.
 */

import { logSystemActivities } from "@/lib/activity-log";
import "server-only";
import { isUnverifiedMarker, UNVERIFIED_MARKER_KEY } from "@/lib/beds24/unverified-marker";
import { userCreditActor, withBeds24CreditScope } from "@/lib/beds24/credit-ledger";
import type { Beds24CreditActor } from "@/lib/beds24/credit-usage-types";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createServerBeds24GuestMessageAdapter } from "@/lib/guest-messages/adapter-server";
import { closeGuestStalledIncidents } from "@/lib/notifications/sources/guest-messages";
import { processOutboxBatch, OUTBOX_BATCH_LIMIT, type OutboxRow, type OutboxUpdate } from "@/lib/guest-messages/outbox";
import { toChannelKey } from "@/lib/guest-messages/inbox-model";
import { AUTO_LATE_GRACE_MS, autoBookingStatus } from "@/lib/guest-messages/auto-model";
import type { GuestMessageChannelAdapter } from "@/lib/guest-messages/types";
import { isPhotoOutboxRow, outboxPhotoOf } from "@/lib/guest-messages/reply-photos";
import {
  cancelledConversationIds,
  loadOutboxPhoto,
  OUTBOX_PHOTO_DOWNLOAD_TIMEOUT_MS,
} from "@/lib/guest-messages/reply-photos-server";
import { BEDS24_SEND_TIMEOUT_MS } from "@/lib/guest-messages/beds24-adapter";
import type { Json } from "@/types/database";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { autoSendEnvOn } from "@/lib/ai/auto-reply-model";

type Client = SupabaseClient<Database>;

/**
 * 플랫폼 비상 스위치만(env `GUEST_MESSAGES_SEND_ENABLED=1`). 회사마다의 실제 발송 여부는
 * `isGuestMessageSendEnabledForOrg`(env AND `organization_settings.guest_messages_send_enabled`, PMS 0-A-1 ④).
 */
export function isGuestMessageSendEnabled(flag: string | undefined = process.env.GUEST_MESSAGES_SEND_ENABLED): boolean {
  return flag?.trim() === "1";
}

export type RunGuestOutboxResult =
  | { ran: false; reason: "disabled" | "empty" | "not_claimed" | "time_budget" }
  | {
      ran: true;
      sent: number;
      failed: number;
      uncertain: number;
      requeued: number;
      stoppedReason: string | null;
    };

type DueRow = {
  id: string;
  kind: "reply" | "auto" | "ai";
  attempts: number;
  next_try_at: string;
  created_at: string;
  body: string;
  conversation_id: string;
  created_by: string | null;
  attachments: unknown;
  /** 잡기 함수(`guest_message_claim_outbox`)는 표 줄 전체(o.*)를 돌려준다 — 답장 묶음(글 줄 id)과 순서(0 = 글, 1~5 = 사진). */
  reply_group_id?: string | null;
  group_index?: number | null;
};

/**
 * 크레딧 기록의 「누가」 — 한 번의 보내기(묶음)가 **한 직원의 답장만**이면 그 직원, 자동 안내가 섞였거나
 * 여러 직원이면 자동. 이름은 지금 프로필 이름(못 읽으면 빈 이름 — 화면이 「이름 없음」으로 보인다).
 */
/** 잡은 뒤에 부른다 — 기록용이라 실패해도 던지지 않고 자동으로 남긴다(던지면 잡은 줄이 sending 에 멈춘다). */
export async function resolveOutboxCreditActor(
  supabase: Client,
  rows: Pick<DueRow, "kind" | "created_by">[],
): Promise<Beds24CreditActor> {
  const auto: Beds24CreditActor = { kind: "auto", job: "guest_messages_outbox" };
  const senders = new Set(rows.map((row) => (row.kind === "reply" ? row.created_by : null)));
  const [only] = [...senders];
  if (senders.size !== 1 || !only) return auto;
  try {
    const profile = await supabase.from("profiles").select("name").eq("id", only).maybeSingle();
    return userCreditActor({ id: only, name: (profile.data as { name: string | null } | null)?.name ?? null });
  } catch {
    return auto;
  }
}

export async function runGuestOutbox(
  supabase: Client,
  organizationId: string,
  deps: {
    now?: Date;
    enabled?: boolean;
    adapter?: Pick<GuestMessageChannelAdapter, "send">;
    /** 새 묶음을 시작하지 않는 시각(ms, `Date.now()` 기준). 라우트는 함수 시작부터 잰 `outboxDeadlineFrom()` 을 넘긴다. */
    deadlineMs?: number;
    /** AI 자동 응답 줄(kind ai)을 보내도 되나 — 기본은 플랫폼 스위치(`GUEST_AI_AUTO_SEND_ENABLED=1`). 꺼져 있으면 잡은 줄을 버린다. */
    aiAutoEnabled?: boolean;
  } = {},
): Promise<RunGuestOutboxResult> {
  if (!(deps.enabled ?? (await isGuestMessageSendEnabledForOrg(supabase, organizationId)))) return { ran: false, reason: "disabled" };
  const deadlineMs = deps.deadlineMs ?? outboxDeadlineFrom(Date.now());
  if (Date.now() >= deadlineMs) return { ran: false, reason: "time_budget" };
  const now = deps.now ?? new Date();
  const nowIso = now.toISOString();

  // 0. 멈춘 줄 풀기 — 잡은 뒤 결과를 저장하지 못하고 멈춘 sending 줄. 나갔을 수도 있으니 다시 보내지 않고 「모름」으로.
  await releaseStuckSending(supabase, organizationId, now);

  // 직원 답장을 먼저 읽고, 남은 자리를 자동 안내로 채운다 — 자동 안내가 수백 줄 밀려 있어도 답장이 밀려나지 않게.
  const slots = OUTBOX_BATCH_LIMIT * 2;
  const readDue = (kind: "reply" | "auto" | "ai", limit: number) =>
    supabase
      .from("guest_message_outbox")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("status", "queued")
      .eq("kind", kind)
      .lte("next_try_at", nowIso)
      .order("created_at", { ascending: true })
      .limit(limit);
  const dueReplies = await readDue("reply", slots);
  if (dueReplies.error) throw new Error(`outbox due read failed: ${dueReplies.error.message}`);
  const dueIds = ((dueReplies.data ?? []) as Array<{ id: string }>).map((row) => row.id).slice(0, slots);
  if (dueIds.length < slots) {
    const dueAuto = await readDue("auto", slots - dueIds.length);
    if (dueAuto.error) throw new Error(`outbox due read failed: ${dueAuto.error.message}`);
    dueIds.push(...((dueAuto.data ?? []) as Array<{ id: string }>).map((row) => row.id).slice(0, slots - dueIds.length));
  }
  // AI 자동 응답(kind 'ai', 51d §5)은 직원 답장 · 자동 안내 다음 — 남은 자리만 쓴다. 못 읽으면 이번 바퀴에서는 빼고 간다
  // (AI 줄 때문에 직원 답장이 멈추지 않게).
  if (dueIds.length < slots) {
    const dueAi = await readDue("ai", slots - dueIds.length);
    if (dueAi.error) console.error("[guest-messages/outbox] ai due read failed", dueAi.error.code ?? "unknown");
    else dueIds.push(...((dueAi.data ?? []) as Array<{ id: string }>).map((row) => row.id).slice(0, slots - dueIds.length));
  }
  if (dueIds.length === 0) return { ran: false, reason: "empty" };

  // 잡기(DB 함수 guest_message_claim_outbox) — 다른 작업이 먼저 잡은 줄 · 그 사이 고치거나 취소한 줄은 빠진다. 같은 대화에
  // 먼저 만든 끝나지 않은 답장 줄(보내는 중 · 미뤄져 아직 차례가 아님)이 있으면 그 줄도 이번에 잡지 않는다 — 동시 두 바퀴 ·
  // 미룬 줄 뒤의 줄이 순서를 앞지르지 않게(47 §4-1). **보낼 글은 잡을 때 돌려받은 값**을 쓴다(읽은 뒤 고친 글이 옛 글로 나가지 않게).
  const claimed = await supabase.rpc("guest_message_claim_outbox", {
    p_organization_id: organizationId,
    p_ids: dueIds,
    p_now: nowIso,
  });
  if (claimed.error) throw new Error(`outbox claim failed: ${claimed.error.message}`);
  const claimedRows = ((claimed.data ?? []) as DueRow[]).sort((x, y) => (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0));
  if (claimedRows.length === 0) return { ran: false, reason: "not_claimed" };

  // 자동 안내는 보내기 직전에 한 번 더 — 보낼 시각에서 6시간이 지났거나(크레딧 선 · 429 로 밀림) 예약이 취소됐으면 보내지 않는다.
  const dropped = await dropStaleAutoRows(supabase, organizationId, claimedRows.filter((row) => row.kind === "auto"), now);
  // AI 자동 응답도 보내기 직전에 한 번 더(DB 함수 하나가 대화 줄을 잠그고 본다) — 스위치 · 멈춤 · 1시간 밀림 · 그사이 직원 답 · 새 고객 글.
  const aiRows = claimedRows.filter((row) => row.kind === "ai");
  for (const id of await dropStaleAiRows(supabase, organizationId, aiRows, now, deps.aiAutoEnabled ?? autoSendEnvOn())) dropped.add(id);
  const rows = claimedRows.filter((row) => !dropped.has(row.id));
  const claimedIds = new Set(rows.map((row) => row.id));
  if (rows.length === 0) {
    if (aiRows.length > 0) await syncAiReplyResults(supabase, organizationId, now);
    return { ran: true, sent: 0, failed: 0, uncertain: 0, requeued: 0, stoppedReason: null };
  }

  const conversationIds = [...new Set(rows.map((row) => row.conversation_id))];
  const conversations = await supabase
    .from("guest_conversations")
    .select("id, provider, provider_booking_id, channel, reservation_id, booking_status")
    .eq("organization_id", organizationId)
    .in("id", conversationIds);
  if (conversations.error) {
    await requeue(supabase, organizationId, [...claimedIds]);
    throw new Error(`outbox conversation read failed: ${conversations.error.message}`);
  }
  const byConversation = new Map(
    (
      (conversations.data ?? []) as Array<{
        id: string;
        provider: string;
        provider_booking_id: string;
        channel: string | null;
        reservation_id: string | null;
        booking_status: string | null;
      }>
    ).map((row) => [row.id, row]),
  );

  // 사진 줄은 보내기 직전에 예약 취소를 한 번 더 본다 — 취소된 예약은 Beds24 가 사진을 거절하니 부르지 않는다.
  const photoConversations = [...new Set(rows.filter(isPhotoOutboxRow).map((row) => row.conversation_id))]
    .map((id) => byConversation.get(id))
    .filter((row): row is NonNullable<typeof row> => !!row);
  const cancelledForPhotos =
    photoConversations.length > 0 ? await cancelledConversationIds(supabase, organizationId, photoConversations) : new Set<string>();

  // Booking.com 사진 줄은 글이 꼭 있어야 한다 — 글 + 첫 사진 합치기 · 「(n/N)」에 쓸 묶음 정보(묶음 번호 · 순서는 잡은 줄에 있고,
  // 그 답장의 사진 수 N 만 따로 센다).
  const photoGroups = await readBookingPhotoGroups(
    supabase,
    organizationId,
    rows.filter((row) => isPhotoOutboxRow(row) && toChannelKey(byConversation.get(row.conversation_id)?.channel ?? null) === "booking"),
  );

  const state = await supabase
    .from("guest_message_channel_state")
    .select("credit_reserve, last_credit_remaining, last_credit_reset_at, last_request_cost")
    .eq("organization_id", organizationId)
    .maybeSingle();
  const stateRow = (state.data ?? null) as {
    credit_reserve: number | null;
    last_credit_remaining: number | null;
    last_credit_reset_at: string | null;
    last_request_cost: number | null;
  } | null;

  const outboxRows: OutboxRow[] = rows.map((row) => {
    const conversation = byConversation.get(row.conversation_id);
    return {
      id: row.id,
      kind: row.kind,
      // processOutboxBatch 는 queued 만 본다 — 잡은 줄을 그대로 넘긴다.
      status: "queued",
      attempts: row.attempts,
      next_try_at: row.next_try_at,
      created_at: row.created_at,
      body: row.body,
      provider_booking_id: conversation?.provider_booking_id ?? "",
      channel: toChannelKey(conversation?.channel ?? null),
      attachments: row.attachments,
      conversationId: row.conversation_id,
      blockedReason: isPhotoOutboxRow(row) && cancelledForPhotos.has(row.conversation_id) ? "booking_not_sendable" : null,
      ...photoGroups.get(row.id),
    };
  });

  const baseAdapter = deps.adapter ?? createServerBeds24GuestMessageAdapter(supabase, organizationId);
  // 지금 POST 중인 줄 — 던졌을 때 이 줄만 「모름」(나갔을 수도 있음), 아직 안 보낸 줄은 queued 로 되돌린다.
  let inFlight: string[] = [];
  const adapter: Pick<GuestMessageChannelAdapter, "send"> = {
    send: (items) => {
      inFlight = items.flatMap((item) => [item.outboxId, ...(item.companionOutboxIds ?? [])]);
      return baseAdapter.send(items);
    },
  };
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const creditActor = await resolveOutboxCreditActor(supabase, rows);
  const counts = { sent: 0, failed: 0, uncertain: 0, requeued: 0 };
  const handled = new Set<string>();
  const autoResults: Array<{ id: string; status: "sent" | "failed" }> = [];

  // 묶음(POST) 하나가 끝날 때마다 바로 저장 — 사진 여러 장 중간에 바퀴가 끊겨도(시간 한도 · 던짐) 나간 줄은 sent 로 남는다.
  // Booking.com 글 + 첫 사진(한 줄로 나감)은 **한 문장으로** 같이 적는다 — 글 줄만 번호와 함께 적히고 사진 줄이 못 적히면
  // (저장 실패 · 바퀴가 끊김) 나중 되돌아옴이 중복으로 걸러져 사진 줄이 「모름」에 남고, 다시 보내면 같은 사진이 또 나간다.
  const persist = async (updates: OutboxUpdate[]) => {
    const pending = new Map(updates.map((update) => [update.id, update]));
    for (const update of updates) {
      if (!pending.has(update.id)) continue;
      const companion = updates.find((other) => other.pairedWith === update.id && pending.has(other.id));
      const group = companion ? [update, companion] : [update];
      if (update.pairedWith && pending.has(update.pairedWith)) continue; // 짝 글 줄과 같이 적는다
      group.forEach((row) => pending.delete(row.id));
      const ids = group.map((row) => row.id);
      const sameAttempts = group.every((row) => row.attempts === update.attempts);
      const sameNextTry = group.every((row) => row.next_try_at === update.next_try_at);
      const saved = await supabase
        .from("guest_message_outbox")
        .update({
          status: update.status,
          error_code: update.error_code,
          external_id: update.external_id,
          sent_at: update.sent_at,
          ...(sameAttempts ? { attempts: update.attempts } : {}),
          ...(sameNextTry ? { next_try_at: update.next_try_at } : {}),
        })
        .eq("organization_id", organizationId)
        .in("id", ids)
        .eq("status", "sending")
        .select("id");
      if (saved.error) {
        console.error("[guest-messages/outbox] result save failed", {
          outboxIds: ids,
          error: saved.error.message,
        });
        // 결과를 못 적었다 — sending 으로 두면 다음 바퀴가 못 집는다. 나갔을 수 있는 줄만 「모름」(queued 면 두 번 나갈 수 있다),
        // 확실히 안 나간 줄은 계획한 결과(실패 · 미룸)를 줄마다 한 번 더 적는다 — 거절된 줄을 queued 로 되돌리면 곧바로 다시
        // 보낸다(2026-12-03 점검 수정). 또 못 적으면 sending 에 남고 멈춘 줄 풀기가 「모름」으로 닫는다(다시 보내지 않음).
        group.forEach((row) => handled.add(row.id));
        const split = splitSaveFailure(group);
        await markUncertain(supabase, organizationId, split.uncertain, "save_failed");
        const rewritten = await rewriteResults(supabase, organizationId, split.rewrite);
        // 실패로 다시 적힌 자동 안내 줄은 실행 줄도 맞춘다 — 아니면 큐는 failed 인데 실행 줄은 「보내는 중」에 남는다.
        for (const row of split.rewrite) {
          if (row.status === "failed" && rewritten.has(row.id) && rowById.get(row.id)?.kind === "auto") {
            autoResults.push({ id: row.id, status: "failed" });
          }
        }
        counts.uncertain += split.uncertain.length;
        counts.requeued += split.rewrite.filter((row) => row.status === "queued").length;
        continue;
      }
      const savedIds = new Set(((saved.data ?? []) as Array<{ id: string }>).map((row) => row.id));
      if (!sameAttempts || !sameNextTry) {
        // 짝의 시도 횟수 · 다음 시도 시각만 다를 때(드묾) — 상태는 이미 같이 적었고, 이 둘은 줄마다(못 적어도 상태는 맞다).
        for (const row of group.filter((r) => savedIds.has(r.id))) {
          const extra = await supabase
            .from("guest_message_outbox")
            .update({ attempts: row.attempts, next_try_at: row.next_try_at })
            .eq("organization_id", organizationId)
            .eq("id", row.id);
          if (extra.error) console.error("[guest-messages/outbox] attempts save failed", { outboxId: row.id, error: extra.error.message });
        }
      }

      for (const row of group) {
        handled.add(row.id);
        if (!savedIds.has(row.id)) {
          // 그 사이 멈춘 줄 풀기가 uncertain 으로 바꿨다(아주 느린 바퀴). 결과는 적지 않고 남긴다 — 되돌아온 host 메시지가 합친다.
          console.error("[guest-messages/outbox] result save matched no row", {
            outboxId: row.id,
            status: row.status,
          });
        } else if (row.status === "sent") counts.sent += 1;
        else if (row.status === "failed") counts.failed += 1;
        else if (row.status === "uncertain") counts.uncertain += 1;
        else counts.requeued += 1;

        const due = rowById.get(row.id);
        if ((row.status === "sent" || row.status === "failed") && due?.kind === "auto") {
          autoResults.push({ id: row.id, status: row.status });
        }
        // 실제로 나간 줄은 저장 결과와 상관없이 메시지 줄에 잇는다(나간 글이 화면에서 「보내는 중」으로 남지 않게).
        if (row.status === "sent" && row.sent_at) {
          const conversation = due ? byConversation.get(due.conversation_id) : undefined;
          if (due && conversation) {
            await linkSentMessage(supabase, {
              organizationId,
              kind: due.kind,
              conversationId: due.conversation_id,
              provider: conversation.provider,
              outboxId: row.id,
              externalId: row.external_id,
              body: due.body,
              attachments: due.attachments,
              sentAt: row.sent_at,
            });
          }
        }
      }
    }
    inFlight = [];
  };

  let result;
  try {
    result = await withBeds24CreditScope({ actor: creditActor, organizationId }, () => processOutboxBatch({
      rows: outboxRows,
      adapter,
      creditReserve: stateRow?.credit_reserve ?? 20,
      credit: {
        remaining: stateRow?.last_credit_remaining ?? null,
        resetsAt: stateRow?.last_credit_reset_at ? Date.parse(stateRow.last_credit_reset_at) : null,
        requestCost: stateRow?.last_request_cost ?? null,
      },
      now,
      deadlineMs,
      loadAttachment: async (outboxRow) => {
        const row = rowById.get(outboxRow.id);
        return row ? loadOutboxPhoto(supabase, organizationId, row, outboxRow.channel) : { ok: false, permanent: true };
      },
      onGroupDone: persist,
    }));
  } catch (error) {
    // 어댑터는 던지지 않게 만들었지만, 던지면 보내던 묶음(결과 없음)만 「모름」 — 나갔을 수도 있으니 다시 보내지 않는다.
    // 아직 보내지 않은 잡은 줄은 queued 로 되돌린다(만든 순서는 잡기 조건이 지킨다).
    const sending = new Set(inFlight.filter((id) => !handled.has(id)));
    await markUncertain(supabase, organizationId, [...sending], "runner_error");
    await requeue(supabase, organizationId, [...claimedIds].filter((id) => !handled.has(id) && !sending.has(id)));
    if (autoResults.length > 0) await syncAutoRuns(supabase, organizationId, autoResults);
    if (aiRows.length > 0) await syncAiReplyResults(supabase, organizationId, now).catch(() => undefined);
    throw error;
  }

  // 자동 안내 실행 줄의 결과(5단계) — 보냄 · 못 보냄만 옮긴다(모름은 queued 그대로, 화면이 큐 상태를 같이 본다).
  if (autoResults.length > 0) await syncAutoRuns(supabase, organizationId, autoResults);
  // AI 자동 응답 줄(ai_auto_replies)을 큐 결과에 맞춘다 — 이번에 AI 줄을 잡았을 때만.
  if (aiRows.length > 0) await syncAiReplyResults(supabase, organizationId, now);

  const leftover = [...claimedIds].filter((id) => !handled.has(id));
  if (leftover.length > 0) {
    await requeue(supabase, organizationId, leftover);
    counts.requeued += leftover.length;
  }

  return { ran: true, ...counts, stoppedReason: result.stoppedReason };
}

/**
 * 잡은 자동 안내 줄 중 보내면 안 되는 것 → 발송 큐 `cancelled`(이유 `auto_past_due` · `auto_cancelled`) · 대기 메시지 줄 지움 ·
 * 실행 줄 skipped past_due / cancelled. 밀린 자동 안내(크레딧 선 · 앞 묶음 멈춤)는 queued 로 돌아가 다음 발송 작업
 * (보내기 뒤 · `/api/guest-messages/outbox` · `/api/guest-messages/auto`)이 다시 집는데, 그때마다 이 검사를 지난다.
 * 실행 줄을 읽지 못하면 막지 않는다(실패로 보내기를 멈추지 않게 — 6시간 검사는 큐에 넣을 때도 했다).
 */
async function dropStaleAutoRows(supabase: Client, organizationId: string, rows: readonly DueRow[], now: Date): Promise<Set<string>> {
  const dropped = new Set<string>();
  if (rows.length === 0) return dropped;
  const client = supabase as unknown as SupabaseClient;
  const runs = await client
    .from("auto_message_runs")
    .select("id, outbox_id, scheduled_at, reservation_id")
    .eq("organization_id", organizationId)
    .in(
      "outbox_id",
      rows.map((row) => row.id),
    );
  if (runs.error) {
    console.error("[guest-messages/outbox] auto run read failed", runs.error.code ?? runs.error.message);
    return dropped;
  }
  const runRows = (runs.data ?? []) as Array<{ id: string; outbox_id: string; scheduled_at: string; reservation_id: string | null }>;
  const reservationIds = [...new Set(runRows.map((run) => run.reservation_id).filter((id): id is string => !!id))];
  const cancelledReservations = new Set<string>();
  const unverifiedReservations = new Set<string>();
  if (reservationIds.length > 0) {
    const reservations = await client
      .from("reservations")
      .select(`id, status, raw_status:raw_payload->>status, unverified_at:raw_payload->>${UNVERIFIED_MARKER_KEY}`)
      .eq("organization_id", organizationId)
      .in("id", reservationIds);
    if (!reservations.error) {
      for (const row of (reservations.data ?? []) as Array<{ id: string; status: string | null; raw_status: string | null; unverified_at: string | null }>) {
        if (autoBookingStatus(row.status, row.raw_status) === "cancelled") cancelledReservations.add(row.id);
        else if (isUnverifiedMarker(row.unverified_at)) unverifiedReservations.add(row.id);
      }
    }
  }
  const late = now.getTime() - AUTO_LATE_GRACE_MS;
  for (const reason of ["past_due", "cancelled"] as const) {
    const hit = runRows.filter((run) =>
      reason === "cancelled"
        ? !!run.reservation_id && cancelledReservations.has(run.reservation_id)
        : Date.parse(run.scheduled_at) < late && !(run.reservation_id && cancelledReservations.has(run.reservation_id)),
    );
    if (hit.length === 0) continue;
    const outboxIds = hit.map((run) => run.outbox_id);
    const cancelled = await supabase
      .from("guest_message_outbox")
      .update({ status: "cancelled", error_code: reason === "past_due" ? "auto_past_due" : "auto_cancelled" })
      .eq("organization_id", organizationId)
      .in("id", outboxIds)
      .eq("status", "sending")
      .select("id");
    if (cancelled.error) {
      console.error("[guest-messages/outbox] auto drop failed", cancelled.error.message);
      continue;
    }
    const ids = ((cancelled.data ?? []) as Array<{ id: string }>).map((row) => row.id);
    if (ids.length === 0) continue;
    for (const id of ids) dropped.add(id);
    await supabase.from("guest_messages").delete().eq("organization_id", organizationId).in("outbox_id", ids).is("external_id", null);
    await client
      .from("auto_message_runs")
      .update({ status: reason === "past_due" ? "skipped" : "cancelled", skip_reason: reason, updated_at: now.toISOString() })
      .eq("organization_id", organizationId)
      .in("outbox_id", ids)
      .eq("status", "queued");
  }
  // Beds24 확인 못 한 예약(`unverified-marker.ts`) — 지우지 않고 붙잡는다: queued 로 되돌리되 다음 시도를 미룬다.
  // 표시가 지워지면 그때 보내고, 그사이 6시간이 지나면 위 past_due 로 닫힌다.
  const hold = runRows
    .filter((run) => !!run.reservation_id && unverifiedReservations.has(run.reservation_id) && !dropped.has(run.outbox_id))
    .map((run) => run.outbox_id);
  if (hold.length > 0) {
    const held = await supabase
      .from("guest_message_outbox")
      .update({ status: "queued", next_try_at: new Date(now.getTime() + AUTO_UNVERIFIED_HOLD_MS).toISOString() })
      .eq("organization_id", organizationId)
      .in("id", hold)
      .eq("status", "sending")
      .select("id");
    if (held.error) {
      // 보내지 않은 줄이 sending 으로 남으면 10분 뒤 멈춘 줄 풀기가 「보냈는지 모름(uncertain · stuck)」으로 잘못 적는다 —
      // 미루기 없이라도 queued 로 한 번 더 되돌린다(다음 바퀴가 다시 집어 이 검사로 다시 붙잡는다).
      console.error("[guest-messages/outbox] auto hold failed — retrying plain requeue", held.error.message);
      const back = await supabase
        .from("guest_message_outbox")
        .update({ status: "queued" })
        .eq("organization_id", organizationId)
        .in("id", hold)
        .eq("status", "sending");
      if (back.error) {
        console.error("[guest-messages/outbox] auto hold requeue failed — rows stay sending, stuck release will mark them uncertain though NOT sent", {
          count: hold.length,
          message: back.error.message,
        });
      }
    }
    // 되돌리기가 실패해도 이번에는 보내지 않는다.
    for (const id of hold) dropped.add(id);
    console.warn("[guest-messages/outbox] hold:unverified_reservation", { count: hold.length });
  }
  return dropped;
}

/** 큐에 들어간 뒤 이 시간이 지난 AI 답은 보내지 않는다(51d §5-2 — 늦은 답은 직원이 본다). */
export const AI_REPLY_MAX_QUEUE_AGE_SEC = 3_600;

/**
 * 잡은 AI 자동 응답 줄 가운데 보내면 안 되는 것 — DB 함수 `ai_auto_reply_drop_stale` 가 큐 줄 `cancelled`(`ai_<이유>`) ·
 * 대기 메시지 줄 지움 · 답 줄 `skipped` · 안내 문구 시각 되돌리기를 한 번에 한다. 확인을 못 하면 **보내지 않는다** —
 * 잡은 AI 줄을 모두 queued 로 되돌리고 이번 바퀴에서 뺀다(자동 안내와 달리 닫힌 쪽: 스위치 · 멈춤을 못 봤는데 보내면 안 된다).
 */
async function dropStaleAiRows(supabase: Client, organizationId: string, rows: readonly DueRow[], now: Date, aiAutoEnabled: boolean): Promise<Set<string>> {
  const dropped = new Set<string>();
  if (rows.length === 0) return dropped;
  const ids = rows.map((row) => row.id);
  const checked = await supabase.rpc("ai_auto_reply_drop_stale", {
    p_organization_id: organizationId,
    p_outbox_ids: ids,
    p_now: now.toISOString(),
    p_auto_enabled: aiAutoEnabled,
    p_max_age_seconds: AI_REPLY_MAX_QUEUE_AGE_SEC,
  });
  if (checked.error || !Array.isArray(checked.data)) {
    console.error("[guest-messages/outbox] ai recheck failed — not sending", checked.error?.code ?? "unknown");
    await requeue(supabase, organizationId, ids);
    return new Set(ids);
  }
  for (const id of checked.data as unknown[]) if (typeof id === "string") dropped.add(id);
  if (dropped.size > 0) console.warn("[guest-messages/outbox] drop:ai", { count: dropped.size });
  return dropped;
}

const AI_SYNC_LIMIT = 200;

/**
 * AI 자동 응답 줄(`ai_auto_replies`)을 발송 큐 결과에 맞춘다 — queued · uncertain 줄만 본다(51d §5).
 * 보냄 → `sent` + 표본(verdict 없음 — 비교할 직원 답이 없어 「다시 물음」만 센다) · 못 보냄 → `failed` + 붙였던 안내 문구 시각 되돌리기 ·
 * 모름 → `uncertain`(다시 보내지 않는다. 되돌아온 글로 큐 줄이 sent 가 되면 다음에 sent 로) · 취소 → `skipped`.
 * 실패는 로그만(발송 결과는 큐 줄에 있다 — 다음 바퀴가 다시 맞춘다). 돌려주는 값 = 바꾼 줄 수.
 */
export async function syncAiReplyResults(supabase: Client, organizationId: string, now: Date): Promise<number> {
  const pending = await supabase
    .from("ai_auto_replies")
    .select("id, status, outbox_id, conversation_id, disclosed_at")
    .eq("organization_id", organizationId)
    .in("status", ["queued", "uncertain"])
    .not("outbox_id", "is", null)
    // queued 먼저 — 결과를 모르는 줄(uncertain)이 쌓여도 새 줄이 밀리지 않게.
    .order("status", { ascending: true })
    .order("updated_at", { ascending: true })
    .limit(AI_SYNC_LIMIT);
  if (pending.error) {
    console.error("[guest-messages/outbox] ai reply read failed", pending.error.code ?? "unknown");
    return 0;
  }
  const replies = (pending.data ?? []).filter((row): row is typeof row & { outbox_id: string } => !!row.outbox_id);
  if (replies.length === 0) return 0;
  const outbox = await supabase
    .from("guest_message_outbox")
    .select("id, status")
    .eq("organization_id", organizationId)
    .in("id", replies.map((row) => row.outbox_id));
  if (outbox.error) {
    console.error("[guest-messages/outbox] ai outbox read failed", outbox.error.code ?? "unknown");
    return 0;
  }
  const statusOf = new Map((outbox.data ?? []).map((row) => [row.id, row.status as string]));
  const NEXT: Record<string, "sent" | "failed" | "uncertain" | "skipped"> = { sent: "sent", failed: "failed", uncertain: "uncertain", cancelled: "skipped" };
  let changed = 0;
  const logs: Array<{ id: string; status: "sent" | "failed" }> = [];
  for (const reply of replies) {
    const next = NEXT[statusOf.get(reply.outbox_id) ?? ""];
    if (!next || next === reply.status) continue;
    // 이긴 쪽만 뒤처리 — 두 바퀴가 같이 돌아도 표본 · 기록이 두 번 남지 않는다.
    const saved = await supabase
      .from("ai_auto_replies")
      .update({ status: next })
      .eq("organization_id", organizationId)
      .eq("id", reply.id)
      .eq("status", reply.status)
      .select("id");
    if (saved.error) {
      console.error("[guest-messages/outbox] ai reply sync failed", saved.error.code ?? "unknown");
      continue;
    }
    if ((saved.data ?? []).length === 0) continue;
    changed += 1;
    if (next === "sent") {
      const sample = await supabase.rpc("ai_auto_reply_record_sample", { p_organization_id: organizationId, p_reply_id: reply.id, p_verdict: null as unknown as string, p_now: now.toISOString() });
      if (sample.error) console.error("[guest-messages/outbox] ai sample failed", sample.error.code ?? "unknown");
      logs.push({ id: reply.id, status: "sent" });
    } else if (next === "failed") {
      // 안내 문구가 실제로는 나가지 않았다 — 다음 답에 다시 붙도록 시각을 되돌린다(그 답이 적은 시각일 때만).
      if (reply.disclosed_at) {
        const undone = await supabase
          .from("guest_conversations")
          .update({ ai_disclosed_at: null })
          .eq("organization_id", organizationId)
          .eq("id", reply.conversation_id)
          .eq("ai_disclosed_at", reply.disclosed_at);
        if (undone.error) console.error("[guest-messages/outbox] ai disclosure undo failed", undone.error.code ?? "unknown");
      }
      logs.push({ id: reply.id, status: "failed" });
    }
  }
  // 활동 로그(docs/product/57) — AI 가 보낸 답 한 통 = 한 줄(시스템). 「모름」은 결과가 정해질 때까지 남기지 않는다. 글 · 주제는 넣지 않는다.
  if (logs.length > 0) {
    await logSystemActivities(
      logs.map((row) => ({
        organizationId,
        source: "cron" as const,
        feature: "guest_messages" as const,
        action: "guest_ai.auto_sent",
        targetType: "ai_auto_reply",
        targetId: row.id,
        result: row.status === "sent" ? ("succeeded" as const) : ("failed" as const),
        errorCode: row.status === "sent" ? null : "send_failed",
      })),
    );
  }
  return changed;
}

/** 확인 못 한 예약의 자동 안내를 붙잡아 둘 때 다음 시도까지(Beds24 값으로 다시 쓰이길 기다림). */
export const AUTO_UNVERIFIED_HOLD_MS = 30 * 60_000;

/** 발송 라우트(`/api/guest-messages/outbox` · `/auto`)의 maxDuration 과 같게 둔다. */
export const OUTBOX_ROUTE_MAX_MS = 60_000;
/** 마감 뒤 남기는 여유 — 마지막 묶음의 결과 저장 · 메시지 줄 잇기 · 대화 상태 · 남은 줄 되돌리기. */
export const OUTBOX_SAVE_MARGIN_MS = 12_000;

/**
 * 새 묶음 · 새 조직을 시작하지 않는 시각. 마감 직전에 시작한 묶음도 60초 안에 끝나야 한다:
 * 60 − POST 시간 제한 20(`BEDS24_SEND_TIMEOUT_MS`) − 사진 내려받기 8(`OUTBOX_PHOTO_DOWNLOAD_TIMEOUT_MS`) − 저장 여유 12 = 시작 뒤 20초.
 * 라우트는 함수 시작 시각을 넘긴다(조직마다 다시 세지 않게).
 */
export function outboxDeadlineFrom(startMs: number): number {
  return startMs + OUTBOX_ROUTE_MAX_MS - BEDS24_SEND_TIMEOUT_MS - OUTBOX_PHOTO_DOWNLOAD_TIMEOUT_MS - OUTBOX_SAVE_MARGIN_MS;
}

/** sending 으로 잡힌 채 이 시간이 지나면 멈춘 것으로 본다(보내기 한 번은 길어야 수십 초). */
export const OUTBOX_STUCK_MINUTES = 10;

async function releaseStuckSending(supabase: Client, organizationId: string, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - OUTBOX_STUCK_MINUTES * 60_000).toISOString();
  const released = await supabase
    .from("guest_message_outbox")
    .update({ status: "uncertain", error_code: "stuck" })
    .eq("organization_id", organizationId)
    .eq("status", "sending")
    .lt("claimed_at", cutoff)
    .select("id");
  if (released.error) console.error("[guest-messages/outbox] stuck release failed", released.error.message);
  else if ((released.data ?? []).length > 0) console.warn("[guest-messages/outbox] released stuck sending rows", released.data!.length);
}

/** 결과 저장 실패 때 줄 나누기 — 나갔을 수 있는 줄(sent · uncertain)은 「모름」, 확실히 안 나간 줄(failed · queued)은 그 결과를 다시 적기. */
export function splitSaveFailure<T extends Pick<OutboxUpdate, "id" | "status">>(group: readonly T[]): { uncertain: string[]; rewrite: T[] } {
  const uncertain: string[] = [];
  const rewrite: T[] = [];
  for (const row of group) {
    if (row.status === "sent" || row.status === "uncertain") uncertain.push(row.id);
    else rewrite.push(row);
  }
  return { uncertain, rewrite };
}

/** 줄마다 결과를 다시 적는다 — 실제로 적힌 줄 id 를 돌려준다(그 사이 다른 상태가 된 줄 · 저장 실패는 빠짐). */
async function rewriteResults(supabase: Client, organizationId: string, rows: readonly OutboxUpdate[]): Promise<Set<string>> {
  const written = new Set<string>();
  for (const row of rows) {
    const saved = await supabase
      .from("guest_message_outbox")
      .update({ status: row.status, error_code: row.error_code, attempts: row.attempts, next_try_at: row.next_try_at })
      .eq("organization_id", organizationId)
      .eq("id", row.id)
      .eq("status", "sending")
      .select("id");
    if (saved.error) console.error("[guest-messages/outbox] result rewrite failed", { outboxId: row.id, error: saved.error.message });
    else if ((saved.data ?? []).length > 0) written.add(row.id);
  }
  return written;
}

/**
 * 정기 실행의 조직 순서 — id 순으로 놓고 실행 시각(5분 칸)마다 시작점을 한 칸씩 민다. 늘 같은 순서면 시간 한도에 걸릴 때
 * 뒤쪽 회사가 매번 밀린다(2026-12-03 점검 수정). DB 칸 없이 시각만으로 돌린다.
 * 전제: 크론 간격 = `slotMs`(pg_cron 5분). 간격이 칸의 배수면 늘 같은 칸에 떨어져 돌지 않으니 간격을 바꾸면 `slotMs` 도 같이 바꾼다.
 */
export function rotateOrganizations(ids: readonly string[], nowMs: number, slotMs = 5 * 60_000): string[] {
  const sorted = [...new Set(ids)].sort();
  if (sorted.length < 2) return sorted;
  const start = Math.floor(nowMs / slotMs) % sorted.length;
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/** 자동 안내 라우트가 새 조직의 계획을 시작하지 않는 시각 — 60초 안에 마지막 계획 · 응답까지 끝나게. */
export const AUTO_PLAN_MARGIN_MS = 15_000;
export function autoPlanDeadlineFrom(startMs: number): number {
  return startMs + OUTBOX_ROUTE_MAX_MS - AUTO_PLAN_MARGIN_MS;
}

async function markUncertain(supabase: Client, organizationId: string, ids: string[], code: string): Promise<void> {
  if (ids.length === 0) return;
  const marked = await supabase
    .from("guest_message_outbox")
    .update({ status: "uncertain", error_code: code })
    .eq("organization_id", organizationId)
    .in("id", ids)
    .eq("status", "sending");
  if (marked.error) console.error("[guest-messages/outbox] mark uncertain failed", marked.error.message);
}

async function requeue(supabase: Client, organizationId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const back = await supabase
    .from("guest_message_outbox")
    .update({ status: "queued" })
    .eq("organization_id", organizationId)
    .in("id", ids)
    .eq("status", "sending");
  if (back.error) console.error("[guest-messages/outbox] requeue failed", back.error.message);
}

/**
 * 보낸 줄 → 메시지 줄(발송 계약). 보내기 때 만든 대기 줄(같은 `outbox_id`)에 번호 · 보낸 시각을 잇는다. 그 줄이 없으면
 * (지워졌거나 옛 줄) 새로 넣는다. 번호가 이미 다른 줄에 있으면(되돌아옴이 먼저 넣음 — 23505) 번호는 두고 넘어간다.
 * 그다음 대화 상태를 DB 함수로(답장 시각 → awaiting 이면 done).
 */
async function linkSentMessage(
  supabase: Client,
  args: {
    organizationId: string;
    kind: "reply" | "auto" | "ai";
    conversationId: string;
    provider: string;
    outboxId: string;
    externalId: string | null;
    body: string;
    attachments?: unknown;
    sentAt: string;
  },
): Promise<void> {
  const patch: { sent_at: string; external_id?: string } = {
    sent_at: args.sentAt,
  };
  if (args.externalId) patch.external_id = args.externalId;
  let linked = await supabase
    .from("guest_messages")
    .update(patch)
    .eq("organization_id", args.organizationId)
    .eq("outbox_id", args.outboxId)
    .select("id");
  if (linked.error?.code === "23505") {
    linked = await supabase
      .from("guest_messages")
      .update({ sent_at: args.sentAt })
      .eq("organization_id", args.organizationId)
      .eq("outbox_id", args.outboxId)
      .select("id");
  }
  if (linked.error) {
    console.error("[guest-messages/outbox] message link failed", {
      outboxId: args.outboxId,
      error: linked.error.message,
    });
  } else if ((linked.data ?? []).length === 0) {
    const inserted = await supabase.from("guest_messages").insert({
      organization_id: args.organizationId,
      conversation_id: args.conversationId,
      provider: args.provider,
      external_id: args.externalId,
      direction: "host",
      body: args.body,
      sent_at: args.sentAt,
      outbox_id: args.outboxId,
      attachments: pendingPhotoAttachments(args.attachments),
    });
    if (inserted.error && inserted.error.code !== "23505") {
      console.error("[guest-messages/outbox] message insert failed", {
        outboxId: args.outboxId,
        error: inserted.error.message,
      });
    }
  }

  const applied = await supabase.rpc("guest_conversation_apply_messages", {
    p_conversation_id: args.conversationId,
    p_organization_id: args.organizationId,
    p_guest_at: null,
    p_unread_guest_at: null,
    // 자동 안내는 직원 답장이 아니다 — 손님이 기다리는 대화를 「처리 끝」으로 닫지 않는다(마지막 말 시각만).
    p_reply_at: args.kind === "auto" ? null : args.sentAt,
    p_message_at: args.sentAt,
    p_now: new Date().toISOString(),
  });
  if (applied.error) console.error("[guest-messages/outbox] conversation state apply failed", applied.error.message);
  // 답장이 나갔으면(자동 안내 제외) 열린 「답 없음」 사건을 닫는다(24a guest_message.stalled · E4).
  else if (args.kind !== "auto") await closeGuestStalledIncidents(supabase, args.organizationId, args.conversationId);
}

/**
 * 자동 안내 실행 줄(`auto_message_runs`)을 큐 결과에 맞춘다. 실패는 로그만(발송 결과는 큐 줄에 이미 있다).
 * 보냄은 queued · failed 줄 모두 — 못 보낸 줄을 직원이 「다시 보내기」(`retryGuestOutbox`, 큐 줄만 queued 로 되돌림)로
 * 보내면 실행 줄은 failed 로 남아 있어서, 그대로 두면 자동 안내 목록에 「못 보냄」이 계속 보였다. 못 보냄은 queued 줄만.
 */
async function syncAutoRuns(
  supabase: Client,
  organizationId: string,
  results: ReadonlyArray<{ id: string; status: "sent" | "failed" }>,
): Promise<void> {
  for (const status of ["sent", "failed"] as const) {
    const ids = results.filter((row) => row.status === status).map((row) => row.id);
    if (ids.length === 0) continue;
    const saved = await (supabase as unknown as SupabaseClient)
      .from("auto_message_runs")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .in("outbox_id", ids)
      .in("status", status === "sent" ? ["queued", "failed"] : ["queued"]);
    if (saved.error) console.error("[guest-messages/outbox] auto run sync failed", saved.error.code ?? saved.error.message);
  }
  // 활동 로그(docs/product/57) — 자동 안내 한 통 = 한 줄(시스템 · 자동 안내). 「모름」은 결과가 정해질 때까지 남기지 않는다.
  await logSystemActivities(
    results.map((row) => ({
      organizationId,
      source: "auto_guide" as const,
      feature: "guest_messages" as const,
      action: "guest_message.auto_guide",
      targetType: "guest_message_outbox",
      targetId: row.id,
      result: row.status === "sent" ? ("succeeded" as const) : ("failed" as const),
      errorCode: row.status === "sent" ? null : "send_failed",
    })),
  );
}

/** 사진 줄의 대기 메시지 줄이 없어 새로 넣을 때 — 답장 넣기(`guest_message_enqueue_reply`)와 같은 `outgoing_photo` 모양. */
function pendingPhotoAttachments(attachments: unknown): Json {
  const photo = outboxPhotoOf(attachments);
  if (!photo) return [];
  const bytes = Array.isArray(attachments) ? Number((attachments[0] as { bytes?: unknown })?.bytes) || 0 : 0;
  return [{ kind: "outgoing_photo", path: photo.path, mime: photo.mime, bytes, name: photo.name }];
}

/**
 * Booking.com 사진 줄의 묶음 정보 — `reply_group_id` · `group_index`(잡은 줄 그대로) · 그 답장의 사진 수(조직 안에서 센다). 세기를
 * 못 하면 사진 수만 빈 값(로그만): 사진은 그래도 「(n/N)」 글을 달고 나간다(N 만 틀릴 수 있다) — 글 없는 사진이 나가는 일은 없다.
 */
async function readBookingPhotoGroups(
  supabase: Client,
  organizationId: string,
  photoRows: readonly DueRow[],
): Promise<Map<string, Pick<OutboxRow, "replyGroupId" | "groupIndex" | "groupPhotoCount">>> {
  const out = new Map<string, Pick<OutboxRow, "replyGroupId" | "groupIndex" | "groupPhotoCount">>();
  if (photoRows.length === 0) return out;
  const groupIds = [...new Set(photoRows.map((row) => row.reply_group_id).filter((id): id is string => !!id))];
  const counts = new Map<string, number>();
  if (groupIds.length > 0) {
    const members = await supabase
      .from("guest_message_outbox")
      .select("reply_group_id, group_index")
      .eq("organization_id", organizationId)
      .in("reply_group_id", groupIds);
    if (members.error) {
      console.error("[guest-messages/outbox] photo group read failed", { error: members.error.message });
    } else {
      for (const member of (members.data ?? []) as Array<{ reply_group_id: string | null; group_index: number | null }>) {
        if (member.reply_group_id && (member.group_index ?? 0) >= 1) counts.set(member.reply_group_id, (counts.get(member.reply_group_id) ?? 0) + 1);
      }
    }
  }
  for (const row of photoRows) {
    out.set(row.id, {
      replyGroupId: row.reply_group_id ?? null,
      groupIndex: row.group_index ?? null,
      groupPhotoCount: row.reply_group_id ? counts.get(row.reply_group_id) ?? null : null,
    });
  }
  return out;
}
