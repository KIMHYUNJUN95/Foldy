"use server";

// 웹훅 서버 액션(0-I D · 56b) — /admin · /mobile 설정 화면이 같이 부른다. 화면은 3단계에서 붙는다.
//
// ── 화면이 알아야 할 계약 ─────────────────────────────────────────────────────────────────
//   * 웹훅 = 제공자가 `webhook` 인 알림 채널 하나. 사건 고르기 · 건물 범위 · 조건은 알림 채널 액션을 그대로 쓴다
//     (`setChannelEvent` · `enableChannelEvent` · `saveChannelEventOptions` · `applyChannelBundle` — channelId 만 넘기면 된다).
//     「예약 정보 포함」도 `setNotificationChannelIncludeBooking(channelId, value)` 그대로다.
//   * 읽기 = integrations.read, 바꾸기 = integrations.manage. 막히면 { ok:false, error:"forbidden" }(redirect 없음).
//     회사는 세션에서만. **주소 · 서명 키는 돌려주지 않는다** — 화면에는 urlHost · urlLast4 · service · secretLast4 만.
//     서명 키 전체는 만들 때 · 바꿀 때 딱 한 번(`secret`) 돌려준다.
//   * loadNotificationWebhooks() → webhooks[] { id, displayName, status(draft|active|paused|paused_auto), urlHost, urlLast4,
//       service(zapier|make|null), secretLast4, secretRotatedAt, includeBookingDetails, pausedReason(gone_410|failing_3d|null),
//       pausedAt, lastSuccessAt, failingSince, activatedAt, eventKeys[], subscriptions[], recent7d, lastFailure } + limit(회사당 개수) + canManage.
//       subscriptions = Slack 채널과 같은 꼴(같은 함수) · recent7d = { total, failed } | null(회사 시간대의 오늘 포함 7일, 테스트 · 보내지 않음 · 멈춰서 닫힌 줄 제외)
//       · lastFailure = { responseCode, errorCode, at } | null(실제 사건의 마지막 실패 시도). 두 요약은 못 읽으면 null 이고 목록은 그대로 나온다.
//   * createNotificationWebhook({ url, displayName?, includeBookingDetails? }) — 주소 검사 → 서버가 그 주소로 `webhook.test` 를 보내
//     2xx 를 받은 뒤에만 저장한다(상태 draft). 실패한 시도는 아무것도 남기지 않는다. 그다음 사건을 고르고 `activateNotificationWebhook`.
//     초안은 회사 한도를 쓰지 않고 활동 기록에도 남지 않는다 — 한도는 한 번이라도 켠 웹훅만 센다.
//       오류: invalid_url · not_https · address_not_allowed(막힌 주소 · 이름을 못 찾음 — 화면에는 하나로) · limit(켠 웹훅이 한도만큼)
//             · rate_limited(회사 단위 1분 5번 — 테스트 보내기 · 주소 바꾸기와 같이 센다) · test_failed(+ test) · save_failed.
//   * activateNotificationWebhook(id) — 켜기(draft · paused → active). 자동 중지(paused_auto)는 test_required — 아래 resume 을 쓴다.
//       처음 켤 때 한도를 다시 센다 → limit(초안은 그대로 남는다). 활동 기록: 처음 켜기 = channel_add 한 번, 그 뒤 = webhook_status.
//   * pauseNotificationWebhook(id) — 멈추기. 멈춘 동안의 사건은 「보내지 않음」으로 기록만 남는다.
//   * resumeNotificationWebhookAfterTest(id) — 테스트를 보내 2xx 면 다시 켠다(자동 중지 뒤). 실패하면 그대로 멈춤.
//   * sendNotificationWebhookTest(id) — 테스트 보내기(분당 제한). 결과 { sent, responseCode, errorCode }.
//   * changeNotificationWebhookUrl(id, url) — 새 주소로 테스트가 성공한 뒤에만 바꾼다. 실패하면 지금 주소 · 상태 그대로.
//   * rotateNotificationWebhookSecret(id, { confirmOverlap? }) — 새 서명 키. 24시간은 새 · 예전 키 두 서명을 같이 보낸다.
//       바꾼 지 24시간이 안 됐으면 overlap_active — 또 바꾸면 처음 키의 서명이 바로 빠진다. 화면이 확인받고 confirmOverlap:true 로 다시 부른다.
//   * removeNotificationWebhook(id) — 채널 · 구독 · 기록 · 비밀값까지 지운다(되돌리기 없음 → 화면에서 확인받기).
//       켠 적 있는 웹훅만 활동 기록(channel_remove)에 남는다.
//   * listNotificationWebhookDeliveries({ channelId, filter: "all" | "failed", before? }) — 30일 안의 기록(화면용 칸만, 본문 없음)
//       + failedCount(「실패」 필터의 줄 수 — 목록과 같은 조건, 못 읽으면 null)
//       + rejectedToday(오늘 한도를 넘어 못 넣은 건수) + nextCursor({ createdAt, id } | null — 「더 보기」에 before 로 그대로 넘긴다).
//   * resendNotificationWebhookDelivery(deliveryId) — 다시 보내기. 오류: still_open(아직 보내는 중) · webhook_not_active · daily_limit.
//   * test = { sent:boolean, responseCode:number|null, errorCode:string|null } — errorCode 는 짧은 코드(http_500 · timeout · connect_failed …).

