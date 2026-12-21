import "server-only";

/**
 * 알림 채널로 퍼뜨리기(0-I ①) — 사건 하나를, 그 사건을 건 채널마다 대기열 한 줄로.
 *
 * - `enqueueNotification` 이 사건을 알자마자(받는 사람 계산 · 앱 안 알림 저장 전에) 부른다 — 받는 직원이 0명이어도, 회사가 앱 안 알림을
 *   껐어도, 저장할 종류가 없어도 채널은 받는다.
 * - 회사가 그 사건의 기능을 꺼 두었으면 넣지 않는다(설정 화면에서 안 보이는 구독이 계속 보내지 않게).
 * - 여기서는 대기열에 넣기만 한다(보내기는 dispatch 크론 `runSlackQueue`). (회사, 채널, 사건, 키) 고유라 여러 번 불러도 채널마다 한 줄.
 * - 던지지 않는다 — 채널 쪽 문제로 직원 알림이 막히면 안 된다.
 * - 회사 id 는 부르는 쪽이 정한 값만 쓰고, 모든 읽기 · 쓰기에 회사 조건을 직접 건다(서비스 롤).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import {
  channelDedupeKey,
  EMPTY_EVENT_FACTS,
  QUEUE_SKIP_SOURCE_CLOSED,
  hasChannelConditions,
  isChannelEligibleEvent,
  isUuid,
  matchesBuildingScope,
  matchesChannelConditions,
  parseChannelConditions,
  type ChannelEventFacts,
} from "@/lib/notification-channels/model";
import { tryReadOrganizationFeatures } from "@/lib/features";
import { eventSource, reservationChannelOf, reservationNights } from "@/lib/notifications/settings-model";
import { legacyReservationAmount } from "@/lib/ops-sales-summary";

type Service = SupabaseClient<Database>;

export type ChannelFanOutInput = {
  organizationId: string;
  eventKey: string;
  sourceType: string;
  sourceId: string;
  dedupeKey: string;
  dedupeKeyExact?: boolean;
  recipientUserIds?: readonly string[];
  buildingId?: string | null;
  href: string;
  payload: { [key: string]: Json | undefined };
};

export type ChannelFanOutResult = { queued: number; matched: number; failed: boolean };

const NONE: ChannelFanOutResult = { queued: 0, matched: 0, failed: false };

/** 조건을 볼 예약 사실. 못 읽으면 모르는 값(조건이 걸린 구독은 보내지 않는다). */
async function loadReservationFacts(service: Service, organizationId: string, reservationId: string): Promise<ChannelEventFacts> {
  const res = await service
    .from("reservations")
    .select("source, check_in_date, check_out_date, raw_payload, last_known_amount")
    .eq("organization_id", organizationId)
    .eq("id", reservationId)
    .maybeSingle();
  if (res.error || !res.data) return EMPTY_EVENT_FACTS;
  const raw = res.data.raw_payload && typeof res.data.raw_payload === "object" && !Array.isArray(res.data.raw_payload) ? res.data.raw_payload : {};
  const fromRaw = legacyReservationAmount(raw as Parameters<typeof legacyReservationAmount>[0]);
  const stored = typeof res.data.last_known_amount === "number" ? res.data.last_known_amount : null;
  return {
    channel: reservationChannelOf(res.data.source),
    nights: reservationNights(res.data.check_in_date, res.data.check_out_date),
    amount: fromRaw > 0 ? fromRaw : stored,
  };
}

/** 조건을 볼 예약 id — 예약 사건이면 출처 종류와 상관없이 출처 id, 없으면 payload 의 예약 id. */
function reservationIdOf(input: ChannelFanOutInput): string | null {
  if (input.sourceType !== "reservation" && !input.eventKey.startsWith("reservation.")) return null;
  if (isUuid(input.sourceId)) return input.sourceId;
  const fromPayload = input.payload.reservationId;
  return isUuid(fromPayload) ? fromPayload : null;
}

