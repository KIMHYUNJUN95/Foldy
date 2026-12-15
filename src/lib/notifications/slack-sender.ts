import "server-only";

/**
 * 알림 Slack 보내기 — 사건 하나를 **그 회사가 고른 Slack 채널 한 곳**에 한 번 보낸다(사람마다 아님).
 *
 * - 어떤 사건이 어느 자리(target)로 가는지는 `SLACK_NOTIFICATION_ROUTES` 한 곳. 지금은 `guest_message.ai_handoff` → `ops_alert`(설정 › 연결 「운영 알림」).
 * - 받는 곳은 회사가 직접 연결한 것만 — 봇(OAuth + 자리 채널) 또는 회사 웹훅 비밀. 기본 회사 env 웹훅은 타지 않는다
 *   (연결 안 한 회사는 대기열 줄 자체를 만들지 않는다 → 실패 · 다시 시도가 쌓이지 않음).
 * - 대기열은 회사 단위 표 `notification_slack_queue`((회사, 사건, 출처) 고유) — 사람 알림 줄과 따로라
 *   알림 지움 · 계정 지움 · 받을 사람 0명 · 앱 안 알림 실패와 상관없이 남는다. 처리는 dispatch 크론의 Slack 단계(`runSlackQueue`).
 * - 보낼 때 출처가 이미 끝났으면(넘김 맡김 · 닫힘) 보내지 않고 skipped. 넘김은 대기열 쓰기가 실패해도 크론이 다시 채운다(`refillHandoffSlackQueue`).
 * - 보내기 결과는 `recordSlackOutcome` 으로 연결 · 자리 상태에 남기고, `slackErrorEffect` 로 다시 시도 / 영구 실패를 가른다
 *   (토큰 취소 → 연결 needs_reconnect · 채널 없음 → 자리 상태, 둘 다 영구 실패).
 * - 글은 회사 기본 언어(`organizations.default_locale`). 손님 글 · 이름은 넣지 않는다(공유 채널). 링크는 대시보드(`/admin`)만.
 * - 토큰 · 웹훅 주소는 결과 · 로그에 넣지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { appBaseUrlFromEnv } from "@/lib/beds24/webhook-url";
import { getDictionary, type Dictionary, type Locale } from "@/lib/i18n";
import { isSlackTarget } from "@/lib/org-integration-rules";
import { readOrgLocale } from "@/lib/org-locale";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { catalogEntry } from "@/lib/notifications/catalog";
import { getNotificationDisplay } from "@/lib/notifications/display";
import type { NotificationRow } from "@/lib/notifications/types";
import {
  postSlackBotMessage,
  recordSlackOutcome,
  resolveSlackDestination,
  type SlackDestination,
} from "@/lib/slack/destination";
import { slackErrorEffect } from "@/lib/slack/errors";
import { postSlackWebhook } from "@/lib/slack/webhook";

type Service = SupabaseClient<Database>;
type Payload = Record<string, unknown>;

export type SlackNotificationRoute = {
  target: string;
  /** 제목 아래 한 줄 — 공유 채널이라 고정 문구 · 코드 라벨만(손님 글 · 이름 금지). */
  detail?: (payload: Payload, dictionary: Dictionary) => string | null;
  /** 보낼 때 아직 보낼 이유가 있는지(출처가 열려 있는지). false → skipped. 읽기 오류는 던진다(다시 시도). */
  stillRelevant?: (service: Service, organizationId: string, sourceId: string) => Promise<boolean>;
};

export const SLACK_NOTIFICATION_ROUTES: Readonly<Record<string, SlackNotificationRoute>> = {
  "guest_message.ai_handoff": {
    target: "ops_alert",
    detail: (payload, dictionary) => {
      const reasons = dictionary.handoffs.reasons as Record<string, string>;
      const code = typeof payload.reasonCode === "string" ? payload.reasonCode : "";
      return dictionary.notificationSlack.reason.replace("{reason}", reasons[code] ?? dictionary.handoffs.reasons.other);
    },
    // 누가 맡았거나 닫혔으면 채널에 「넘긴 일」을 올리지 않는다.
    stillRelevant: async (service, organizationId, sourceId) => {
      const res = await service
        .from("ai_handoffs")
        .select("status")
        .eq("organization_id", organizationId)
        .eq("id", sourceId)
        .maybeSingle();
      if (res.error) throw new Error(`slack_source_read_failed:${res.error.code ?? "unknown"}`);
      return res.data?.status === "open";
    },
  },
};