import type { Capability } from "@/config/capabilities";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { takeRateLimit } from "@/lib/auth-attempt-limit";
import { checkWebhookUrl } from "@/lib/net/webhook-post";
import { isUuid } from "@/lib/notification-channels/model";
import {
  finishWebhookDelivery,
  sendClaimedWebhook,
  sendSignedWebhook,
  webhookPreviousSecretPurpose,
  webhookSecretPurpose,
  webhookUrlPurpose,
  type WebhookSendOutcome,
} from "@/lib/notification-channels/webhook-delivery";
import {
  WEBHOOK_PROVIDER,
  WEBHOOK_TEST_EVENT,
  buildWebhookTestBody,
  webhookUrlParts,
  type WebhookService,
} from "@/lib/notification-channels/webhook-payload";
import { generateWebhookId, generateWebhookSecret, inSecretOverlap, webhookSecretLast4 } from "@/lib/notification-channels/webhook-sign";
import { CHANNEL_SUBSCRIPTION_COLUMNS, channelSubscriptionViews, type ChannelSubscriptionView } from "@/lib/notification-channels/subscription-view";
import { readOrgLocale } from "@/lib/org-locale";
import { readOrgSecret, writeOrgSecret } from "@/lib/org-secrets";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { zonedToday } from "@/lib/zoned-date";
import type { Json } from "@/types/database";

type Forbidden = { ok: false; error: "forbidden" };
const FORBIDDEN: Forbidden = { ok: false, error: "forbidden" };
const MAX_DISPLAY_NAME = 80;
const MAX_URL_LENGTH = 2000;
const DELIVERY_PAGE = 50;
const DELIVERY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** 테스트 줄을 틱이 먼저 집었을 때 그 결과를 기다리는 시간. */
const TEST_RESULT_WAIT_MS = 12_000;
const TEST_RESULT_POLL_MS = 500;

export type WebhookStatus = "draft" | "active" | "paused" | "paused_auto";
export type WebhookTestResult = { sent: boolean; responseCode: number | null; errorCode: string | null };
export type NotificationWebhookView = {
  id: string;
  displayName: string;
  status: WebhookStatus;
  urlHost: string;
  urlLast4: string;
  service: WebhookService | null;
  secretLast4: string | null;
  secretRotatedAt: string | null;
  includeBookingDetails: boolean;
  pausedReason: string | null;
  pausedAt: string | null;
  lastSuccessAt: string | null;
  failingSince: string | null;
  activatedAt: string | null;
  eventKeys: string[];
  /** Slack 채널과 같은 꼴 — 보낼 수 있는 사건만, 지워진 건물 id 는 빠져 있다. */
  subscriptions: ChannelSubscriptionView[];
  /** 회사 시간대의 오늘을 넣은 7일. 테스트 · 보내지 않음은 세지 않는다. 못 읽었으면 null(목록은 그대로 나온다). */
  recent7d: { total: number; failed: number } | null;
  /** 실제 사건 가운데 마지막으로 실패한 시도. 응답이 없었으면 responseCode 가 null 이고 errorCode 가 사유다. 없거나 못 읽었으면 null. */
  lastFailure: { responseCode: number | null; errorCode: string | null; at: string } | null;
};
export type WebhookDeliveryView = {
  id: string;
  eventKey: string;
  status: string;
  createdAt: string;
  sentAt: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  attempts: number;
  responseCode: number | null;
  errorCode: string | null;
  isResend: boolean;
};

async function sessionWith(capability: Capability): Promise<AppSession | null> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  if (!hasOrganizationContext(auth.session)) return null;
  if (!auth.session.capabilities.includes(capability)) return null;
  return auth.session;
}

/** 실패 기록 — 오류 이름만(주소 · 키 · 본문은 넣지 않는다). */
function logFailure(scope: string, error: unknown) {
  console.error(`[notification-webhooks] ${scope} failed`, { name: error instanceof Error ? error.name : "unknown" });
}

/** 활동 기록 — 등록된 알림 채널 종류를 쓰고 무엇을 했는지는 setting 으로 가른다. 주소 · 키 값은 넣지 않는다(호스트만). */
async function logWebhook(
  session: AppSession,
  action: "integration.channel_add" | "integration.channel_remove" | "integration.channel_event_update",
  hook: { id: string; label: string; urlHost: string },
  metadata: Record<string, string | boolean | null> = {},
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "integrations",
    action,
    targetType: "notification_channel",
    targetId: hook.id,
    targetLabel: hook.label,
    metadata: { provider: WEBHOOK_PROVIDER, host: hook.urlHost, ...metadata },
  });
}

