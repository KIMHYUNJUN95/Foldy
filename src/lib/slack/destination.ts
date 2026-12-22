// 회사별 Slack 받는 곳 고르기 · 보내기 · 결과 기록(서버 전용).
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」 · 17-multi-tenant-foundation.md §2-2.
//
// 고르는 순서(한 곳만 고른다 — 실패해도 다음 경로로 다시 보내지 않는다):
//   1. 봇 — slack/workspace 연결이 connected · oauth, 자리(target) 줄이 켜짐 + channel_id, 자리 상태가
//      채널 문제(not_in_channel · channel_not_found · archived)가 아니고, 봇 토큰 비밀이 있을 때 → chat.postMessage
//   2. 회사 웹훅 비밀 `slack.webhook.<target>`
//   3. env 웹훅 — **기본 회사(PLATFORM_HOME)만**. 다른 회사는 env 를 절대 타지 않는다.
//   4. 없음 → null (보내기 결과 not_configured)
//
//   * DB · RPC 읽기 오류(마이그레이션 운영 적용 전 포함)는 「없음」으로 보고 다음 단계로 — 기본 회사는 env 로 계속 간다.
//   * 결과 기록(last_success_at · last_error_at · last_error_code · 상태)은 보낸 뒤 따로 — 실패해도 보내기 결과는 그대로.
//   * env 경로는 DB 에 쓰지 않는다. 회사 웹훅은 있는 자리 줄에 시각 · 코드만(상태는 그대로).
//   * 토큰 · 웹훅 주소는 돌려주는 결과 · 로그에 넣지 않는다.

import "server-only";

import { AUTOMATION_JOB_KEYS } from "@/lib/automation/jobs";
import { isSlackChannelSlot, isSlackTarget, type SlackTargetStatus } from "@/lib/org-integration-rules";
import { listOrgSecretLast4, readOrgSecret } from "@/lib/org-secrets";
import { isPlatformHomeOrganization } from "@/lib/platform-home";
import { slackErrorEffect } from "@/lib/slack/errors";
import { postSlackWebhook } from "@/lib/slack/webhook";
import { callSlackApi } from "@/lib/slack/web-api";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleIntegrationDisconnectedNotification } from "@/lib/notifications/sources/integrations";

export const SLACK_BOT_TOKEN_PURPOSE = "slack.bot_token";
export const slackWebhookPurpose = (target: string) => `slack.webhook.${target}`;

/** 봇을 건너뛰는 자리 상태 — 채널이 없어졌거나 봇이 빠짐. 다시 확인 · 채널 다시 고르기로 풀린다. */
export const SLACK_DEAD_TARGET_STATUSES: ReadonlySet<SlackTargetStatus> = new Set(["not_in_channel", "channel_not_found", "archived"]);

export type SlackDestination =
  | { kind: "bot"; integrationId: string; channelId: string; token: string }
  | { kind: "webhook"; source: "secret" | "env"; url: string };

export type SlackSendVia = "bot" | "webhook" | "env";
export type SlackMessageResult = { ok: true; via: SlackSendVia } | { ok: false; reason: string };

type IntegrationRow = { id: string; status: string; method: string };
type TargetRow = { target: string; channel_id: string | null; channel_name?: string | null; enabled: boolean; status: SlackTargetStatus };

const ENV_AUTOMATION_PATTERN = /^SLACK_AUTOMATION_([A-Z0-9_]{1,40})_WEBHOOK_URL$/;

/** 자리 → env 웹훅 이름. 잘못된 자리는 null. */
export function slackEnvWebhookName(target: string): string | null {
  if (!isSlackTarget(target)) return null;
  if (target === "daily_report") return "SLACK_DAILY_REPORT_WEBHOOK_URL";
  if (target === "ops_alert") return "SLACK_OPS_ALERT_WEBHOOK_URL";
  return `SLACK_AUTOMATION_${target.slice("automation.".length).toUpperCase()}_WEBHOOK_URL`;
}

function usableOrganization(organizationId: string | null | undefined): organizationId is string {
  return Boolean(organizationId);
}

/** 살아 있는 Slack 워크스페이스 연결 줄(봇으로 쓸 수 있을 때만). 읽기 오류는 null. */
async function loadBotIntegration(organizationId: string): Promise<IntegrationRow | null> {
  try {
    const { data, error } = await getSupabaseServiceClient()
      .from("organization_integrations")
      .select("id, status, method")
      .eq("organization_id", organizationId)
      .eq("provider", "slack")
      .eq("purpose", "workspace")
      .neq("status", "disconnected")
      .maybeSingle();
    if (error) {
      console.error("[slack] integration read failed", { code: error.code });
      return null;
    }
    const row = data as IntegrationRow | null;
    return row && row.status === "connected" && row.method === "oauth" ? row : null;
  } catch {
    console.error("[slack] integration read threw");
    return null;
  }
}