/**
 * 연결이 아예 없는 채널 거르기(싼 읽기 두 개) — 회사가 받는 곳을 끊었는데 대기열만 쌓이지 않게.
 * Slack: 봇 토큰 비밀이나 그 자리의 회사 웹훅 비밀이 하나도 없으면 보낼 길이 없다. 정확한 판정(자리 상태 · 채널)은 보낼 때 다시 한다.
 * 읽기 오류는 「연결됨」으로 본다(일시 오류로 알림을 잃지 않는다).
 */
async function connectedChannelIds(service: Service, organizationId: string, channelIds: readonly string[]): Promise<Set<string>> {
  const all = new Set(channelIds);
  try {
    const [channels, secrets] = await Promise.all([
      service.from("notification_channels").select("id, provider, provider_ref").eq("organization_id", organizationId).in("id", [...all]),
      service.from("organization_secret_refs").select("purpose").eq("organization_id", organizationId).like("purpose", "slack.%"),
    ]);
    if (channels.error || secrets.error) return all;
    const purposes = new Set((secrets.data ?? []).map((row) => row.purpose));
    return new Set(
      (channels.data ?? [])
        .filter((c) => c.provider !== "slack" || purposes.has("slack.bot_token") || purposes.has(`slack.webhook.${c.provider_ref}`))
        .map((c) => c.id),
    );
  } catch {
    return all;
  }
}

/**
 * 회사가 그 사건의 기능을 지금 쓰는가 — 설정 화면이 사건을 보여 주는 규칙(`eventAvailable`)과 같은 출처 표.
 * 기능을 끈 뒤에는 화면에서 그 구독이 안 보이므로, 숨은 구독이 계속 보내지 않게 여기서도 막는다.
 * 읽기 오류는 「쓴다」로 본다(일시 오류로 알림을 잃지 않는다). 손님 AI 는 화면 규칙과 같이 늘 「쓴다」.
 */
async function eventFeatureOn(service: Service, organizationId: string, eventKey: string): Promise<boolean> {
  const source = eventSource(eventKey);
  if (source === null || source === "guest_ai") return true;
  if (source === "pending") return false;
  if (source === "self_checkin") {
    try {
      const res = await service
        .schema("checkin")
        .from("property_settings")
        .select("property_key", { count: "exact", head: true })
        .eq("organization_id", organizationId);
      return res.error ? true : (res.count ?? 0) > 0;
    } catch {
      return true;
    }
  }
  const features = await tryReadOrganizationFeatures(service, organizationId);
  return features.ok ? features.features.includes(source) : true;
}