/** 그 회사의 웹훅 한 줄 — 없으면 null(다른 회사 id · Slack 채널 id 는 여기서 걸린다). */
async function ownWebhook(organizationId: string, channelId: unknown) {
  if (!isUuid(channelId)) return null;
  const service = getSupabaseServiceClient();
  const [channel, hook] = await Promise.all([
    service
      .from("notification_channels")
      .select("id, provider_ref, display_name, include_booking_details")
      .eq("organization_id", organizationId)
      .eq("provider", WEBHOOK_PROVIDER)
      .eq("id", channelId)
      .maybeSingle(),
    service
      .from("notification_webhooks")
      .select("status, url_host, url_last4, service, secret_last4, secret_rotated_at, activated_at")
      .eq("organization_id", organizationId)
      .eq("channel_id", channelId)
      .maybeSingle(),
  ]);
  if (channel.error || hook.error) throw new Error("notification_webhook_read_failed");
  if (!channel.data || !hook.data) return null;
  return {
    id: channel.data.id,
    providerRef: channel.data.provider_ref,
    includeBookingDetails: channel.data.include_booking_details === true,
    label: channel.data.display_name ?? hook.data.url_host,
    status: hook.data.status as WebhookStatus,
    urlHost: hook.data.url_host,
    secretRotatedAt: hook.data.secret_rotated_at,
    service: hook.data.service,
    activatedAt: hook.data.activated_at,
  };
}

// 막힌 주소 · 이름 풀이 실패는 화면에 하나로 — 둘을 가르면 안쪽 주소가 있는지 알아낼 수 있다. DB 의 last_error(진단용)는 그대로 둔다.
const shownError = (code: string | null): string | null => (code === "blocked_address" || code === "dns_failed" ? "address_not_allowed" : code);
const testOf = (outcome: WebhookSendOutcome): WebhookTestResult => ({ sent: outcome.ok, responseCode: outcome.responseCode, errorCode: shownError(outcome.error) });

/**
 * 테스트 보내기 한 번 — 회사 단위 1분 5번(`RATE_LIMITS.webhook_test`). 저장된 웹훅 · 저장 전 주소(만들기 · 주소 바꾸기)가 같은 몫을 쓴다.
 * 세는 곳은 DB(`auth_attempts`)라 서버 인스턴스가 여럿이어도 같다. 제한기 DB 가 안 되면 통과한다(그 제한기의 공통 규칙).
 */
async function takeTestSlot(organizationId: string): Promise<boolean> {
  return (await takeRateLimit("webhook_test", { key: organizationId, ip: null })).allowed;
}

function checkCandidateUrl(raw: unknown): { ok: true; url: URL } | { ok: false; error: "invalid_url" | "not_https" } {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > MAX_URL_LENGTH) return { ok: false, error: "invalid_url" };
  const checked = checkWebhookUrl(raw);
  return checked.ok ? { ok: true, url: checked.url } : checked;
}

/** 후보 주소로 테스트 이벤트를 바로 보낸다(줄을 만들지 않는다). 내부망 · DNS 검사는 `postWebhook` 이 한다. */
async function sendCandidateTest(organizationId: string, url: URL, secret: string, includeBookingDetails: boolean): Promise<WebhookSendOutcome> {
  const org = await readOrgLocale(getSupabaseServiceClient(), organizationId);
  const body = buildWebhookTestBody({ occurredAt: new Date(), org, includeBookingDetails });
  return sendSignedWebhook({ url: url.href, secret, webhookId: generateWebhookId(), body });
}

type UrlFail = { ok: false; error: "invalid_url" | "not_https" | "address_not_allowed" | "rate_limited" } | { ok: false; error: "test_failed"; test: WebhookTestResult };

function candidateFailure(outcome: WebhookSendOutcome): UrlFail {
  if (outcome.error === "invalid_url" || outcome.error === "not_https") return { ok: false, error: outcome.error };
  // 「안쪽 주소라 막힘」과 「그런 이름이 없음」을 화면에서 가르면 안쪽 이름이 있는지 알아보는 데 쓰인다 — 하나로 돌려주고 기록에서만 가른다.
  if (outcome.error === "blocked_address" || outcome.error === "dns_failed") {
    console.warn("[notification-webhooks] candidate address rejected", { reason: outcome.error });
    return { ok: false, error: "address_not_allowed" };
  }
  return { ok: false, error: "test_failed", test: testOf(outcome) };
}

export async function loadNotificationWebhooks(): Promise<
  { ok: true; webhooks: NotificationWebhookView[]; limit: number; canManage: boolean } | Forbidden | { ok: false; error: "load_failed" }
