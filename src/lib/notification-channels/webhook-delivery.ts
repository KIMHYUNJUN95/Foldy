import "server-only";

/**
 * 웹훅 대기열 처리(0-I D · 56b §4) — `/api/cron/webhooks` 와 「테스트 보내기 · 지금 다시 보내기」 액션이 같이 쓴다.
 *
 * - 줄은 DB 가 임대한다(`notification_webhook_claim`) — 회사 → 웹훅 순서로 돌아가며. 결과는 줄마다 `notification_webhook_finish`
 *   (응답 코드 · 짧은 오류 코드 · `retry-after` 초). 다시 시도 일정 · 자동 중지(410 · 3일 실패) 판정은 DB 한 곳이다.
 * - 작업자 방식: 묶음을 다 기다리지 않는다. 웹훅(주소) 하나에 동시에 `perWebhook` 건, 전체 `concurrency` 건.
 *   느린 주소는 자기 자리 두 개만 붙잡고, 그동안 다른 웹훅의 줄은 계속 집어 보낸다.
 * - 보내기 직전에 본문을 **지금의** 「예약 정보 포함」 설정으로 다시 거른다(`stripBookingDetails`) — claim 이 준 값.
 *   집은 뒤 메모리에서 기다린 줄은 시작할 때 DB 에 한 번 더 묻는다(`notification_webhook_recheck`) — 그사이 멈춘 웹훅이면
 *   보내지 않고 닫고, 「예약 정보 포함」은 그때 값으로 거른다.
 * - 주소 · 서명 키를 읽다 오류가 나면 보낸 것으로 치지 않는다 — 시도 수를 쓰지 않고 잠시 미룬다(`notification_webhook_defer`).
 * - 주소 · 서명 키는 Vault 에서 보낼 때 읽는다. 로그에는 채널 id · 상태 코드 · 오류 코드만 — 주소 · 본문 · 키는 남기지 않는다.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { postWebhook, WEBHOOK_POST_TIMEOUT_MS, type WebhookPostDeps, type WebhookPostResult } from "@/lib/net/webhook-post";
import { stripBookingDetails, WEBHOOK_MAX_BODY_BYTES } from "@/lib/notification-channels/webhook-payload";
import { inSecretOverlap, isWebhookId, isWebhookSecret, webhookHeaders } from "@/lib/notification-channels/webhook-sign";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

export type ClaimedWebhookDelivery = Database["public"]["Functions"]["notification_webhook_claim"]["Returns"][number];

export const webhookUrlPurpose = (providerRef: string) => `webhook.url.${providerRef}`;
export const webhookSecretPurpose = (providerRef: string) => `webhook.secret.${providerRef}`;
export const webhookPreviousSecretPurpose = (providerRef: string) => `webhook.secret_prev.${providerRef}`;

export type WebhookSecrets = { url: string | null; secret: string | null; previousSecret: string | null };

export type WebhookDeliveryDeps = {
  post?: WebhookPostDeps;
  /** 시험용 — 기본은 Vault(`read_org_secret`). */
  readSecrets?: (organizationId: string, providerRef: string, withPrevious: boolean) => Promise<WebhookSecrets>;
  now?: () => number;
};

/** 읽기 오류는 던진다 — 「값이 없다」(null)와 「못 읽었다」를 가른다(못 읽은 것을 주소 없음으로 적으면 시도 수만 쓴다). */
async function readSecretOrThrow(organizationId: string, purpose: string): Promise<string | null> {
  const { data, error } = await getSupabaseServiceClient().rpc("read_org_secret", { p_organization_id: organizationId, p_purpose: purpose });
  if (error) throw new Error("secret_read_failed");
  return typeof data === "string" && data.length > 0 ? data : null;
}

async function readSecretsFromVault(organizationId: string, providerRef: string, withPrevious: boolean): Promise<WebhookSecrets> {
  const [url, secret, previousSecret] = await Promise.all([
    readSecretOrThrow(organizationId, webhookUrlPurpose(providerRef)),
    readSecretOrThrow(organizationId, webhookSecretPurpose(providerRef)),
    withPrevious ? readSecretOrThrow(organizationId, webhookPreviousSecretPurpose(providerRef)) : Promise.resolve(null),
  ]);
  return { url, secret, previousSecret };
}

export type WebhookSendOutcome = {
  ok: boolean;
  responseCode: number | null;
  error: string | null;
  retryAfterSeconds: number | null;
  /** 보내 보지도 못했다(주소 · 서명 키 읽기 오류) — 시도 수를 쓰지 않고 미룬다. */
  defer?: boolean;
};

/** 읽기 오류로 미룬 줄을 다시 집기까지. */
export const WEBHOOK_DEFER_SECONDS = 60;

