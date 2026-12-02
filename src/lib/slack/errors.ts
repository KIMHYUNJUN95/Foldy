// Slack 오류 코드 → 상태 표. 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나) 오류 → 상태」.
//
//   not_in_channel · channel_not_found → 자리(target) 상태 같은 이름
//   is_archived                        → 자리 'archived'
//   token_revoked · account_inactive · invalid_auth → 연결(integration) 'needs_reconnect'
//   ratelimited · http_429             → 코드만 남김(상태 그대로), 다시 시도 가능
//   timeout · fetch_failed · http_5xx  → 코드만 남김, 다시 시도 가능(10초 제한에 걸리면 timeout)
//   그 밖                               → 코드만 남김. 오류 코드 칸 check(^[A-Za-z0-9_.:-]{1,64}$)를 넘으면 'error'.

import type { SlackTargetStatus, IntegrationStatus } from "@/lib/org-integration-rules";

export type SlackErrorEffect = {
  code: string;
  targetStatus?: SlackTargetStatus;
  integrationStatus?: IntegrationStatus;
  retryable: boolean;
};

const ERROR_CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

export const SLACK_RECONNECT_ERRORS = new Set(["token_revoked", "account_inactive", "invalid_auth"]);

export function sanitizeSlackErrorCode(code: string | null | undefined): string {
  if (!code) return "error";
  return ERROR_CODE_PATTERN.test(code) ? code : "error";
}

export function slackErrorEffect(raw: string): SlackErrorEffect {
  const code = raw === "http_429" ? "ratelimited" : sanitizeSlackErrorCode(raw);
  if (code === "not_in_channel" || code === "channel_not_found") return { code, targetStatus: code, retryable: false };
  if (code === "is_archived") return { code, targetStatus: "archived", retryable: false };
  if (SLACK_RECONNECT_ERRORS.has(code)) return { code, integrationStatus: "needs_reconnect", retryable: false };
  if (code === "ratelimited") return { code, retryable: true };
  return { code, retryable: code === "fetch_failed" || code === "timeout" || /^http_5\d\d$/.test(code) };
}

/** fetch 가 던진 것 → 짧은 코드. AbortSignal.timeout 이 끊으면 TimeoutError(일부 런타임은 AbortError). */
export function slackFetchFailureCode(error: unknown): "timeout" | "fetch_failed" {
  const name = error && typeof error === "object" && "name" in error ? (error as { name?: unknown }).name : null;
  return name === "TimeoutError" || name === "AbortError" ? "timeout" : "fetch_failed";
}