> {
  const session = await sessionWith("integrations.read");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const service = getSupabaseServiceClient();
    const [channels, hooks, limit, stats, catalog] = await Promise.all([
      service
        .from("notification_channels")
        .select("id, display_name, include_booking_details, created_at")
        .eq("organization_id", organizationId)
        .eq("provider", WEBHOOK_PROVIDER)
        .order("created_at", { ascending: true }),
      service.from("notification_webhooks").select("*").eq("organization_id", organizationId),
      service.rpc("notification_webhook_max_per_org"),
      service.rpc("notification_webhook_recent_stats", { p_organization_id: organizationId }),
      getOrgBuildingCatalog(organizationId),
    ]);
    // 한도를 못 읽었는데 지금 개수를 한도처럼 돌려주면 화면이 「꽉 찼다」고 잘못 막는다.
    if (channels.error || hooks.error || limit.error || typeof limit.data !== "number") return { ok: false, error: "load_failed" };
    const ids = (channels.data ?? []).map((row) => row.id);
    const subs =
      ids.length > 0
        ? await service.from("notification_channel_subscriptions").select(CHANNEL_SUBSCRIPTION_COLUMNS).eq("organization_id", organizationId).in("channel_id", ids)
        : { data: [], error: null };
    if (subs.error) return { ok: false, error: "load_failed" };
    const subscriptions = channelSubscriptionViews(subs.data ?? [], (id) => catalog.byId.has(id));
    // 요약 숫자는 못 읽어도 목록을 막지 않는다 — 그 칸만 비운다.
    if (stats.error) console.error("[notification-webhooks] recent stats read failed", { code: stats.error.code ?? "unknown" });
    const statsByChannel = stats.error ? null : new Map((stats.data ?? []).map((row) => [row.channel_id, row]));
    const hookByChannel = new Map((hooks.data ?? []).map((row) => [row.channel_id, row]));
    const webhooks: NotificationWebhookView[] = [];
    for (const channel of channels.data ?? []) {
      const hook = hookByChannel.get(channel.id);
      if (!hook) continue;
      const stat = statsByChannel?.get(channel.id);
      webhooks.push({
        id: channel.id,
        displayName: channel.display_name ?? "",
        status: hook.status as WebhookStatus,
        urlHost: hook.url_host,
        urlLast4: hook.url_last4,
        service: hook.service === "zapier" || hook.service === "make" ? hook.service : null,
        secretLast4: hook.secret_last4,
        secretRotatedAt: hook.secret_rotated_at,
        includeBookingDetails: channel.include_booking_details === true,
        pausedReason: hook.paused_reason,
        pausedAt: hook.paused_at,
        lastSuccessAt: hook.last_success_at,
        failingSince: hook.failing_since,
        activatedAt: hook.activated_at,
        eventKeys: (subs.data ?? []).filter((sub) => sub.channel_id === channel.id).map((sub) => sub.event_key),
        subscriptions: subscriptions.get(channel.id) ?? [],
        recent7d: stat ? { total: Number(stat.total_7d), failed: Number(stat.failed_7d) } : null,
        lastFailure: stat?.last_failure_at
          ? { responseCode: stat.last_failure_code, errorCode: shownError(stat.last_failure_error), at: stat.last_failure_at }
          : null,
      });
    }
    return {
      ok: true,
      webhooks,
      limit: limit.data,
      canManage: session.capabilities.includes("integrations.manage"),
    };
  } catch (error) {
    logFailure("load", error);
    return { ok: false, error: "load_failed" };
  }
}

export async function createNotificationWebhook(input: {
  url: string;
  displayName?: string | null;
  includeBookingDetails?: boolean;
}): Promise<{ ok: true; id: string; secret: string; test: WebhookTestResult } | Forbidden | UrlFail | { ok: false; error: "invalid_name" | "limit" | "save_failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  const name = typeof input?.displayName === "string" ? input.displayName.trim() : "";
  if (name.length > MAX_DISPLAY_NAME) return { ok: false, error: "invalid_name" };
  const checked = checkCandidateUrl(input?.url);
  if (!checked.ok) return checked;
  const includeBookingDetails = input?.includeBookingDetails === true;
  try {
    const service = getSupabaseServiceClient();
    // 한도를 먼저 본다 — 넘는 회사가 바깥 주소로 테스트만 보내고 저장은 못 하는 일이 없게. 최종 판정은 DB(만들기 트리거 · 처음 켜기).
    // 한 번이라도 켠 웹훅만 센다 — 아직 켜지 않은 초안은 자리를 쓰지 않는다(DB 와 같은 셈).
    const [count, limit] = await Promise.all([
      service.from("notification_webhooks").select("channel_id", { count: "exact", head: true }).eq("organization_id", organizationId).not("activated_at", "is", null),
      service.rpc("notification_webhook_max_per_org"),
    ]);
    // 한도를 모르면 보내지 않는다 — 저장할 수 있는지 모르는 채로 바깥 주소에 테스트만 나가면 안 된다.
    if (count.error || limit.error || typeof limit.data !== "number") return { ok: false, error: "save_failed" };
    if ((count.count ?? 0) >= limit.data) return { ok: false, error: "limit" };
    if (!(await takeTestSlot(organizationId))) return { ok: false, error: "rate_limited" };

    const secret = generateWebhookSecret();
    const outcome = await sendCandidateTest(organizationId, checked.url, secret, includeBookingDetails);
    if (!outcome.ok) return candidateFailure(outcome);

    const parts = webhookUrlParts(checked.url);
    const created = await service.rpc("notification_webhook_create", {
      p_organization_id: organizationId,
      p_display_name: name || parts.host,
      p_url_host: parts.host,
      p_url_last4: parts.last4,
      p_secret_last4: webhookSecretLast4(secret),
      p_service: parts.service ?? undefined,
      p_include_booking_details: includeBookingDetails,
    });
    const row = created.data?.[0];
    if (created.error || !row) {
      if (created.error?.message?.includes("webhook_limit_reached")) return { ok: false, error: "limit" };
      console.error("[notification-webhooks] create failed", { code: created.error?.code ?? "unknown" });
      return { ok: false, error: "save_failed" };
    }
    const [urlSaved, secretSaved] = await Promise.all([
      writeOrgSecret(organizationId, webhookUrlPurpose(row.provider_ref), checked.url.href, session.user.id),
      writeOrgSecret(organizationId, webhookSecretPurpose(row.provider_ref), secret, session.user.id),
    ]);
    if (!urlSaved.ok || !secretSaved.ok) {
      // 반쯤 만들어진 웹훅을 남기지 않는다 — 채널을 지우면 웹훅 줄 · 비밀값 참조도 같이 지워진다.
      await service.from("notification_channels").delete().eq("organization_id", organizationId).eq("provider", WEBHOOK_PROVIDER).eq("id", row.channel_id);
      return { ok: false, error: "save_failed" };
    }
    // 활동 기록의 「추가」는 처음 켤 때 남긴다 — 켜지 않고 버린 초안은 기록에 나오지 않는다.
    return { ok: true, id: row.channel_id, secret, test: testOf(outcome) };
  } catch (error) {
    logFailure("create", error);
    return { ok: false, error: "save_failed" };
  }
}

