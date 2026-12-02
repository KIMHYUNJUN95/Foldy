// Slack Web API 한 번 부르기(서버 전용). 토큰은 Authorization 머리글로만 — 본문 · 로그 · 오류에 넣지 않는다.
//   * POST application/x-www-form-urlencoded, 10초 제한.
//   * 429 → 'ratelimited' · 2xx 아님 → 'http_N' · ok:false → Slack error 문자열 · 던짐 → 'fetch_failed' · 10초 초과 → 'timeout'.

import "server-only";

import { sanitizeSlackErrorCode, slackFetchFailureCode } from "@/lib/slack/errors";

export const SLACK_API_BASE = "https://slack.com/api/";
const TIMEOUT_MS = 10_000;

export type SlackApiResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string };

type Param = string | number | boolean | undefined | null | unknown[] | Record<string, unknown>;

export async function callSlackApi<T = Record<string, unknown>>(
  method: string,
  options: { token?: string | null; params?: Record<string, Param> } = {},
): Promise<SlackApiResult<T>> {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(options.params ?? {})) {
    if (value === undefined || value === null) continue;
    body.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  try {
    const response = await fetch(`${SLACK_API_BASE}${method}`, {
      method: "POST",
      headers,
      body: body.toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (response.status === 429) return { ok: false, error: "ratelimited" };
    if (!response.ok) return { ok: false, error: `http_${response.status}` };
    const json = (await response.json().catch(() => null)) as (Record<string, unknown> & { ok?: boolean; error?: string }) | null;
    if (!json) return { ok: false, error: "bad_response" };
    if (json.ok !== true) return { ok: false, error: sanitizeSlackErrorCode(typeof json.error === "string" ? json.error : null) };
    return { ok: true, data: json as T };
  } catch (error) {
    return { ok: false, error: slackFetchFailureCode(error) };
  }
}
