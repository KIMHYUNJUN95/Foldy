import "server-only";

/**
 * 알림 채널 보내기(0-I ①) — 사건 하나를 **그 사건을 건 채널마다** 한 번 보낸다(사람마다 아님).
 *
 * - 어떤 사건이 어느 채널로 가는지는 회사 데이터다: `notification_channels`(제공자 + 주소 키) × `notification_channel_subscriptions`
 *   (사건 · 건물 범위 · 언어 · 조건). 코드에 박힌 길은 없다. 대기열 줄은 `enqueueNotification` 의 `fanOutToChannels` 가 넣는다.
 * - 대기열은 회사 단위 표 `notification_slack_queue`((회사, 채널, 사건, 키) 고유 — 이름은 예전 그대로) — 사람 알림 줄과 따로라
 *   알림 지움 · 계정 지움 · 받을 사람 0명 · 앱 안 알림 실패와 상관없이 남는다. 처리는 dispatch 크론(`runSlackQueue`).
 * - 제공자마다 보내는 법은 `CHANNEL_SENDERS` 한 곳(지금은 Slack 하나). 새 메신저는 여기에 한 줄 + 제공자 목록.
 * - 보낼 때 채널 · 구독이 사라졌거나(회사가 끔) 받는 곳이 연결돼 있지 않으면 보내지 않고 skipped.
 *   출처가 이미 끝난 사건(넘김 맡김 · 닫힘)은 사건별 덧붙임(`event-hooks.ts`)이 거른다. 넘김은 대기열 쓰기가 실패해도 크론이 다시 채운다.
 * - 보내기 결과는 `recordSlackOutcome` 으로 연결 · 자리 상태에 남기고, `slackErrorEffect` 로 다시 시도 / 영구 실패를 가른다.
 * - 글은 구독 언어(없으면 회사 기본 언어). 고정 문구 + 코드 라벨(건물 · 방 코드 · 날짜)뿐 — 손님 글 · 이름은 넣지 않는다. 링크는 대시보드(`/admin`)만.
 * - 토큰 · 웹훅 주소는 결과 · 로그에 넣지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import { appBaseUrlFromEnv } from "@/lib/beds24/webhook-url";
import { getOrgBuildingNames } from "@/lib/buildings/catalog";
import { EMPTY_BUILDING_NAMES, type BuildingNames } from "@/lib/buildings/catalog-model";
import { getDictionary, type Dictionary, type Locale } from "@/lib/i18n";
import { isSlackTarget } from "@/lib/org-integration-rules";
import { readOrgLocale } from "@/lib/org-locale";
import { channelEventHook } from "@/lib/notification-channels/event-hooks";
import { QUEUE_SKIP_SOURCE_CLOSED, isChannelProvider, resolveChannelLocale, type ChannelProvider } from "@/lib/notification-channels/model";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { catalogEntry } from "@/lib/notifications/catalog";
import { notificationSettingsCopy } from "@/lib/notifications/terms";
import type { NotificationRow } from "@/lib/notifications/types";
import { localizeBuildingName, localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import { sendSlackMessage } from "@/lib/slack/destination";
import { slackErrorEffect } from "@/lib/slack/errors";
import { zonedToday } from "@/lib/zoned-date";

type Service = SupabaseClient<Database>;
type Payload = Record<string, unknown>;

function asPayload(value: unknown): Payload {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : {};
}

const escapeMrkdwn = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const PLACE_DATE_FIELDS = ["checkInDate", "checkOutDate", "workDate", "cleaningDate", "toDate"] as const;

/** 장소 줄 — 건물(회사 데이터 이름을 그 언어로) · 방 코드 · 날짜. 손님 · 직원 이름 칸은 읽지 않는다. */
function placeLine(payload: Payload, names: BuildingNames): string | null {
  const buildingName = typeof payload.buildingName === "string" ? payload.buildingName.trim() : "";
  const roomLabel = typeof payload.roomLabel === "string" ? payload.roomLabel.trim() : "";
  const building = buildingName ? localizeBuildingName(buildingName, names) : "";
  const room = roomLabel && roomLabel !== "-" ? localizeRoomPlaceLabel(roomLabel, names) : "";
  const place = room && room !== building ? [building, room].filter(Boolean).join(" ") : building;
  const dateField = PLACE_DATE_FIELDS.find((field) => typeof payload[field] === "string" && DATE_KEY.test(payload[field] as string));
  const parts = [place, dateField ? (payload[dateField] as string) : ""].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** 사건 제목 — 알림 설정 화면이 그 사건에 쓰는 이름과 같은 값(제품 용어). 없으면 null. */
export function channelEventTitle(dictionary: Dictionary, locale: Locale, eventKey: string): string | null {
  const copy = notificationSettingsCopy(dictionary, locale);
  const label = (copy.events as Record<string, unknown>)[eventKey] ?? (copy.b4.events as Record<string, unknown>)[eventKey];
  return typeof label === "string" && label ? label : null;
}

export type ChannelNotificationMessage = { text: string; blocks: unknown[] };

export function buildChannelNotificationMessage(
  row: Pick<NotificationRow, "type" | "payload" | "href">,
  locale: Locale,
  baseUrl: string | null,
  context: { today: string; buildingNames?: BuildingNames },
): ChannelNotificationMessage {
  const dictionary = getDictionary(locale);
  const payload = asPayload(row.payload);
  const eventKey = typeof payload.eventKey === "string" ? payload.eventKey : "";
  const title = channelEventTitle(dictionary, locale, eventKey) ?? dictionary.notificationSlack.fallbackTitle;
  const detail = [
    placeLine(payload, context.buildingNames ?? EMPTY_BUILDING_NAMES),
    channelEventHook(eventKey)?.detail?.(payload, dictionary, { today: context.today }) ?? null,
  ]
    .filter((line): line is string => !!line)
    .join("\n");
  const adminHref = resolveAdminNotificationHref(row.href ?? "", { type: row.type, payload: row.payload });
  const link = baseUrl && adminHref ? `${baseUrl}${adminHref}` : null;

  const blocks: unknown[] = [
    {
      type: "section",
      text: { type: "mrkdwn", text: detail ? `*${escapeMrkdwn(title)}*\n${escapeMrkdwn(detail)}` : `*${escapeMrkdwn(title)}*` },
    },
  ];
  if (link) {
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: `<${link}|${escapeMrkdwn(dictionary.notificationSlack.openInDashboard)}>` }],
    });
  }
  return { text: escapeMrkdwn(detail ? `${title} · ${detail.split("\n").join(" · ")}` : title), blocks };
}

