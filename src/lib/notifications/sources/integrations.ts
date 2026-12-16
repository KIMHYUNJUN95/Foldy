import "server-only";

/**
 * 연동 알림(연결 묶음 1, 24a 2순위 `integration.*`, 결정 E6) — 연결 관리 권한자에게. 시스템 사건이라 뺄 사람이 없다.
 * 토큰 · 오류 원문 · 손님 글은 싣지 않는다.
 *
 * - 연결 끊김(`integration.disconnected`): 연결이 「다시 연결 필요」로 바뀐 순간 한 번(Beds24 토큰 갱신 · Slack 봇 호출 실패).
 *   급한 알림이 아니라 확인 · 넘기기 사건은 없다 — 키에 연결 세대를 넣어, 다시 연결한 뒤의 다음 끊김은 또 알린다.
 * - 재고 소식 없음(`integration.inventory_webhook_missing`): 매시 확인. Beds24 연결이 살아 있는 회사만, 가격 · 빈방 웹훅
 *   마지막 도착이 회사 기준 분(기본 12시간)보다 오래면 회사 날짜 하루 한 번(E6 — 기준이 짧아도 하루 1번). 다시 들어오면 닫는다 —
 *   급한 알림이 아니라 사건 줄이 없으므로, 안 읽은 그 알림을 읽음으로 바꾼다. 한 번도 받은 적 없는 회사는 보지 않는다.
 * - 번역 한도(`integration.translation_quota`): 한도 종류마다 그 달 한 번(키에 종류). 회사 한도 = **회사 시간대 달**(`orgMonthBounds`,
 *   2026-12-16 — 못 읽거나 이상하면 플랫폼 달), 플랫폼 공용 바닥 = 플랫폼 달(도쿄) — 번역 예산이 세는 달과 같다.
 * - 리뷰 가져오기 멈춤(`integration.review_sync_failed`): 리뷰 건강 확인(매일)이 멈춘 회사마다 회사 날짜 하루 한 번.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import { readOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { planBeds24ReservationTargets, type Beds24ConnectionRow } from "@/lib/beds24/sync-targets";
import { getOptionalBeds24ApiEnv } from "@/lib/env";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { INTEGRATION_STATUSES, type IntegrationStatus } from "@/lib/org-integration-rules";
import { orgMonthBounds, platformMonthBounds } from "@/lib/notifications/org-month";
import { loadSentMarks, recordSentMark } from "@/lib/notifications/sent-marks";
import { MAX_TRIGGER_MINUTES, TRIGGER_MINUTE_EVENTS } from "@/lib/notifications/settings-model";

type Service = SupabaseClient<Database>;

/** 제품 기본 · 상한 — 회사 화면 「언제부터 알릴까요」(settings-model)와 같은 값. */
export const INVENTORY_WEBHOOK_DEFAULT_MINUTES = TRIGGER_MINUTE_EVENTS["integration.inventory_webhook_missing"]!.defaultMinutes;
export const TRIGGER_MINUTES_MAX = MAX_TRIGGER_MINUTES;

/** 회사 기준 분(`notification_org_settings.trigger_minutes`) — 없거나 읽기 실패면 null(기본값 사용). */
export async function loadEventTriggerMinutes(service: Service, organizationId: string, eventKey: string): Promise<number | null> {
  const res = await service
    .from("notification_org_settings")
    .select("trigger_minutes")
    .eq("organization_id", organizationId)
    .eq("event_key", eventKey)
    .maybeSingle();
  if (res.error) throw new Error(`notification_load_failed:trigger_minutes:${res.error.code ?? "unknown"}`);
  const value = res.data?.trigger_minutes;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= TRIGGER_MINUTES_MAX ? value : null;
}

// ── 연결 끊김 ────────────────────────────────────────────────

export type IntegrationDisconnectedInput = {
  organizationId: string;
  integrationId: string;
  provider: string;
  purpose: string;
  /** 마지막 다시 연결 시각(없으면 처음 연결 세대). */
  generation: string | null;
};

export function integrationDisconnectedEvent(input: IntegrationDisconnectedInput): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "integration.disconnected",
    href: "/mobile/settings/integrations",
    sourceType: "organization_integration",
    sourceId: input.integrationId,
    dedupeKey: `integration_disconnected:${input.integrationId}:${input.generation ?? "initial"}`.slice(0, 200),
    payload: { integrationId: input.integrationId, provider: input.provider },
  };
}

export function scheduleIntegrationDisconnectedNotification(input: IntegrationDisconnectedInput): void {
  scheduleNotificationSource("integration disconnected", () =>
    enqueueNotification(getSupabaseServiceClient(), integrationDisconnectedEvent(input)),
  );
}

// ── 재고 소식 없음 ───────────────────────────────────────────