function outcomeOf(result: WebhookPostResult): WebhookSendOutcome {
  if (result.ok) return { ok: true, responseCode: result.status, error: null, retryAfterSeconds: null };
  return { ok: false, responseCode: result.status, error: result.error, retryAfterSeconds: result.retryAfterSeconds };
}

const failed = (error: string): WebhookSendOutcome => ({ ok: false, responseCode: null, error, retryAfterSeconds: null });

/** 본문 하나를 주소 하나로 — 서명해서 보낸다. 저장 전 시험(후보 주소 · 새 키)도 이 함수다. */
export async function sendSignedWebhook(
  input: { url: string; secret: string; previousSecret?: string | null; webhookId: string; body: unknown },
  deps: WebhookDeliveryDeps = {},
): Promise<WebhookSendOutcome> {
  if (!isWebhookSecret(input.secret)) return failed("secret_missing");
  if (!isWebhookId(input.webhookId)) return failed("invalid_payload");
  const body = JSON.stringify(input.body);
  if (Buffer.byteLength(body) > WEBHOOK_MAX_BODY_BYTES) return failed("payload_too_large");
  const headers = webhookHeaders({
    id: input.webhookId,
    body,
    secret: input.secret,
    previousSecret: input.previousSecret,
    nowMs: (deps.now ?? Date.now)(),
  });
  return outcomeOf(await postWebhook(input.url, { body, headers }, deps.post));
}

/** 임대한 줄 하나 보내기 — 던지지 않는다. */
export async function sendClaimedWebhook(
  row: ClaimedWebhookDelivery,
  deps: WebhookDeliveryDeps = {},
  secretsCache?: Map<string, Promise<WebhookSecrets>>,
): Promise<WebhookSendOutcome> {
  try {
    const body = stripBookingDetails(row.payload, row.include_booking_details === true);
    if (!body) return failed("invalid_payload");
    const withPrevious = inSecretOverlap(row.secret_rotated_at, (deps.now ?? Date.now)());
    const key = `${row.organization_id}:${row.provider_ref}:${withPrevious ? 1 : 0}`;
    let pending = secretsCache?.get(key);
    if (!pending) {
      pending = (deps.readSecrets ?? readSecretsFromVault)(row.organization_id, row.provider_ref, withPrevious);
      secretsCache?.set(key, pending);
      pending.catch(() => secretsCache?.delete(key));
    }
    let secrets: WebhookSecrets;
    try {
      secrets = await pending;
    } catch {
      // 오류는 캐시하지 않는다(위 catch 가 지운다) — 같은 웹훅의 다음 줄은 다시 읽는다.
      return { ...failed("secrets_unavailable"), defer: true };
    }
    if (!secrets.url) return failed("url_missing");
    if (!secrets.secret) return failed("secret_missing");
    return await sendSignedWebhook(
      { url: secrets.url, secret: secrets.secret, previousSecret: secrets.previousSecret, webhookId: row.webhook_id, body },
      deps,
    );
  } catch {
    return failed("send_threw");
  }
}

export type WebhookFinishResult = "sent" | "retry_wait" | "failed" | "stale" | "deferred" | "finish_failed";

/** 결과 적기 — 실패하면 한 번 더(적지 못하면 임대가 끝난 뒤 같은 줄이 다시 나간다). */
export async function finishWebhookDelivery(service: Service, row: ClaimedWebhookDelivery, outcome: WebhookSendOutcome): Promise<WebhookFinishResult> {
  if (outcome.defer) {
    const deferred = await service.rpc("notification_webhook_defer", { p_id: row.id, p_lease_token: row.lease_token, p_delay_seconds: WEBHOOK_DEFER_SECONDS });
    if (deferred.error) {
      console.error("[webhooks] defer failed", { channelId: row.channel_id, code: deferred.error.code ?? "unknown" });
      return "finish_failed";
    }
    return deferred.data === "deferred" ? "deferred" : "stale";
  }
  const call = () =>
    service.rpc("notification_webhook_finish", {
      p_id: row.id,
      p_lease_token: row.lease_token,
      p_response_code: outcome.responseCode ?? undefined,
      p_error: outcome.ok ? undefined : (outcome.error ?? "unknown").slice(0, 80),
      p_retry_after_seconds: outcome.retryAfterSeconds ?? undefined,
    });
  let res = await call();
  if (res.error) res = await call();
  if (res.error) {
    console.error("[webhooks] finish failed after retry", { channelId: row.channel_id, code: res.error.code ?? "unknown" });
    return "finish_failed";
  }
  const value = res.data;
  return value === "sent" || value === "retry_wait" || value === "failed" || value === "stale" ? value : "finish_failed";
}