type StatusFail = { ok: false; error: "not_found" | "save_failed" };

/** "limit" = 처음 켜는데 회사 한도가 찼다(DB 가 만들기와 같은 잠금 안에서 센다). */
async function setStatus(organizationId: string, channelId: string, status: "active" | "paused"): Promise<"ok" | "limit" | "failed"> {
  const res = await getSupabaseServiceClient().rpc("notification_webhook_set_status", {
    p_organization_id: organizationId,
    p_channel_id: channelId,
    p_status: status,
  });
  if (res.error) {
    console.error("[notification-webhooks] set status failed", { code: res.error.code ?? "unknown" });
    return "failed";
  }
  if (res.data === status) return "ok";
  return res.data === "limit" ? "limit" : "failed";
}

export async function activateNotificationWebhook(channelId: string): Promise<{ ok: true } | Forbidden | StatusFail | { ok: false; error: "test_required" | "limit" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    if (hook.status === "active") return { ok: true };
    if (hook.status === "paused_auto") return { ok: false, error: "test_required" };
    const changed = await setStatus(organizationId, hook.id, "active");
    if (changed !== "ok") return { ok: false, error: changed === "limit" ? "limit" : "save_failed" };
    if (hook.activatedAt) await logWebhook(session, "integration.channel_event_update", hook, { setting: "webhook_status", status: "active" });
    else await logWebhook(session, "integration.channel_add", hook, { service: hook.service });
    return { ok: true };
  } catch (error) {
    logFailure("activate", error);
    return { ok: false, error: "save_failed" };
  }
}

export async function pauseNotificationWebhook(channelId: string): Promise<{ ok: true } | Forbidden | StatusFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    // 아직 켠 적 없는 초안 · 이미 멈춘 것은 그대로 둔다(자동 중지의 이유 · 알림 표시를 지우지 않는다).
    if (hook.status !== "active") return { ok: true };
    if ((await setStatus(organizationId, hook.id, "paused")) !== "ok") return { ok: false, error: "save_failed" };
    await logWebhook(session, "integration.channel_event_update", hook, { setting: "webhook_status", status: "paused" });
    return { ok: true };
  } catch (error) {
    logFailure("pause", error);
    return { ok: false, error: "save_failed" };
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 줄 하나를 지금 보낸다(테스트 · 다시 보내기). 틱이 먼저 집었으면 그 결과를 잠깐 기다려 읽는다. null = 아직 끝나지 않음. */
async function sendDeliveryNow(organizationId: string, deliveryId: string): Promise<WebhookTestResult | null> {
  const service = getSupabaseServiceClient();
  const claimed = await service.rpc("notification_webhook_claim", { p_only: deliveryId, p_limit: 1 });
  const row = claimed.data?.[0];
  if (!claimed.error && row && row.organization_id === organizationId) {
    const outcome = await sendClaimedWebhook(row);
    // 사람이 누르고 기다리는 줄이다 — 주소 · 키를 못 읽었어도 조용히 미루지 않고 결과로 끝낸다.
    await finishWebhookDelivery(service, row, { ...outcome, defer: false });
    return testOf(outcome);
  }
  const until = Date.now() + TEST_RESULT_WAIT_MS;
  for (;;) {
    const read = await service
      .from("notification_webhook_deliveries")
      .select("status, last_response_code, last_error")
      .eq("organization_id", organizationId)
      .eq("id", deliveryId)
      .maybeSingle();
    if (read.error || !read.data) return null;
    if (read.data.status === "sent") return { sent: true, responseCode: read.data.last_response_code, errorCode: null };
    if (read.data.status === "failed" || read.data.status === "retry_wait" || read.data.status === "not_sent") {
      return { sent: false, responseCode: read.data.last_response_code, errorCode: shownError(read.data.last_error) };
    }
    if (Date.now() >= until) return null;
    await wait(TEST_RESULT_POLL_MS);
  }
}

type TestFail = { ok: false; error: "not_found" | "rate_limited" | "daily_limit" | "failed" };

/** 저장된 웹훅으로 테스트 이벤트 — 기록에 줄이 남는다. 초안 · 멈춘 웹훅에도 간다(테스트 줄은 DB 가 예외로 둔다). */
async function runSavedTest(organizationId: string, hook: { id: string; includeBookingDetails: boolean }): Promise<{ ok: true; test: WebhookTestResult } | TestFail> {
  const service = getSupabaseServiceClient();
  if (!(await takeTestSlot(organizationId))) return { ok: false, error: "rate_limited" };
  const org = await readOrgLocale(service, organizationId);
  const body = buildWebhookTestBody({ occurredAt: new Date(), org, includeBookingDetails: hook.includeBookingDetails });
  const queued = await service.rpc("notification_webhook_enqueue", {
    p_organization_id: organizationId,
    p_channel_id: hook.id,
    p_event_key: WEBHOOK_TEST_EVENT,
    p_dedupe_key: `test:${generateWebhookId()}`,
    p_payload: body as unknown as Json,
    p_test: true,
  });
  const row = queued.data?.[0];
  if (queued.error || !row) {
    console.error("[notification-webhooks] test enqueue failed", { code: queued.error?.code ?? "unknown" });
    return { ok: false, error: "failed" };
  }
  if (row.result === "daily_limit") return { ok: false, error: "daily_limit" };
  if (row.result === "unknown_channel") return { ok: false, error: "not_found" };
  if (!row.delivery_id) return { ok: false, error: "failed" };
  const test = await sendDeliveryNow(organizationId, row.delivery_id);
  return test ? { ok: true, test } : { ok: false, error: "failed" };
}

export async function sendNotificationWebhookTest(channelId: string): Promise<{ ok: true; test: WebhookTestResult } | Forbidden | TestFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    const result = await runSavedTest(organizationId, hook);
    if (result.ok) await logWebhook(session, "integration.channel_event_update", hook, { setting: "webhook_test", sent: result.test.sent });
    return result;
  } catch (error) {
    logFailure("test", error);
    return { ok: false, error: "failed" };
  }
}