/**
 * 넘김 열기 때 대기열 쓰기가 실패한 경우를 다시 넣는다. 후보 판정(1~15분 전에 열린 아직 open 인 넘김 · 그 사건을 건 채널 ·
 * 건물 범위 · 그 채널에 줄 없음)은 SQL `notification_slack_handoff_refill` 한 곳 — 틱도 같은 함수로 할 일을 본다.
 * 키는 `enqueueNotification` 이 쓰는 것과 같다(`ai_handoff:<넘김>`) — unique 라 멱등.
 */
export async function refillHandoffSlackQueue(service: Service): Promise<number> {
  const candidates = await service.rpc("notification_slack_handoff_refill", { p_limit: 200 });
  if (candidates.error) {
    console.error("[notifications] slack refill read failed", { code: candidates.error.code ?? "unknown" });
    return 0;
  }
  let refilled = 0;
  for (const handoff of candidates.data ?? []) {
    // 내용 · 주소는 처음 넣을 때(`createHandoff` → `enqueueNotification`)와 같다 — 주소는 보낼 때 대시보드 주소로 바뀐다.
    const row = {
      payload: {
        eventKey: "guest_message.ai_handoff",
        handoffId: handoff.id,
        reasonCode: handoff.reason_code,
        conversationId: handoff.conversation_id,
      } as Json,
      href: `/mobile/handoffs/${handoff.id}`,
    };
    const res = await service
      .from("notification_slack_queue")
      .upsert(
        {
          organization_id: handoff.organization_id,
          channel_id: handoff.channel_id,
          event_key: "guest_message.ai_handoff",
          dedupe_key: `ai_handoff:${handoff.id}`,
          source_type: "ai_handoff",
          source_id: handoff.id,
          payload: row.payload,
          href: row.href,
        },
        { onConflict: "organization_id,channel_id,event_key,dedupe_key", ignoreDuplicates: true },
      )
      .select("id");
    if (res.error) {
      console.error("[notifications] slack refill write failed", { code: res.error.code ?? "unknown" });
      continue;
    }
    if ((res.data?.length ?? 0) > 0) {
      refilled += res.data?.length ?? 0;
      continue;
    }
    // 줄이 이미 있다 = 닫혀서 건너뛴 줄(RPC 가 그런 짝만 돌려준다) — 다시 열린 넘김이라 줄을 되살린다.
    const revived = await service
      .from("notification_slack_queue")
      .update({ status: "queued", attempts: 0, next_attempt_at: new Date().toISOString(), locked_at: null, last_error: null, ...row })
      .eq("organization_id", handoff.organization_id)
      .eq("channel_id", handoff.channel_id)
      .eq("event_key", "guest_message.ai_handoff")
      .eq("dedupe_key", `ai_handoff:${handoff.id}`)
      .eq("status", "skipped")
      .eq("last_error", QUEUE_SKIP_SOURCE_CLOSED)
      .select("id");
    if (revived.error) console.error("[notifications] slack refill revive failed", { code: revived.error.code ?? "unknown" });
    else refilled += revived.data?.length ?? 0;
  }
  return refilled;
}

