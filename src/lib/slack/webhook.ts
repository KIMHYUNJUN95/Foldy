// Slack Incoming Webhook 보내기(서버 전용). 주소는 비밀 — 로그 · 결과에 넣지 않는다.
//   * 저장할 때: https + hooks.slack.com + /services/ 경로만 받는다(isSlackWebhookUrl).
//   * 보낼 때: 호스트만 다시 본다(지금 env 주소 동작 그대로) — bad_host · invalid_url.
//   * 실패 코드: http_N · fetch_failed · timeout(10초 제한에 걸림). 던지지 않는다.

import "server-only";

import { slackFetchFailureCode } from "@/lib/slack/errors";

const TIMEOUT_MS = 10_000;
const SLACK_WEBHOOK_HOST = "hooks.slack.com";

export type SlackWebhookResult = { ok: true } | { ok: false; reason: string };

export function isSlackWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname === SLACK_WEBHOOK_HOST && url.pathname.startsWith("/services/") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function postSlackWebhook(rawUrl: string, payload: { text: string; blocks?: unknown[] }): Promise<SlackWebhookResult> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (url.protocol !== "https:" || url.hostname !== SLACK_WEBHOOK_HOST) return { ok: false, reason: "bad_host" };
  try {
    const response = await fetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload.blocks ? { text: payload.text, blocks: payload.blocks } : { text: payload.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, reason: `http_${response.status}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: slackFetchFailureCode(error) };
  }
}