/** 자동 중지 뒤 「테스트 후 재개」 — 테스트가 2xx 일 때만 다시 켠다. 실패하면 멈춘 그대로(resumed:false + 결과). */
export async function resumeNotificationWebhookAfterTest(
  channelId: string,
): Promise<{ ok: true; resumed: boolean; test: WebhookTestResult } | Forbidden | TestFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    const result = await runSavedTest(organizationId, hook);
    if (!result.ok) return result;
    if (!result.test.sent) return { ok: true, resumed: false, test: result.test };
    if (hook.status !== "active" && (await setStatus(organizationId, hook.id, "active")) !== "ok") return { ok: false, error: "failed" };
    await logWebhook(session, "integration.channel_event_update", hook, { setting: "webhook_status", status: "active", after_test: true });
    return { ok: true, resumed: true, test: result.test };
  } catch (error) {
    logFailure("resume", error);
    return { ok: false, error: "failed" };
  }
}

/**
 * 주소 바꾸기 — 새 주소로 테스트가 성공한 뒤에만 Vault 값을 바꾼다. 실패하면 지금 주소 그대로이고 상태도 건드리지 않는다
 * (켜져 있던 웹훅을 초안으로 돌리지 않는다).
 */
export async function changeNotificationWebhookUrl(
  channelId: string,
  url: string,
): Promise<{ ok: true; test: WebhookTestResult } | Forbidden | UrlFail | { ok: false; error: "not_found" | "save_failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  const checked = checkCandidateUrl(url);
  if (!checked.ok) return checked;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    const secret = await readOrgSecret(organizationId, webhookSecretPurpose(hook.providerRef));
    if (!secret) return { ok: false, error: "save_failed" };
    if (!(await takeTestSlot(organizationId))) return { ok: false, error: "rate_limited" };
    const outcome = await sendCandidateTest(organizationId, checked.url, secret, hook.includeBookingDetails);
    if (!outcome.ok) return candidateFailure(outcome);

    const saved = await writeOrgSecret(organizationId, webhookUrlPurpose(hook.providerRef), checked.url.href, session.user.id);
    if (!saved.ok) return { ok: false, error: "save_failed" };
    const parts = webhookUrlParts(checked.url);
    // 실패 표시도 비운다 — 예전 주소의 실패가 새 주소의 「3일째 실패 → 자동 중지」로 이어지지 않게(새 주소는 방금 2xx 를 줬다).
    const display = () =>
      getSupabaseServiceClient()
        .from("notification_webhooks")
        .update({ url_host: parts.host, url_last4: parts.last4, service: parts.service, failing_since: null })
        .eq("organization_id", organizationId)
        .eq("channel_id", hook.id);
    let updated = await display();
    if (updated.error) updated = await display();
    // 주소는 이미 바뀌었다(보내기는 새 주소로 간다) — 화면용 칸만 못 고친 것이라 실패로 돌리지 않고 기록만 남긴다.
    if (updated.error) console.error("[notification-webhooks] url display update failed", { code: updated.error.code ?? "unknown" });
    await logWebhook(session, "integration.channel_event_update", { ...hook, urlHost: parts.host }, { setting: "webhook_url", previous_host: hook.urlHost });
    return { ok: true, test: testOf(outcome) };
  } catch (error) {
    logFailure("change url", error);
    return { ok: false, error: "save_failed" };
  }
}