export function slackRouteFor(eventKey: unknown): SlackNotificationRoute | null {
  if (typeof eventKey !== "string") return null;
  const route = SLACK_NOTIFICATION_ROUTES[eventKey];
  return route && isSlackTarget(route.target) ? route : null;
}

/** 회사가 직접 연결한 받는 곳만(봇 · 회사 웹훅). 기본 회사 env 웹훅은 「없음」. */
export async function resolveNotificationSlackDestination(
  organizationId: string,
  target: string,
): Promise<SlackDestination | null> {
  const destination = await resolveSlackDestination(organizationId, target);
  if (!destination || (destination.kind === "webhook" && destination.source === "env")) return null;
  return destination;
}

function asPayload(value: unknown): Payload {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : {};
}

const escapeMrkdwn = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type SlackNotificationMessage = { text: string; blocks: unknown[] };

export function buildSlackNotificationMessage(
  row: Pick<NotificationRow, "type" | "payload" | "href">,
  locale: Locale,
  baseUrl: string | null,
): SlackNotificationMessage {
  const dictionary = getDictionary(locale);
  const payload = asPayload(row.payload);
  const title = getNotificationDisplay(row, locale).title;
  const detail = slackRouteFor(payload.eventKey)?.detail?.(payload, dictionary) ?? null;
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
  return { text: detail ? `${title} · ${detail}` : title, blocks };
}

export type SlackQueueResult = "queued" | "skipped" | "failed";

export type SlackQueueInput = {
  organizationId: string;
  eventKey: string;
  sourceType: string;
  sourceId: string;
  /** 글 재료 — id · 코드만(손님 글 · 이름 금지). `eventKey` 는 여기서 넣는다. */
  payload?: Payload;
  /** 앱 주소(`/mobile/...`). 보낼 때 대시보드 주소로 바꾼다. */
  href?: string | null;
};

/**
 * 사건 하나의 Slack 대기열 줄 넣기. 앱 안 알림 결과와 상관없이 부른다(회사 단위 — 사람 줄에 붙이지 않음).
 * 길이 없는 사건 · 받는 곳 없는 회사는 조용히 건너뛴다. (회사, 사건, 출처) 고유라 여러 번 불러도 한 줄.
 */
export async function queueSlackNotification(service: Service, input: SlackQueueInput): Promise<SlackQueueResult> {
  const route = slackRouteFor(input.eventKey);
  if (!route) return "skipped";
  if (!(await resolveNotificationSlackDestination(input.organizationId, route.target))) return "skipped";

  const res = await service.from("notification_slack_queue").upsert(
    {
      organization_id: input.organizationId,
      event_key: input.eventKey,
      source_type: input.sourceType,
      source_id: input.sourceId,
      target: route.target,
      payload: { ...(input.payload ?? {}), eventKey: input.eventKey } as Database["public"]["Tables"]["notification_slack_queue"]["Insert"]["payload"],
      href: input.href ?? null,
    },
    { onConflict: "organization_id,event_key,source_id", ignoreDuplicates: true },
  );
  if (res.error) {
    console.error("[notifications] slack queue failed", { key: input.eventKey, code: res.error.code ?? "unknown" });
    return "failed";
  }
  return "queued";
}