function botUsableTarget(row: TargetRow | null | undefined): row is TargetRow & { channel_id: string } {
  return Boolean(row && row.enabled && row.channel_id && !SLACK_DEAD_TARGET_STATUSES.has(row.status));
}

async function loadTarget(organizationId: string, target: string): Promise<TargetRow | null> {
  try {
    const { data, error } = await getSupabaseServiceClient()
      .from("organization_slack_targets")
      .select("target, channel_id, enabled, status")
      .eq("organization_id", organizationId)
      .eq("target", target)
      .maybeSingle();
    if (error) {
      console.error("[slack] target read failed", { code: error.code, target });
      return null;
    }
    return (data as TargetRow | null) ?? null;
  } catch {
    console.error("[slack] target read threw", { target });
    return null;
  }
}

/** `allowEnv: false` = 회사가 직접 연결한 받는 곳만(봇 · 회사 웹훅). 알림 채널은 기본 회사도 env 웹훅을 타지 않는다. */
export type SlackDestinationOptions = { allowEnv?: boolean };

export async function resolveSlackDestination(
  organizationId: string,
  target: string,
  options: SlackDestinationOptions = {},
): Promise<SlackDestination | null> {
  if (!usableOrganization(organizationId) || !isSlackTarget(target)) return null;

  // 1. 봇
  const integration = await loadBotIntegration(organizationId);
  if (integration) {
    const row = await loadTarget(organizationId, target);
    if (botUsableTarget(row)) {
      const token = await readOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE);
      if (token) return { kind: "bot", integrationId: integration.id, channelId: row.channel_id, token };
    }
  }

  // 2. 회사 웹훅 비밀
  const hook = await readOrgSecret(organizationId, slackWebhookPurpose(target));
  if (hook) return { kind: "webhook", source: "secret", url: hook };

  // 3. env — 기본 회사만
  if (options.allowEnv !== false && isPlatformHomeOrganization(organizationId)) {
    const name = slackEnvWebhookName(target);
    const url = name ? process.env[name]?.trim() : "";
    if (url) return { kind: "webhook", source: "env", url };
  }

  // 4. 없음
  return null;
}

export async function hasSlackDestination(organizationId: string, target: string, options: SlackDestinationOptions = {}): Promise<boolean> {
  return (await resolveSlackDestination(organizationId, target, options)) !== null;
}

/** 봇 토큰으로 한 채널에 보낸다(시험 보내기 · 실제 보내기 공용). 결과 코드는 오류 표를 거친 값. */
export async function postSlackBotMessage(
  token: string,
  channelId: string,
  message: { text: string; blocks?: unknown[] },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const result = await callSlackApi("chat.postMessage", {
    token,
    params: {
      channel: channelId,
      text: message.text,
      blocks: message.blocks && message.blocks.length > 0 ? message.blocks : undefined,
      unfurl_links: false,
      unfurl_media: false,
    },
  });
  if (result.ok) return { ok: true };
  return { ok: false, reason: slackErrorEffect(result.error).code };
}

export async function sendSlackMessage(
  organizationId: string,
  target: string,
  message: { text: string; blocks?: unknown[] },
  options: SlackDestinationOptions = {},
): Promise<SlackMessageResult> {
  const destination = await resolveSlackDestination(organizationId, target, options);
  if (!destination) return { ok: false, reason: "not_configured" };

  if (destination.kind === "bot") {
    const sent = await postSlackBotMessage(destination.token, destination.channelId, message);
    await recordSlackOutcome(organizationId, target, { kind: "bot", integrationId: destination.integrationId }, sent.ok ? null : sent.reason);
    if (!sent.ok) {
      console.warn("[slack] bot send failed", { target, reason: sent.reason });
      return sent;
    }
    return { ok: true, via: "bot" };
  }

  const blocks = message.blocks && message.blocks.length > 0 ? message.blocks : undefined;
  const sent = await postSlackWebhook(destination.url, { text: message.text, blocks });
  if (destination.source === "secret") {
    await recordSlackOutcome(organizationId, target, { kind: "webhook" }, sent.ok ? null : sent.reason);
  }
  if (!sent.ok) {
    console.warn("[slack] webhook send failed", { target, source: destination.source, reason: sent.reason });
    return { ok: false, reason: sent.reason };
  }
  return { ok: true, via: destination.source === "env" ? "env" : "webhook" };
}