type SendResult = { ok: true } | { ok: false; reason: string };

/** 제공자마다 보내는 법 — `ref` = 채널 줄의 제공자 쪽 주소 키. 받는 곳이 없으면 `not_configured`. */
const CHANNEL_SENDERS: Readonly<Record<ChannelProvider, (organizationId: string, ref: string, message: ChannelNotificationMessage) => Promise<SendResult>>> = {
  slack: async (organizationId, ref, message) => {
    if (!isSlackTarget(ref)) return { ok: false, reason: "not_configured" };
    // 회사가 직접 연결한 받는 곳만 — 기본 회사의 env 웹훅도 타지 않는다.
    const sent = await sendSlackMessage(organizationId, ref, message, { allowEnv: false });
    return sent.ok ? { ok: true } : sent;
  },
};

type QueueRow = Database["public"]["Tables"]["notification_slack_queue"]["Row"];
type Outcome = { result: "sent" } | { result: "skipped"; error: string } | { result: "error"; error: string; permanent: boolean };

/** 줄 하나 보내기. 회사 id · 채널은 대기열 줄의 것만 쓴다. */
async function processQueueRow(service: Service, row: QueueRow, baseUrl: string | null): Promise<Outcome> {
  const entry = catalogEntry(row.event_key);
  if (!entry?.channelEligible) return { result: "error", error: "channel_event_not_eligible", permanent: true };

  const [channel, subscription] = await Promise.all([
    service
      .from("notification_channels")
      .select("provider, provider_ref")
      .eq("organization_id", row.organization_id)
      .eq("id", row.channel_id)
      .maybeSingle(),
    service
      .from("notification_channel_subscriptions")
      .select("locale")
      .eq("organization_id", row.organization_id)
      .eq("channel_id", row.channel_id)
      .eq("event_key", row.event_key)
      .maybeSingle(),
  ]);
  if (channel.error || subscription.error) {
    return { result: "error", error: `channel_read_failed:${(channel.error ?? subscription.error)?.code ?? "unknown"}`, permanent: false };
  }
  // 넣은 뒤 회사가 그 사건을 껐거나 채널을 지웠다.
  if (!channel.data || !subscription.data) return { result: "skipped", error: "channel_unsubscribed" };
  if (!isChannelProvider(channel.data.provider)) return { result: "error", error: "channel_provider_unknown", permanent: true };

  const payload = asPayload(row.payload);
  const hook = channelEventHook(row.event_key);
  if (hook?.stillRelevant) {
    try {
      if (!(await hook.stillRelevant(service, row.organization_id, payload, row.source_id))) {
        return { result: "skipped", error: QUEUE_SKIP_SOURCE_CLOSED };
      }
    } catch (error) {
      return { result: "error", error: error instanceof Error ? error.message.slice(0, 120) : "slack_source_read_failed", permanent: false };
    }
  }

  const org = await readOrgLocale(service, row.organization_id);
  const locale = resolveChannelLocale(subscription.data.locale, org.defaultLocale);
  const buildingNames = typeof payload.buildingName === "string" ? await getOrgBuildingNames(row.organization_id, locale) : EMPTY_BUILDING_NAMES;
  const message = buildChannelNotificationMessage(
    { type: entry.legacyType ?? "integration_activity", payload: row.payload, href: row.href ?? "" },
    locale,
    baseUrl,
    { today: zonedToday(org.timezone), buildingNames },
  );
  const sent = await CHANNEL_SENDERS[channel.data.provider](row.organization_id, channel.data.provider_ref, message);
  if (sent.ok) return { result: "sent" };
  if (sent.reason === "not_configured") return { result: "skipped", error: "slack_not_configured" };
  const effect = slackErrorEffect(sent.reason);
  console.warn("[notifications] channel send failed", { provider: channel.data.provider, code: effect.code });
  return { result: "error", error: `slack:${effect.code}`, permanent: !effect.retryable };
}