export const WEBHOOK_WORKERS = { concurrency: 10, perWebhook: 2 } as const;
/** 보내기 하나를 시작해도 되는 남은 시간 — 시간 제한 10초 + 결과 적기 몫. */
export const WEBHOOK_SEND_BUDGET_MS = WEBHOOK_POST_TIMEOUT_MS + 2_000;

export type WebhookQueueSummary = {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  stale: number;
  /** 기다리는 사이 웹훅이 멈춰 보내지 않고 닫은 줄. */
  closed: number;
  /** 주소 · 서명 키를 못 읽어 시도 수를 쓰지 않고 미룬 줄. */
  postponed: number;
  /** 집었지만 시간이 모자라 보내지 못한 줄 — 임대가 끝나면 다음 틱이 다시 집는다. */
  unsent: number;
  deferred: boolean;
};

export type WebhookQueueOptions = {
  deadline: number;
  clock?: () => number;
  concurrency?: number;
  perWebhook?: number;
  sendBudgetMs?: number;
  deps?: WebhookDeliveryDeps;
  /** 시험용 — 줄 하나가 끝날 때마다(순서 확인). */
  onFinished?: (row: ClaimedWebhookDelivery, result: WebhookFinishResult) => void;
};

/**
 * 크론 한 번 — 시간이 남는 동안 집고 보낸다.
 *
 * 집기는 「지금 바로 시작할 자리」가 있을 때만 한다. DB 는 보내는 중인 웹훅의 줄을 그 웹훅 몫에서 빼고 주므로(느린 주소는 자기
 * 자리 두 개만), 집은 줄은 바로 시작된다 — 집을 때 시도 수가 올라가므로 보내지도 못할 줄을 쌓지 않는다.
 * 집은 것이 없는데 보내는 중인 줄이 있으면 하나가 끝나기를 기다렸다 다시 집는다(느린 웹훅의 밀린 줄 · 빠른 웹훅의 다음 줄).
 */
export async function runWebhookQueue(service: Service, options: WebhookQueueOptions): Promise<WebhookQueueSummary> {
  const clock = options.clock ?? Date.now;
  const concurrency = options.concurrency ?? WEBHOOK_WORKERS.concurrency;
  const perWebhook = options.perWebhook ?? WEBHOOK_WORKERS.perWebhook;
  const sendBudget = options.sendBudgetMs ?? WEBHOOK_SEND_BUDGET_MS;
  const hasTime = () => options.deadline - clock() >= sendBudget;
  const summary: WebhookQueueSummary = { claimed: 0, sent: 0, retried: 0, failed: 0, stale: 0, closed: 0, postponed: 0, unsent: 0, deferred: false };
  const secretsCache = new Map<string, Promise<WebhookSecrets>>();

  const waiting = new Map<string, ClaimedWebhookDelivery[]>();
  const activeByChannel = new Map<string, number>();
  const running = new Set<Promise<void>>();
  let drained = false;
  let waitForCompletion = false;

  const waitingCount = () => [...waiting.values()].reduce((sum, list) => sum + list.length, 0);

  /** 방금 집어 바로 시작하는 줄 — claim 이 막 확인한 값이라 다시 묻지 않는다. 기다렸다 시작하는 줄만 다시 묻는다. */
  const fresh = new Set<string>();

  const run = async (claimed: ClaimedWebhookDelivery) => {
    let row = claimed;
    if (!fresh.delete(claimed.id)) {
      const check = await service.rpc("notification_webhook_recheck", { p_id: claimed.id, p_lease_token: claimed.lease_token });
      const state = check.data?.[0];
      if (check.error || !state) {
        // 못 물어봤으면 claim 때 값으로 보낸다(사건을 잃지 않는다) — 그 값도 집을 때의 DB 값이다.
        console.error("[webhooks] recheck failed", { channelId: claimed.channel_id, code: check.error?.code ?? "unknown" });
      } else if (state.state === "closed") {
        summary.closed += 1;
        return;
      } else if (state.state === "stale") {
        summary.stale += 1;
        return;
      } else {
        row = { ...claimed, include_booking_details: state.include_booking_details === true };
      }
    }
    const outcome = await sendClaimedWebhook(row, options.deps, secretsCache);
    const result = await finishWebhookDelivery(service, row, outcome);
    if (result === "sent") summary.sent += 1;
    else if (result === "retry_wait") summary.retried += 1;
    else if (result === "failed") summary.failed += 1;
    else if (result === "stale") summary.stale += 1;
    else if (result === "deferred") summary.postponed += 1;
    if (!outcome.ok) console.warn("[webhooks] delivery failed", { channelId: row.channel_id, status: outcome.responseCode, code: outcome.error });
    options.onFinished?.(row, result);
  };

  /** 자리가 있는 웹훅의 기다리는 줄을 시작한다. 시작한 수. */
  const pump = (): number => {
    let started = 0;
    if (!hasTime()) return 0;
    // 웹훅마다 한 줄씩 돌아가며 — 한 웹훅의 줄이 자리를 먼저 다 쓰지 않게.
    for (let progressed = true; progressed && running.size < concurrency; ) {
      progressed = false;
      for (const [channelId, list] of [...waiting]) {
        if (running.size >= concurrency) break;
        const active = activeByChannel.get(channelId) ?? 0;
        if (list.length === 0 || active >= perWebhook) continue;
        const row = list.shift()!;
        if (list.length === 0) waiting.delete(channelId);
        activeByChannel.set(channelId, active + 1);
        const task: Promise<void> = run(row)
          .catch(() => undefined)
          .finally(() => {
            running.delete(task);
            activeByChannel.set(channelId, (activeByChannel.get(channelId) ?? 1) - 1);
            waitForCompletion = false;
          });
        running.add(task);
        started += 1;
        progressed = true;
      }
    }
    return started;
  };

  for (;;) {
    pump();
    const free = concurrency - running.size - waitingCount();
    if (!drained && !waitForCompletion && free > 0 && hasTime()) {
      const claimed = await service.rpc("notification_webhook_claim", { p_limit: free, p_per_webhook: perWebhook });
      if (claimed.error) {
        console.error("[webhooks] claim failed", { code: claimed.error.code ?? "unknown" });
        drained = true;
      } else {
        const rows = claimed.data ?? [];
        summary.claimed += rows.length;
        // 빈 결과가 「다 끝났다」는 아니다 — 보내는 중인 웹훅의 줄은 자리가 날 때까지 DB 가 주지 않는다. 하나가 끝나면 다시 집는다.
        if (rows.length === 0) {
          if (running.size === 0) drained = true;
          else waitForCompletion = true;
        }
        for (const row of rows) {
          fresh.add(row.id);
          const list = waiting.get(row.channel_id) ?? [];
          list.push(row);
          waiting.set(row.channel_id, list);
        }
        const started = rows.length > 0 ? pump() : 0;
        fresh.clear();
        if (rows.length > 0 && started === 0) waitForCompletion = true;
        continue;
      }
    }
    if (running.size === 0) break;
    await Promise.race(running);
  }

  summary.unsent = waitingCount();
  summary.deferred = summary.unsent > 0 || (!drained && !hasTime());
  return summary;
}

