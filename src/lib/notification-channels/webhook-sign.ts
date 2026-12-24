import "server-only";

/**
 * 웹훅 서명(0-I D · 56b §3) — Standard Webhooks.
 *
 * 헤더 `webhook-id` · `webhook-timestamp`(초) · `webhook-signature` = `v1,` + base64(HMAC-SHA256(키, `${id}.${timestamp}.${본문}`)).
 * 키는 `whsec_` 뒤를 base64 로 푼 바이트. 키를 바꾼 뒤 24시간은 새 키 · 옛 키 서명을 공백으로 이어 보낸다(받는 쪽이 천천히 바꿀 수 있게).
 * 서명 키 값은 어디에도 남기지 않는다 — 화면에는 만든 직후 한 번, 그 뒤에는 끝 4자리.
 */

import { createHmac, randomBytes } from "node:crypto";

export const WEBHOOK_SECRET_PREFIX = "whsec_";
export const WEBHOOK_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000;
const SECRET_BYTES = 24;

const SECRET_PATTERN = /^whsec_[A-Za-z0-9+/]{32,88}={0,2}$/;
const WEBHOOK_ID_PATTERN = /^msg_[A-Za-z0-9]{16,48}$/;

export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString("base64")}`;
}

export function isWebhookSecret(value: unknown): value is string {
  return typeof value === "string" && SECRET_PATTERN.test(value);
}

export function webhookSecretLast4(secret: string): string {
  return secret.slice(-4);
}

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** 저장 전 시험 발송용 `webhook-id` — 줄이 없어 DB 가 만들어 주지 않는다. 모양은 DB 가 만드는 것과 같다. */
export function generateWebhookId(): string {
  let out = "";
  for (const byte of randomBytes(24)) out += ID_ALPHABET[byte % ID_ALPHABET.length];
  return `msg_${out}`;
}

export function isWebhookId(value: unknown): value is string {
  return typeof value === "string" && WEBHOOK_ID_PATTERN.test(value);
}

export function signWebhook(secret: string, id: string, timestampSeconds: number, body: string): string {
  const key = Buffer.from(secret.slice(WEBHOOK_SECRET_PREFIX.length), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestampSeconds}.${body}`).digest("base64")}`;
}

/** 옛 키도 같이 서명할 때인가 — 바꾼 시각을 못 읽으면 같이 서명한다(받는 쪽이 끊기는 것보다 안전한 쪽). */
export function inSecretOverlap(rotatedAt: string | null | undefined, nowMs: number): boolean {
  if (!rotatedAt) return false;
  const at = Date.parse(rotatedAt);
  return !Number.isFinite(at) || nowMs - at < WEBHOOK_SECRET_OVERLAP_MS;
}

export function webhookHeaders(input: {
  id: string;
  body: string;
  secret: string;
  previousSecret?: string | null;
  nowMs: number;
}): Record<string, string> {
  const timestamp = Math.floor(input.nowMs / 1000);
  const signatures = [signWebhook(input.secret, input.id, timestamp, input.body)];
  if (input.previousSecret && isWebhookSecret(input.previousSecret) && input.previousSecret !== input.secret) {
    signatures.push(signWebhook(input.previousSecret, input.id, timestamp, input.body));
  }
  return {
    "content-type": "application/json",
    "user-agent": "Foldy-Webhooks/1.0",
    "webhook-id": input.id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signatures.join(" "),
  };
}