export async function fanOutToChannels(service: Service, input: ChannelFanOutInput): Promise<ChannelFanOutResult> {
  if (!isChannelEligibleEvent(input.eventKey)) return NONE;
  try {
    const readSubs = () =>
      service
        .from("notification_channel_subscriptions")
        .select("channel_id, building_ids, conditions")
        .eq("organization_id", input.organizationId)
        .eq("event_key", input.eventKey);
    // 일시 오류로 사건을 통째로 잃지 않게 한 번 더 읽는다.
    let subs = await readSubs();
    if (subs.error) subs = await readSubs();
    if (subs.error) {
      console.error("[notification-channels] subscriptions read failed", {
        key: input.eventKey,
        organizationId: input.organizationId,
        code: subs.error.code ?? "unknown",
      });
      return { ...NONE, failed: true };
    }
    const scoped = (subs.data ?? [])
      .filter((sub) => matchesBuildingScope(sub.building_ids ?? [], input.buildingId))
      .map((sub) => ({ channelId: sub.channel_id, conditions: parseChannelConditions(sub.conditions) }));
    if (scoped.length === 0) return NONE;
    if (!(await eventFeatureOn(service, input.organizationId, input.eventKey))) return NONE;

    const connected = await connectedChannelIds(service, input.organizationId, scoped.map((sub) => sub.channelId));
    const inScope = scoped.filter((sub) => connected.has(sub.channelId));
    if (inScope.length < scoped.length) {
      console.warn("[notification-channels] skipped_not_connected", {
        key: input.eventKey,
        organizationId: input.organizationId,
        channels: scoped.length - inScope.length,
      });
    }
    if (inScope.length === 0) return NONE;

    const conditioned = inScope.filter((sub) => sub.conditions === null || hasChannelConditions(sub.conditions)).length;
    const reservationId = conditioned > 0 ? reservationIdOf(input) : null;
    const facts = reservationId ? await loadReservationFacts(service, input.organizationId, reservationId) : EMPTY_EVENT_FACTS;
    // 조건이 걸렸는데 볼 수 없으면(예약을 못 읽음 · 저장된 조건이 깨짐) 그 구독은 보내지 않는다 — 조용히 떨어뜨리지 않고 남긴다.
    if (conditioned > 0 && facts === EMPTY_EVENT_FACTS) {
      console.warn("[notification-channels] conditions_not_evaluable", {
        key: input.eventKey,
        organizationId: input.organizationId,
        channels: conditioned,
        reason: reservationId ? "reservation_read_failed" : "no_reservation",
      });
    }
    const matched = inScope.filter((sub) => sub.conditions !== null && matchesChannelConditions(sub.conditions, facts));
    if (matched.length === 0) return NONE;

    const dedupeKey = channelDedupeKey({ ...input, dayKey: input.payload.dayKey });
    const payload = { ...input.payload, eventKey: input.eventKey } as Json;
    const rows: Database["public"]["Tables"]["notification_slack_queue"]["Insert"][] = matched.map((sub) => ({
      organization_id: input.organizationId,
      channel_id: sub.channelId,
      event_key: input.eventKey,
      dedupe_key: dedupeKey,
      source_type: input.sourceType,
      source_id: isUuid(input.sourceId) ? input.sourceId : null,
      payload,
      href: input.href,
    }));
    const write = () =>
      service
        .from("notification_slack_queue")
        .upsert(rows, { onConflict: "organization_id,channel_id,event_key,dedupe_key", ignoreDuplicates: true })
        .select("id");
    // 쓰기 실패는 한 번 더 해 본다(같은 키라 두 번 들어가지 않는다). 그래도 안 되면 남기고 failed 로 돌려준다 —
    // 같은 사건이 다시 불리면(크론 재시도 · 넘김 다시 채우기) 그때 들어간다.
    let written = await write();
    if (written.error) written = await write();
    if (written.error) {
      console.error("[notification-channels] queue write failed", {
        key: input.eventKey,
        organizationId: input.organizationId,
        dedupeKey,
        channels: matched.length,
        code: written.error.code ?? "unknown",
      });
      return { queued: 0, matched: matched.length, failed: true };
    }
    // 같은 키의 줄이 「출처가 닫혀서」 건너뛴 채 남아 있으면 다시 살린다 — 닫혔다 다시 열린 사건이 채널에 다시 가게.
    // 실패한 줄 · 받는 곳이 없어 건너뛴 줄 · 보낸 줄은 건드리지 않는다 — 같은 키가 10분마다 다시 오는 경보가
    // 고장 난 받는 곳을 끝없이 두드리지 않게. 다시 보내야 하면 새 키(새 알림 칸)가 새 줄을 만든다.
    let revived = 0;
    if ((written.data?.length ?? 0) < rows.length) {
      const again = await service
        .from("notification_slack_queue")
        .update({
          status: "queued",
          attempts: 0,
          next_attempt_at: new Date().toISOString(),
          locked_at: null,
          last_error: null,
          payload,
          href: input.href,
        })
        .eq("organization_id", input.organizationId)
        .eq("event_key", input.eventKey)
        .eq("dedupe_key", dedupeKey)
        .in("channel_id", matched.map((sub) => sub.channelId))
        .eq("status", "skipped")
        .eq("last_error", QUEUE_SKIP_SOURCE_CLOSED)
        .select("id");
      if (again.error) console.error("[notification-channels] queue revive failed", { key: input.eventKey, code: again.error.code ?? "unknown" });
      else revived = again.data?.length ?? 0;
    }
    return { queued: (written.data?.length ?? 0) + revived, matched: matched.length, failed: false };
  } catch (error) {
    console.error("[notification-channels] fan-out threw", {
      key: input.eventKey,
      error: error instanceof Error ? error.message.slice(0, 120) : "unknown",
    });
    return { ...NONE, failed: true };
  }
}