/**
 * 서명 키 바꾸기 — 지금 키를 예전 키 자리로 옮기고 새 키를 쓴다. 24시간은 두 서명을 같이 보낸다. 새 키는 이때만 돌려준다.
 *
 * 순서가 계약이다: ① 예전 키 자리에 지금 키 → ② 겹침 시각 → ③ 새 키 → ④ 끝 4자. 어디서 끊겨도 받는 쪽 검증이 깨지지 않는다 —
 * ①·② 뒤에 끊기면 두 자리가 같은 키라 서명은 그대로 맞고, ③ 뒤에 끊기면 새 키 + 예전 키 두 서명이 이미 나간다(화면의 끝 4자만 예전 값).
 * 새 키를 먼저 쓰고 겹침 시각을 못 적으면 예전 서명 없이 새 키만 나가 받는 쪽이 전부 거절한다.
 *
 * 겹침 중(바꾼 지 24시간 안)에 또 바꾸면 예전 키 자리를 덮어써 처음 키의 서명이 바로 빠진다 — `confirmOverlap` 없이는 `overlap_active`.
 */
export async function rotateNotificationWebhookSecret(
  channelId: string,
  options?: { confirmOverlap?: boolean },
): Promise<{ ok: true; secret: string; secretLast4: string } | Forbidden | { ok: false; error: "not_found" | "save_failed" | "overlap_active" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    if (inSecretOverlap(hook.secretRotatedAt, Date.now()) && options?.confirmOverlap !== true) return { ok: false, error: "overlap_active" };
    const service = getSupabaseServiceClient();
    const mark = (patch: { secret_rotated_at: string } | { secret_last4: string }) =>
      service.from("notification_webhooks").update(patch).eq("organization_id", organizationId).eq("channel_id", hook.id);

    const current = await readOrgSecret(organizationId, webhookSecretPurpose(hook.providerRef));
    if (current) {
      const kept = await writeOrgSecret(organizationId, webhookPreviousSecretPurpose(hook.providerRef), current, session.user.id);
      if (!kept.ok) return { ok: false, error: "save_failed" };
      const overlap = await mark({ secret_rotated_at: new Date().toISOString() });
      if (overlap.error) {
        console.error("[notification-webhooks] rotate overlap mark failed", { code: overlap.error.code ?? "unknown" });
        return { ok: false, error: "save_failed" };
      }
    }
    const secret = generateWebhookSecret();
    const saved = await writeOrgSecret(organizationId, webhookSecretPurpose(hook.providerRef), secret, session.user.id);
    if (!saved.ok) return { ok: false, error: "save_failed" };
    const secretLast4 = webhookSecretLast4(secret);
    let shown = await mark({ secret_last4: secretLast4 });
    if (shown.error) shown = await mark({ secret_last4: secretLast4 });
    // 새 키는 이미 쓰이고 지금 돌려주지 않으면 다시 볼 수 없다 — 화면용 끝 4자만 못 고친 것이라 실패로 돌리지 않고 기록만 남긴다.
    if (shown.error) console.error("[notification-webhooks] rotate last4 update failed", { code: shown.error.code ?? "unknown" });
    await logWebhook(session, "integration.channel_event_update", hook, { setting: "webhook_secret" });
    return { ok: true, secret, secretLast4 };
  } catch (error) {
    logFailure("rotate secret", error);
    return { ok: false, error: "save_failed" };
  }
}

export async function removeNotificationWebhook(channelId: string): Promise<{ ok: true } | Forbidden | StatusFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, channelId);
    if (!hook) return { ok: false, error: "not_found" };
    // 채널 줄을 지우면 웹훅 줄 · 기록은 FK 로, 비밀값(주소 · 서명 키)은 삭제 트리거로 같이 지워진다.
    const res = await getSupabaseServiceClient()
      .from("notification_channels")
      .delete()
      .eq("organization_id", organizationId)
      .eq("provider", WEBHOOK_PROVIDER)
      .eq("id", hook.id);
    if (res.error) {
      console.error("[notification-webhooks] remove failed", { code: res.error.code ?? "unknown" });
      return { ok: false, error: "save_failed" };
    }
    // 한 번도 켜지 않은 초안은 「추가」 기록이 없으니 「삭제」도 남기지 않는다.
    if (hook.activatedAt) await logWebhook(session, "integration.channel_remove", hook);
    return { ok: true };
  } catch (error) {
    logFailure("remove", error);
    return { ok: false, error: "save_failed" };
  }
}

export type WebhookDeliveryCursor = { createdAt: string; id: string };
// DB 가 준 시각 글자 그대로만 받는다(마이크로초까지 같아야 「같은 시각」 비교가 맞는다) — 필터 문장에 끼워 넣으므로 꼴을 좁게 본다.
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function cursorOf(value: unknown): WebhookDeliveryCursor | null {
  if (!value || typeof value !== "object") return null;
  const { createdAt, id } = value as Partial<WebhookDeliveryCursor>;
  return typeof createdAt === "string" && CURSOR_TIME.test(createdAt) && isUuid(id) ? { createdAt, id } : null;
}

