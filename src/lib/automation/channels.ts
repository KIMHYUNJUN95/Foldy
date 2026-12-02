import "server-only";

import { CHANNEL_KEY_PATTERN } from "@/lib/automation/jobs";
import { automationSlackTarget } from "@/lib/org-integration-rules";
import {
  hasSlackDestination,
  listOrgAutomationChannels,
  sendSlackMessage,
  type AutomationChannelEntry,
} from "@/lib/slack/destination";

/**
 * 자동화 Slack 채널 — **회사별 받는 곳**을 거친다(0-A-2, 2026-12-02).
 *
 * 도메인 계약: docs/product/36-automation-control.md 「데이터」 · docs/engineering/17-appendix/17a-0ABE.md 「(나)」
 *
 * 표(`automation_destinations`)에는 채널 KEY 만 둔다. KEY → Slack 자리 `automation.<lower(KEY)>` 로 바꿔
 * `sendSlackMessage` 가 고른다: 봇 채널 → 회사 웹훅 비밀 → **기본 회사(Haru)만** env `SLACK_AUTOMATION_<KEY>_WEBHOOK_URL`.
 * Haru 는 env 를 그대로 쓰므로 지금 동작이 바뀌지 않는다. 다른 회사는 env 를 절대 타지 않는다.
 *
 * 업무일지(`daily_report`) · 운영 경보(`ops_alert`)와 자리 이름이 겹치지 않는다.
 * 주소 · 토큰은 절대 로그 · 화면에 내지 않는다. 화면에는 끝 4자리만.
 */

export type AutomationChannel = AutomationChannelEntry;

/** 회사가 쓸 수 있는 자동화 채널 KEY 목록(봇 채널 + 회사 웹훅 + Haru 만 env). */
export async function listAutomationChannels(organizationId: string): Promise<AutomationChannel[]> {
  return listOrgAutomationChannels(organizationId);
}

export function envChannelsAllowed(organizationId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const owner = env.AUTOMATION_ENV_CHANNELS_ORG_ID?.trim();
  return !!owner && owner === organizationId;
}

export type SlackSendResult = { ok: true } | { ok: false; reason: string };

/**
 * Slack 이 카드(Block Kit) 모양을 거절했나 — 웹훅은 http_400, 봇(chat.postMessage)은 invalid_blocks 계열.
 * 그러면 실행기가 같은 알림을 글 모양으로 바로 다시 보낸다.
 */
export function isCardRejection(reason: string): boolean {
  return reason === "http_400" || reason === "invalid_blocks" || reason === "invalid_blocks_format";
}

/** `blocks` 가 있으면 카드(Block Kit)로, `text` 는 잠금화면 알림 · 카드를 못 그리는 곳의 한 줄. */
export async function postToAutomationChannel(
  organizationId: string,
  channelKey: string,
  text: string,
  blocks?: Array<Record<string, unknown>>,
): Promise<SlackSendResult> {
  if (!CHANNEL_KEY_PATTERN.test(channelKey)) return { ok: false, reason: "channel_missing" };
  const sent = await sendSlackMessage(organizationId, automationSlackTarget(channelKey), {
    text,
    blocks: blocks && blocks.length > 0 ? blocks : undefined,
  });
  if (sent.ok) return { ok: true };
  // 받는 곳 없음은 예전 이름 그대로(실행 기록 reason · 화면이 이 값을 쓴다).
  return { ok: false, reason: sent.reason === "not_configured" ? "channel_missing" : sent.reason };
}

/** 운영 경보 자리(`ops_alert`)로 갈 곳이 있나 — Haru 는 env `SLACK_OPS_ALERT_WEBHOOK_URL`, 다른 회사는 봇 · 회사 웹훅. */
export async function hasOpsAlertRoute(organizationId: string): Promise<boolean> {
  return hasSlackDestination(organizationId, "ops_alert");
}

/** 운영 경보 한 줄 — 없으면 not_configured. 던지지 않는다. */
export async function postOpsAlert(organizationId: string, text: string): Promise<SlackSendResult> {
  const sent = await sendSlackMessage(organizationId, "ops_alert", { text });
  return sent.ok ? { ok: true } : { ok: false, reason: sent.reason };
}