export type SlackQueueSummary = { refilled: number; claimed: number; sent: number; retried: number; failed: number; skipped: number; deferred: boolean };

/** Slack 호출 한 번에 드는 최대 시간(web-api · webhook 의 시간 제한과 같다). 남은 시간이 이보다 적으면 집지 않는다. */
export const SLACK_CALL_BUDGET_MS = 10_000;
const SLACK_CLAIM_BATCH = 5;

/**
 * dispatch 크론의 Slack 단계 — 다시 채우기 → 작은 묶음으로 집기 → 보내기 → 끝내기. 남은 시간이 호출 하나에 모자라면 더 집지 않고,
 * 집었지만 못 보낸 줄은 `notification_slack_release` 로 queued 에 되돌린다(시도 수 그대로). 시간 초과 뒤 Slack 이 실제로는
 * 받았으면 두 번 갈 수 있다(문서 14 — 받아들임).
 */
export async function runSlackQueue(
  service: Service,
  options: { deadline: number; clock?: () => number; limit?: number; baseUrl?: string | null },
): Promise<SlackQueueSummary> {
  const clock = options.clock ?? Date.now;
  const limit = options.limit ?? 50;
  const summary: SlackQueueSummary = { refilled: 0, claimed: 0, sent: 0, retried: 0, failed: 0, skipped: 0, deferred: false };
  const hasTime = () => options.deadline - clock() >= SLACK_CALL_BUDGET_MS;
  summary.refilled = await refillHandoffSlackQueue(service);
  const baseUrl = options.baseUrl === undefined ? appBaseUrlFromEnv() : options.baseUrl;

  while (summary.claimed < limit) {
    if (!hasTime()) {
      summary.deferred = true;
      break;
    }
    const claimed = await service.rpc("notification_slack_claim", { p_limit: Math.min(SLACK_CLAIM_BATCH, limit - summary.claimed) });
    if (claimed.error) {
      console.error("[notifications] slack claim failed", { code: claimed.error.code ?? "unknown" });
      break;
    }
    const rows = (claimed.data ?? []) as QueueRow[];
    summary.claimed += rows.length;
    const unsent: string[] = [];

    for (const row of rows) {
      if (unsent.length > 0 || !hasTime()) {
        unsent.push(row.id);
        continue;
      }
      let outcome: Outcome;
      try {
        outcome = await processQueueRow(service, row, baseUrl);
      } catch (error) {
        outcome = { result: "error", error: error instanceof Error ? error.message.slice(0, 120) : "slack_send_threw", permanent: false };
      }
      const finish = () =>
        service.rpc("notification_slack_finish", {
          p_id: row.id,
          p_result: outcome.result,
          p_error: outcome.result === "sent" ? undefined : outcome.error,
          p_permanent: outcome.result === "error" ? outcome.permanent : false,
        });
      // 보낸 뒤 끝내기가 실패하면 10분 뒤 다시 집혀 같은 글이 또 나간다 — 한 번 더 해 본다.
      let finished = await finish();
      if (finished.error) finished = await finish();
      if (finished.error) {
        console.error("[notifications] slack finish failed after retry", {
          id: row.id,
          result: outcome.result,
          code: finished.error.code ?? "unknown",
        });
        continue;
      }
      if (finished.data === "sent") summary.sent += 1;
      else if (finished.data === "retry") summary.retried += 1;
      else if (finished.data === "failed") summary.failed += 1;
      else if (finished.data === "skipped") summary.skipped += 1;
    }

    if (unsent.length > 0) {
      summary.deferred = true;
      const released = await service.rpc("notification_slack_release", { p_ids: unsent });
      if (released.error) console.error("[notifications] slack release failed", { code: released.error.code ?? "unknown" });
      break;
    }
    if (rows.length < SLACK_CLAIM_BATCH) break;
  }
  return summary;
}