export async function listNotificationWebhookDeliveries(input: {
  channelId: string;
  filter?: "all" | "failed";
  /** 이 줄보다 오래된 줄부터(더 보기) — 앞 장이 돌려준 `nextCursor` 그대로. 시각만으로 자르면 같은 시각의 줄이 빠진다. */
  before?: WebhookDeliveryCursor | null;
}): Promise<
  | {
      ok: true;
      deliveries: WebhookDeliveryView[];
      hasMore: boolean;
      nextCursor: WebhookDeliveryCursor | null;
      rejectedToday: number;
      /** 「실패」 필터의 줄 수 — 목록과 같은 조건(30일 · failed, 테스트 포함)으로 센다. 못 읽었으면 null. */
      failedCount: number | null;
    }
  | Forbidden
  | { ok: false; error: "not_found" | "load_failed" }
> {
  const session = await sessionWith("integrations.read");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const hook = await ownWebhook(organizationId, input?.channelId);
    if (!hook) return { ok: false, error: "not_found" };
    const service = getSupabaseServiceClient();
    const since = new Date(Date.now() - DELIVERY_WINDOW_MS).toISOString();
    const failedCount = service
      .from("notification_webhook_deliveries")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("channel_id", hook.id)
      .gte("created_at", since)
      .eq("status", "failed");
    let query = service
      .from("notification_webhook_deliveries")
      .select("id, event_key, status, created_at, sent_at, last_attempt_at, next_attempt_at, attempts, last_response_code, last_error, is_resend")
      .eq("organization_id", organizationId)
      .eq("channel_id", hook.id)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(DELIVERY_PAGE + 1);
    if (input?.filter === "failed") query = query.eq("status", "failed");
    const cursor = cursorOf(input?.before);
    if (cursor) query = query.or(`created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`);
    const [rows, org, failed] = await Promise.all([query, readOrgLocale(service, organizationId), failedCount]);
    if (rows.error) return { ok: false, error: "load_failed" };
    if (failed.error) console.error("[notification-webhooks] failed count read failed", { code: failed.error.code ?? "unknown" });
    const counts = await service
      .from("notification_webhook_daily_counts")
      .select("rejected_count")
      .eq("organization_id", organizationId)
      .eq("local_day", zonedToday(org.timezone))
      .maybeSingle();
    const list = rows.data ?? [];
    const hasMore = list.length > DELIVERY_PAGE;
    const last = hasMore ? list[DELIVERY_PAGE - 1] : null;
    return {
      ok: true,
      deliveries: list.slice(0, DELIVERY_PAGE).map((row) => ({
        id: row.id,
        eventKey: row.event_key,
        status: row.status,
        createdAt: row.created_at,
        sentAt: row.sent_at,
        lastAttemptAt: row.last_attempt_at,
        nextAttemptAt: row.status === "retry_wait" ? row.next_attempt_at : null,
        attempts: row.attempts,
        responseCode: row.last_response_code,
        errorCode: shownError(row.last_error),
        isResend: row.is_resend,
      })),
      hasMore,
      nextCursor: last ? { createdAt: last.created_at, id: last.id } : null,
      rejectedToday: counts.error ? 0 : (counts.data?.rejected_count ?? 0),
      failedCount: failed.error || typeof failed.count !== "number" ? null : failed.count,
    };
  } catch (error) {
    logFailure("deliveries", error);
    return { ok: false, error: "load_failed" };
  }
}

/** 다시 보내기 — 새 줄을 만들고 바로 보낸다. test 가 null 이면 줄은 들어갔고 결과는 기록에서 본다. */
export async function resendNotificationWebhookDelivery(
  deliveryId: string,
): Promise<
  | { ok: true; deliveryId: string; test: WebhookTestResult | null }
  | Forbidden
  | { ok: false; error: "not_found" | "still_open" | "webhook_not_active" | "daily_limit" | "failed" }
> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  if (!isUuid(deliveryId)) return { ok: false, error: "not_found" };
  try {
    const service = getSupabaseServiceClient();
    const origin = await service
      .from("notification_webhook_deliveries")
      .select("channel_id, event_key")
      .eq("organization_id", organizationId)
      .eq("id", deliveryId)
      .maybeSingle();
    if (origin.error) return { ok: false, error: "failed" };
    if (!origin.data) return { ok: false, error: "not_found" };
    const hook = await ownWebhook(organizationId, origin.data.channel_id);
    if (!hook) return { ok: false, error: "not_found" };
    const res = await service.rpc("notification_webhook_resend", { p_organization_id: organizationId, p_delivery_id: deliveryId });
    const row = res.data?.[0];
    if (res.error || !row) {
      console.error("[notification-webhooks] resend failed", { code: res.error?.code ?? "unknown" });
      return { ok: false, error: "failed" };
    }
    if (row.result === "not_found" || row.result === "still_open" || row.result === "webhook_not_active" || row.result === "daily_limit") {
      return { ok: false, error: row.result };
    }
    if (row.result !== "queued" || !row.delivery_id) return { ok: false, error: "failed" };
    const test = await sendDeliveryNow(organizationId, row.delivery_id);
    await logWebhook(session, "integration.channel_event_update", hook, { setting: "webhook_resend", event: origin.data.event_key });
    return { ok: true, deliveryId: row.delivery_id, test };
  } catch (error) {
    logFailure("resend", error);
    return { ok: false, error: "failed" };
  }
}