/**
 * 보낸 결과 남기기. 던지거나 실패해도 부르는 쪽에 영향 없음(로그 한 줄).
 *   봇 성공: 연결 · 자리 last_success_at, 자리 상태 'ok'.
 *   봇 실패: 연결 · 자리 last_error_at · last_error_code + 오류 표의 상태(연결은 disconnected 줄은 건드리지 않음).
 *   회사 웹훅: 있는 자리 줄에 시각 · 코드만.
 */
export async function recordSlackOutcome(
  organizationId: string,
  target: string,
  via: { kind: "bot"; integrationId: string } | { kind: "webhook" },
  errorCode: string | null,
): Promise<void> {
  const now = new Date().toISOString();
  try {
    const db = getSupabaseServiceClient();
    const effect = errorCode ? slackErrorEffect(errorCode) : null;
    const targetPatch: Record<string, unknown> = effect
      ? { last_error_at: now, last_error_code: effect.code }
      : { last_success_at: now };
    if (via.kind === "bot") {
      if (effect?.targetStatus) targetPatch.status = effect.targetStatus;
      if (!effect) targetPatch.status = "ok";
      // 살아 있던 연결이 「다시 연결 필요」로 바뀐 순간만 알린다(이미 그 상태면 다시 안 울림 — 24a integration.disconnected).
      // 세대 = 이 바꾸기의 updated_at(트리거) — 바뀐 순간마다 새 값이라, 다시 설치한 뒤 한 번도 안 보내고 또 끊겨도 다시 알린다.
      if (effect?.integrationStatus === "needs_reconnect") {
        const flipped = await db
          .from("organization_integrations")
          .update({ status: "needs_reconnect" } as never)
          .eq("id", via.integrationId)
          .eq("organization_id", organizationId)
          .neq("status", "needs_reconnect")
          .neq("status", "disconnected")
          .select("id, updated_at");
        const row = (flipped.data as Array<{ id: string; updated_at: string }> | null)?.[0];
        if (flipped.error) console.error("[slack] reconnect flip failed", { code: flipped.error.code });
        else if (row)
          scheduleIntegrationDisconnectedNotification({
            organizationId,
            integrationId: row.id,
            provider: "slack",
            purpose: "workspace",
            generation: row.updated_at,
          });
      }
      const integrationPatch: Record<string, unknown> = effect
        ? { last_error_at: now, last_error_code: effect.code, ...(effect.integrationStatus ? { status: effect.integrationStatus } : {}) }
        : { last_success_at: now };
      const { error: integrationError } = await db
        .from("organization_integrations")
        .update(integrationPatch as never)
        .eq("id", via.integrationId)
        .eq("organization_id", organizationId)
        .neq("status", "disconnected");
      if (integrationError) console.error("[slack] record integration failed", { code: integrationError.code });
    }
    const { error: targetError } = await db
      .from("organization_slack_targets")
      .update(targetPatch as never)
      .eq("organization_id", organizationId)
      .eq("target", target);
    if (targetError) console.error("[slack] record target failed", { code: targetError.code, target });
  } catch {
    console.error("[slack] record threw", { target });
  }
}

/** `channelName` = 봇으로 연결한 Slack 채널 이름(웹훅 · env 자리는 이름을 모른다 → 없음). */
export type AutomationChannelEntry = { key: string; last4: string; valid: boolean; channelName?: string | null };

/** env 의 SLACK_AUTOMATION_<KEY>_WEBHOOK_URL 목록(기본 회사 전용 — 부르는 쪽이 판정). */
export function listEnvAutomationChannels(env: NodeJS.ProcessEnv = process.env): AutomationChannelEntry[] {
  const channels: AutomationChannelEntry[] = [];
  for (const [name, value] of Object.entries(env)) {
    const match = ENV_AUTOMATION_PATTERN.exec(name);
    if (!match || !value?.trim()) continue;
    const url = value.trim();
    let valid = false;
    try {
      const endpoint = new URL(url);
      valid = endpoint.protocol === "https:" && endpoint.hostname === "hooks.slack.com";
    } catch {
      valid = false;
    }
    channels.push({ key: match[1], last4: url.slice(-4), valid });
  }
  return channels.sort((a, b) => a.key.localeCompare(b.key));
}