/** 마지막 도착이 기준보다 오래면 시간 수, 아니면 null. 받은 적 없음(null)도 null. */
export function inventoryWebhookGapHours(lastWebhookAt: string | null, thresholdMinutes: number, now: Date): number | null {
  if (!lastWebhookAt) return null;
  const last = Date.parse(lastWebhookAt);
  if (!Number.isFinite(last)) return null;
  const gapMinutes = (now.getTime() - last) / 60_000;
  if (gapMinutes < thresholdMinutes) return null;
  return Math.floor(gapMinutes / 60);
}

export function inventoryWebhookMissingEvent(
  organizationId: string,
  dayKey: string,
  hours: number,
): EnqueueInput {
  return {
    organizationId,
    eventKey: "integration.inventory_webhook_missing",
    href: "/mobile/settings/integrations",
    sourceType: "organization",
    sourceId: organizationId,
    dedupeKey: `inventory_webhook_missing:${organizationId}:${dayKey}`,
    payload: { dayKey, hours },
  };
}

/**
 * 이 회사에 Beds24 예약 연결이 살아 있나(connected · error, 또는 기본 회사의 env 연결) — 크론 대상과 같은 판정
 * (`planBeds24ReservationTargets`). 다시 연결 필요 · 끊긴 회사는 「연결 끊김」 알림이 따로 맡는다.
 */
export async function hasLiveBeds24Reservations(service: Service, organizationId: string): Promise<boolean> {
  const { data, error } = await service
    .from("organization_integrations")
    .select("id, organization_id, purpose, status")
    .eq("organization_id", organizationId)
    .eq("provider", "beds24")
    .eq("purpose", "reservations")
    .neq("status", "disconnected");
  if (error) throw new Error(`beds24_connections_read_failed:${error.code ?? "unknown"}`);
  const connections: Beds24ConnectionRow[] = [];
  for (const row of data ?? []) {
    if (!(INTEGRATION_STATUSES as readonly string[]).includes(row.status)) continue;
    connections.push({ id: row.id, organizationId: row.organization_id, purpose: "reservations", status: row.status as IntegrationStatus });
  }
  const { targets } = planBeds24ReservationTargets({
    connections,
    homeOrganizationId: getPlatformHomeOrganizationId(),
    envConfigured: getOptionalBeds24ApiEnv() !== null,
    onlyOrganizationId: organizationId,
  });
  return targets.some((t) => t.organizationId === organizationId);
}