/** 넘김 열기에서 쓰는 글 재료 — `openOrMergeHandoff` 와 다시 채우기가 같은 모양을 쓴다. */
export function handoffSlackQueueInput(handoff: {
  id: string;
  organization_id: string;
  reason_code: string;
  conversation_id: string | null;
}): SlackQueueInput {
  return {
    organizationId: handoff.organization_id,
    eventKey: "guest_message.ai_handoff",
    sourceType: "ai_handoff",
    sourceId: handoff.id,
    payload: { handoffId: handoff.id, reasonCode: handoff.reason_code, conversationId: handoff.conversation_id },
    href: `/mobile/handoffs/${handoff.id}`,
  };
}

/**
 * 넘김 열기 때 대기열 쓰기가 실패한 경우를 다시 넣는다. 후보 판정(1~15분 전에 열린 아직 open 인 넘김 · Slack 줄 없음 ·
 * 회사 받는 곳 있음)은 SQL `notification_slack_handoff_refill` 한 곳 — 틱도 같은 함수로 할 일을 본다.
 * 넣기 직전 `queueSlackNotification` 이 회사 받는 곳을 다시 확인한다. unique 라 멱등.
 */
export async function refillHandoffSlackQueue(service: Service): Promise<number> {
  const candidates = await service.rpc("notification_slack_handoff_refill", { p_limit: 200 });
  if (candidates.error) {
    console.error("[notifications] slack refill read failed", { code: candidates.error.code ?? "unknown" });
    return 0;
  }
  let refilled = 0;
  for (const handoff of candidates.data ?? []) {
    if ((await queueSlackNotification(service, handoffSlackQueueInput(handoff))) === "queued") refilled += 1;
  }
  return refilled;
}

async function deliver(
  organizationId: string,
  target: string,
  destination: SlackDestination,
  message: SlackNotificationMessage,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (destination.kind === "bot") {
    const sent = await postSlackBotMessage(destination.token, destination.channelId, message);
    await recordSlackOutcome(organizationId, target, { kind: "bot", integrationId: destination.integrationId }, sent.ok ? null : sent.reason);
    return sent;
  }
  const sent = await postSlackWebhook(destination.url, message);
  await recordSlackOutcome(organizationId, target, { kind: "webhook" }, sent.ok ? null : sent.reason);
  return sent;
}

type QueueRow = Database["public"]["Tables"]["notification_slack_queue"]["Row"];
type Outcome = { result: "sent" } | { result: "skipped"; error: string } | { result: "error"; error: string; permanent: boolean };

/** 줄 하나 보내기. 회사 id · 자리는 대기열 줄의 것만 쓴다. */
async function processQueueRow(service: Service, row: QueueRow, baseUrl: string | null): Promise<Outcome> {
  const route = slackRouteFor(row.event_key);
  if (!route || route.target !== row.target) return { result: "error", error: "slack_event_not_routed", permanent: true };

  if (route.stillRelevant) {
    try {
      if (!(await route.stillRelevant(service, row.organization_id, row.source_id))) return { result: "skipped", error: "slack_source_closed" };
    } catch (error) {
      return { result: "error", error: error instanceof Error ? error.message.slice(0, 120) : "slack_source_read_failed", permanent: false };
    }
  }

  const destination = await resolveNotificationSlackDestination(row.organization_id, row.target);
  if (!destination) return { result: "skipped", error: "slack_not_configured" };

  const { defaultLocale } = await readOrgLocale(service, row.organization_id);
  const message = buildSlackNotificationMessage(
    { type: catalogEntry(row.event_key)?.legacyType ?? "guest_message_activity", payload: row.payload, href: row.href ?? "" },
    defaultLocale,
    baseUrl,
  );
  const sent = await deliver(row.organization_id, row.target, destination, message);
  if (sent.ok) return { result: "sent" };
  const effect = slackErrorEffect(sent.reason);
  console.warn("[notifications] slack send failed", { target: row.target, code: effect.code });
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
      const finished = await service.rpc("notification_slack_finish", {
        p_id: row.id,
        p_result: outcome.result,
        p_error: outcome.result === "sent" ? undefined : outcome.error,
        p_permanent: outcome.result === "error" ? outcome.permanent : false,
      });
      if (finished.error) {
        console.error("[notifications] slack finish failed", { code: finished.error.code ?? "unknown" });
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