/** 알림 채널로만 쓰는 자리 — 그 회사의 알림 채널 자리에서 정시 발송 받는 곳이 고른 자리를 뺀 것. 못 읽으면 빈 집합(아무것도 빼지 않는다). */
async function loadChannelOnlySlots(organizationId: string): Promise<Set<string>> {
  try {
    const db = getSupabaseServiceClient();
    const [registered, inUse] = await Promise.all([
      db.from("notification_channels").select("provider_ref").eq("organization_id", organizationId).eq("provider", "slack").like("provider_ref", "automation.%"),
      db.from("automation_destinations").select("channel_key").eq("organization_id", organizationId).in("job_key", [...AUTOMATION_JOB_KEYS]),
    ]);
    if (registered.error || inUse.error) {
      console.error("[slack] notification channel slots read failed", { code: (registered.error ?? inUse.error)?.code });
      return new Set();
    }
    const reportSlots = new Set((inUse.data ?? []).map((row) => `automation.${row.channel_key.toLowerCase()}`));
    return new Set((registered.data ?? []).map((row) => row.provider_ref).filter((ref) => !reportSlots.has(ref)));
  } catch {
    console.error("[slack] notification channel slots read threw");
    return new Set();
  }
}

/**
 * 회사가 쓸 수 있는 자동화 채널 KEY 목록 — 봇 채널(자리 automation.*) + 회사 웹훅 + (기본 회사만) env.
 * 같은 KEY 는 고르는 순서(봇 → 웹훅 → env)대로 앞의 것 하나. last4 는 봇이면 채널 id 끝, 웹훅이면 주소 끝.
 * 빼는 자리 두 가지(0-I ①-b):
 * - 「채널 추가」가 만든 자리(`automation.ch_<Slack 채널 id>`) — 알림 채널 전용.
 * - 그 회사의 알림 채널로 올라간 자리(`notification_channels.provider_ref`) 중 지금 정시 발송(`AUTOMATION_JOB_KEYS`)의 받는 곳
 *   (`automation_destinations`)이 고르고 있지 않은 자리 — 알림 채널 화면에서 다룬다. 정시 발송이 이미 쓰는 자리는 남긴다(저장 · 켜기 검사).
 *   키 이름을 박지 않고 두 표를 읽어 판정한다. 읽기가 실패하면 빼지 않는다(고르기가 비지 않게) — 오류 코드만 남긴다.
 */
export async function listOrgAutomationChannels(organizationId: string): Promise<AutomationChannelEntry[]> {
  if (!usableOrganization(organizationId)) return [];
  const byKey = new Map<string, AutomationChannelEntry>();
  const keyOf = (target: string) => target.slice("automation.".length).toUpperCase();

  const channelSlots = await loadChannelOnlySlots(organizationId);

  const integration = await loadBotIntegration(organizationId);
  if (integration && (await readOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE))) {
    try {
      const { data, error } = await getSupabaseServiceClient()
        .from("organization_slack_targets")
        .select("target, channel_id, channel_name, enabled, status")
        .eq("organization_id", organizationId)
        .like("target", "automation.%");
      if (error) console.error("[slack] automation targets read failed", { code: error.code });
      for (const row of ((data ?? []) as TargetRow[])) {
        // 「채널 추가」가 만든 자리(automation.ch_<id>)는 알림 채널 것이다 — 자동화 받는 곳으로 내면 화면에 CH_<id> 가 그대로 보인다.
        if (!isSlackTarget(row.target) || isSlackChannelSlot(row.target) || channelSlots.has(row.target) || !botUsableTarget(row)) continue;
        const key = keyOf(row.target);
        if (!byKey.has(key)) byKey.set(key, { channelName: row.channel_name?.trim() || null, key, last4: row.channel_id.slice(-4), valid: true });
      }
    } catch {
      console.error("[slack] automation targets read threw");
    }
  }

  for (const ref of await listOrgSecretLast4(organizationId, "slack.webhook.automation.")) {
    const target = ref.purpose.slice("slack.webhook.".length);
    if (!isSlackTarget(target) || channelSlots.has(target)) continue;
    const key = keyOf(target);
    if (!byKey.has(key)) byKey.set(key, { key, last4: ref.last4 ?? "", valid: true });
  }

  if (isPlatformHomeOrganization(organizationId)) {
    for (const channel of listEnvAutomationChannels()) {
      if (!byKey.has(channel.key) && !channelSlots.has(`automation.${channel.key.toLowerCase()}`)) byKey.set(channel.key, channel);
    }
  }

  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}