// ── 자동 중지 알림 ───────────────────────────────────────────────────────────

export type WebhookPauseNotice = Database["public"]["Functions"]["notification_webhook_pending_pause_notices"]["Returns"][number];

/**
 * 자동으로 멈춘 웹훅(410 · 3일 실패)을 연결 관리 권한자에게 앱 알림으로 — 저장에 **성공한 뒤에만** 알렸다고 표시한다.
 * 실패하면 표시하지 않아 다음 틱이 다시 집는다. `paused_at` 은 받은 글자 그대로 돌려준다(Date 를 거치면 마이크로초가 잘려 맞지 않는다).
 * `notify` = 앱 알림 저장(true = 저장됨 또는 회사가 그 알림을 꺼 둠, false = 저장 실패).
 */
export async function runWebhookPauseNotices(
  service: Service,
  notify: (notice: WebhookPauseNotice) => Promise<boolean>,
  limit = 50,
): Promise<{ pending: number; notified: number; failed: number }> {
  const pending = await service.rpc("notification_webhook_pending_pause_notices", { p_limit: limit });
  if (pending.error) {
    console.error("[webhooks] pause notices read failed", { code: pending.error.code ?? "unknown" });
    return { pending: 0, notified: 0, failed: 0 };
  }
  let notified = 0;
  let failedCount = 0;
  for (const notice of pending.data ?? []) {
    let saved = false;
    try {
      saved = await notify(notice);
    } catch {
      saved = false;
    }
    if (!saved) {
      failedCount += 1;
      console.error("[webhooks] pause notice not saved", { channelId: notice.channel_id });
      continue;
    }
    const marked = await service.rpc("notification_webhook_mark_pause_notified", {
      p_organization_id: notice.organization_id,
      p_channel_id: notice.channel_id,
      p_paused_at: notice.paused_at,
    });
    if (marked.error) console.error("[webhooks] pause notice mark failed", { channelId: notice.channel_id, code: marked.error.code ?? "unknown" });
    else if (marked.data === true) notified += 1;
  }
  return { pending: (pending.data ?? []).length, notified, failed: failedCount };
}