/** 회사 하나 — Beds24 예약 연결이 살아 있는 회사만 본다. */
export async function runInventoryWebhookCheck(
  service: Service,
  input: { organizationId: string; todayKey: string; now: Date; contextCache?: RecipientContextCache },
): Promise<EnqueueResult | null> {
  if (!(await hasLiveBeds24Reservations(service, input.organizationId))) return null;
  const last = await service
    .from("beds24_property_rates_state")
    .select("last_webhook_at")
    .eq("organization_id", input.organizationId)
    .not("last_webhook_at", "is", null)
    .order("last_webhook_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last.error) throw new Error(`inventory_webhook_read_failed:${last.error.code ?? "unknown"}`);
  const threshold =
    (await loadEventTriggerMinutes(service, input.organizationId, "integration.inventory_webhook_missing")) ??
    INVENTORY_WEBHOOK_DEFAULT_MINUTES;
  const lastAt = last.data?.last_webhook_at ?? null;
  const hours = inventoryWebhookGapHours(lastAt, threshold, input.now);
  if (hours === null || !lastAt) {
    if (lastAt) await closeInventoryWebhookMissing(service, input.organizationId);
    return null;
  }
  return enqueueNotification(service, inventoryWebhookMissingEvent(input.organizationId, input.todayKey, hours), {
    contextCache: input.contextCache,
  });
}

/** 웹훅이 다시 들어옴 → 이 회사의 안 읽은 「재고 소식 없음」 알림을 읽음으로(E6 「다시 들어오면 닫기」). 돌려준 값 = 닫은 줄 수. */
export async function closeInventoryWebhookMissing(service: Service, organizationId: string): Promise<number> {
  const res = await service
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("type", "integration_activity")
    .like("dedupe_key", `inventory_webhook_missing:${organizationId}:%`)
    .is("read_at", null)
    .select("id");
  if (res.error) throw new Error(`inventory_webhook_close_failed:${res.error.code ?? "unknown"}`);
  return res.data?.length ?? 0;
}

// ── 번역 한도 ────────────────────────────────────────────────

export function translationQuotaEvent(organizationId: string, monthKey: string, limit: "organization" | "platform"): EnqueueInput {
  return {
    organizationId,
    eventKey: "integration.translation_quota",
    href: "/mobile/messages",
    sourceType: "organization",
    sourceId: organizationId,
    // 한도 종류마다 따로 — 플랫폼 달 · 회사 달이 몇 시간 어긋나도 한 알림이 다른 알림을 삼키지 않는다(2026-12-16).
    dedupeKey: `translation_quota:${organizationId}:${monthKey}:${limit}`,
    payload: { monthKey, limit },
  };
}

/** 이미 보냄 표시 키(`notification_sent_marks`) — 회사 · 달 · 한도 종류마다 한 번. */
export function translationQuotaMarkKey(organizationId: string, monthKey: string, limit: "organization" | "platform"): string {
  return `translation_quota:${organizationId}:${monthKey}:${limit}`;
}

/** 한도 종류의 달 — 회사 한도 = 회사 시간대 달, 플랫폼 공용 바닥 = 플랫폼 달(도쿄). 회사 시간대가 없거나 이상하면 플랫폼 달. */
export function translationQuotaMonthKey(now: Date, timezone?: string | null, limit: "organization" | "platform" = "organization"): string {
  return (limit === "platform" ? platformMonthBounds(now) : orgMonthBounds(timezone, now)).monthKey;
}

/** 회사 시간대 — 읽기 실패 · 이상한 줄이면 null(부르는 쪽이 플랫폼 달로 떨어진다). 알림 하나 때문에 번역을 막지 않는다. */
export async function readOrgTimezoneOrNull(service: Service, organizationId: string): Promise<string | null> {
  try {
    return (await readOrgLocale(service, organizationId)).timezone;
  } catch {
    return null;
  }
}

/** 회사 + 한도 종류 → 이미 보낸 달. */
const quotaNotifiedMonth = new Map<string, string>();

/**
 * 한도 종류마다 그 달 한 번 — 같은 서버는 메모리로, 아니면 그 키의 알림 줄 하나만 가볍게 확인(받는 사람을 다시 읽지 않게).
 * 회사 한도는 회사 달, 플랫폼 바닥은 플랫폼 달로 센다(번역 예산과 같은 달).
 */
export async function notifyTranslationQuota(
  service: Service,
  organizationId: string,
  limit: "organization" | "platform",
  now: Date = new Date(),
): Promise<EnqueueResult | null> {
  const month =
    limit === "platform" ? platformMonthBounds(now) : orgMonthBounds(await readOrgTimezoneOrNull(service, organizationId), now);
  const monthKey = month.monthKey;
  const memoKey = `${organizationId}:${limit}`;
  if (quotaNotifiedMonth.get(memoKey) === monthKey) return null;
  // 보관 기간이 알림 줄을 지워도 그 달 다시 가지 않게 — 알림 줄과 따로 남긴 보냄 표시를 먼저 본다(묶음 4-b).
  const markKey = translationQuotaMarkKey(organizationId, monthKey, limit);
  if ((await loadSentMarks(service, organizationId, [markKey])).has(markKey)) {
    quotaNotifiedMonth.set(memoKey, monthKey);
    return null;
  }
  const existing = await service
    .from("notifications")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("type", "integration_activity")
    .gte("created_at", month.start)
    .like("dedupe_key", `translation_quota:${organizationId}:${monthKey}:${limit}:%`)
    .limit(1);
  if (existing.error) throw new Error(`translation_quota_check_failed:${existing.error.code ?? "unknown"}`);
  if ((existing.data ?? []).length > 0) {
    quotaNotifiedMonth.set(memoKey, monthKey);
    await recordSentMark(service, organizationId, markKey);
    return null;
  }
  const result = await enqueueNotification(service, translationQuotaEvent(organizationId, monthKey, limit));
  // 받는 사람이 없거나 꺼짐(skipped)이면 이 인스턴스에선 다시 읽지 않되 표시는 남기지 않는다(나중에 받는 사람이 생기면 그 달 안에 감).
  if (result.status === "skipped") quotaNotifiedMonth.set(memoKey, monthKey);
  // 쓰기 실패가 하나라도 있으면 표시하지 않는다(재류카드와 같은 규칙) — 다음 번역 때 다시, 이미 간 사람은 dedupe 키가 막는다.
  if (result.status === "queued" && !(result.failed > 0)) {
    quotaNotifiedMonth.set(memoKey, monthKey);
    await recordSentMark(service, organizationId, markKey);
  }
  return result;
}

/** 시험용 — 메모리 기록 지우기. */
export function resetTranslationQuotaMemo(): void {
  quotaNotifiedMonth.clear();
}

export function scheduleTranslationQuotaNotification(organizationId: string, limit: "organization" | "platform"): void {
  scheduleNotificationSource("translation quota", () => notifyTranslationQuota(getSupabaseServiceClient(), organizationId, limit));
}

// ── 리뷰 가져오기 멈춤 ───────────────────────────────────────

export function reviewSyncFailedEvent(organizationId: string, dayKey: string, ageDays: number): EnqueueInput {
  return {
    organizationId,
    eventKey: "integration.review_sync_failed",
    href: "/mobile/settings/integrations",
    sourceType: "organization",
    sourceId: organizationId,
    dedupeKey: `review_sync_failed:${organizationId}:${dayKey}`,
    payload: { dayKey, ageDays },
  };
}

export async function notifyReviewSyncFailed(
  service: Service,
  organizationId: string,
  ageDays: number,
  now: Date = new Date(),
): Promise<EnqueueResult> {
  const { timezone } = await readOrgLocale(service, organizationId);
  return enqueueNotification(service, reviewSyncFailedEvent(organizationId, zonedToday(timezone, now), ageDays));
}
