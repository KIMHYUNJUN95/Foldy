/**
 * Beds24 채널 어댑터 — `receive` · `send` · `markRead`. docs/product/47-guest-messaging.md §3 · §4 · §4-1
 *
 * - `receive`: 웹훅 본문만 읽는다(Beds24 호출 없음 · 크레딧 0) — `beds24-normalize.ts`.
 * - `send`: `POST /bookings/messages` 에 `[{ bookingId, message }]` 를 **한 번에**(배열). 사진 줄은
 *   `{ bookingId, message?, attachment, attachmentName, attachmentMimeType }` — 발송 큐가 사진마다 따로 부른다. Airbnb 는 글이
 *   없으면 `message` 없이. **Booking.com 은 사진에 글이 꼭 있어야 한다**(글 없는 사진은 「message could not be sent」로 거절 —
 *   2026-12-02 확정 예약에서 확인): 발송 큐가 글 + 첫 사진을 한 줄로, 나머지 사진에 「(n/N)」을 붙여 준다. 그래도 글이 빈 Booking.com
 *   사진이 오면 여기서 「(1/1)」을 채운다(마지막 안전망).
 *   사진 성공은 번호 없이 `success: true` 만 오기도 한다 — 보낸 것으로 본다(되돌아옴이 몇 초 뒤 번호를 준다).
 *   **OTA 허용 목록**(`OTA_SENDABLE_CHANNELS`)만 보낸다 — 직접 예약은 `direct_booking`, 채널을 모르면 `unknown_channel`(호출하지 않음).
 * - `markRead`: 같은 엔드포인트에 `[{ id, read: true }]`(다시 보내도 같은 결과라 안전).
 * - 부르기 전에 `gate` 를 본다(Beds24 동기화 멈춤 · 계정 쿨다운) — 막혀 있으면 부르지 않고 `rate_limited`.
 * - 응답마다 크레딧 헤더(`readBeds24Credits`)를 `onCredit` 으로 넘긴다. 429 는 `resets-in` 으로 다시 시도 시각을 정하고 `onRateLimited`.
 * - **보내기는 멱등이 아니다**: 요청이 나간 뒤의 실패(네트워크 끊김 · 5xx · 응답 줄 빠짐)는 `uncertain` — 발송 큐가 다시 보내지 않는다.
 * - 401 은 토큰 거절(처리 전) — 캐시를 비우고 **새 토큰이 이전과 다를 때만 한 번** 다시(고정 토큰 env 면 다시 보내지 않음).
 *   두 POST · 토큰 갱신을 합쳐 POST 한 번의 시간 제한(`BEDS24_SEND_TIMEOUT_MS`) 안에서만 — 시간이 모자라면 다시 보내지 않는다.
 *   다시 못 보냈거나 또 401 이면 `pre_send`(`token_http_401` — 발송 큐가 미룬다). 403 은 토큰 범위 · 권한 문제일 수 있어 새 토큰으로도
 *   같으므로 다시 보내지 않고 그 밖의 4xx 와 같이 `rejected`. Beds24 가 준 이유는 로그에 남긴다(2026-12-03 점검 수정).
 *
 * 토큰은 기존 캐시(`access-token.ts`). 토큰 · 본문은 로그에 남기지 않는다.
 */

import {
  BEDS24_TOKEN_REFRESH_TIMEOUT_MS,
  invalidateBeds24AccessToken,
  resolveBeds24AccessToken,
  type Beds24TokenState,
} from "@/lib/beds24/access-token";
import { createBeds24LedgerFetch } from "@/lib/beds24/credit-ledger";
import { readBeds24Credits } from "@/lib/beds24/credits";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { resolveCooldownSeconds } from "@/lib/beds24/sync-locks";
import { currentBeds24ApiEnv } from "@/lib/beds24/credential-context";
import { extractBeds24WebhookMessages } from "@/lib/guest-messages/beds24-normalize";
import { bookingPhotoCaption, isReplyPhotoMimeForChannel } from "@/lib/guest-messages/reply-photos";
import {
  OTA_SENDABLE_CHANNELS,
  type ChannelCreditSnapshot,
  type GuestMessageChannelAdapter,
  type MarkReadOutcome,
  type OutboundItem,
  type SendItemResult,
  type SendOutcome,
} from "@/lib/guest-messages/types";

/** 부르기 전 확인. 막혀 있으면 몇 초 뒤에 다시. */
export type Beds24CallGate = () => Promise<{ blocked: false } | { blocked: true; retryAfterSec: number; reason: string }>;

export type Beds24AdapterDeps = {
  fetchImpl?: typeof fetch;
  resolveToken?: () => Promise<Beds24TokenState>;
  /** 토큰 거절(401) 뒤 캐시 비우기. 기본: `invalidateBeds24AccessToken`. */
  invalidateToken?: () => void;
  baseUrl?: string | null;
  now?: () => number;
  /** 기본: `BEDS24_SYNC_PAUSED` 만. 서버용(`adapter-server.ts`)은 계정 쿨다운도 본다. */
  gate?: Beds24CallGate;
  /** 응답마다 받은 크레딧 헤더(기록용). 실패해도 보내기 결과에 영향 없음. */
  onCredit?: (credit: ChannelCreditSnapshot) => Promise<void> | void;
  /** 429 — 계정 전체 쿨다운을 켤 때. */
  onRateLimited?: (resetsInSec: number | null) => Promise<void> | void;
};

const PAUSED_RETRY_SEC = 300;

export const defaultBeds24Gate: Beds24CallGate = async () =>
  isBeds24SyncPaused() ? { blocked: true, retryAfterSec: PAUSED_RETRY_SEC, reason: "paused" } : { blocked: false };

/** 이 채널로 보낼 수 있나 — 허용 목록. 거절 이유도 같이. */
export function outboundChannelRefusal(channel: OutboundItem["channel"]): "direct_booking" | "unknown_channel" | null {
  if (channel === "direct") return "direct_booking";
  if (!channel || !OTA_SENDABLE_CHANNELS.includes(channel)) return "unknown_channel";
  return null;
}

function toBeds24Id(value: string): number | null {
  if (!/^\d{1,15}$/.test(value.trim())) return null;
  return Number(value.trim());
}

function snapshotFromHeaders(headers: Headers, nowMs: number): ChannelCreditSnapshot {
  const credit = readBeds24Credits(headers);
  return {
    remaining: credit.remaining,
    resetsAt: credit.resetsIn !== null ? nowMs + credit.resetsIn * 1000 : null,
    requestCost: credit.requestCost,
    ...(credit.limit !== undefined ? { limit: credit.limit } : {}),
  };
}


/** 4xx 응답 본문의 거절 이유(짧게) — 로그용. 토큰 · 본문은 담지 않는다. */
export function beds24RejectionDetail(json: unknown): string | null {
  const record = Array.isArray(json) ? json[0] : json;
  if (!record || typeof record !== "object") return null;
  const value = (record as Record<string, unknown>).error ?? (record as Record<string, unknown>).message;
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 200);
  const errors = (record as Record<string, unknown>).errors;
  const first = Array.isArray(errors) && errors[0] && typeof errors[0] === "object" ? (errors[0] as Record<string, unknown>).message : null;
  return typeof first === "string" && first.trim() ? first.trim().slice(0, 200) : null;
}

async function safeCall(fn: (() => Promise<void> | void) | undefined) {
  if (!fn) return;
  try {
    await fn();
  } catch (error) {
    console.error("[guest-messages/beds24] side effect failed", error instanceof Error ? error.message : "unknown");
  }
}

/**
 * `POST /bookings/messages` 응답 한 줄 → 결과. 모양은 방어적으로. 줄이 없거나 모양을 모르면 `unknown` — 나갔는지 모른다.
 */
export function readBeds24PostResult(
  entry: unknown,
): { status: "ok"; externalId: string | null } | { status: "rejected"; detail: string } | { status: "unknown" } {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { status: "unknown" };
  const record = entry as Record<string, unknown>;
  const success = record.success;
  if (success === false) {
    const errors = Array.isArray(record.errors) ? record.errors : [];
    const first = errors[0] && typeof errors[0] === "object" ? (errors[0] as Record<string, unknown>).message : null;
    return { status: "rejected", detail: typeof first === "string" ? first.slice(0, 200) : "rejected" };
  }
  const newRecord =
    record.new && typeof record.new === "object" && !Array.isArray(record.new)
      ? (record.new as Record<string, unknown>)
      : null;
  const idValue = newRecord?.id ?? record.id ?? record.messageId;
  const externalId =
    typeof idValue === "number" && Number.isFinite(idValue)
      ? String(idValue)
      : typeof idValue === "string" && idValue.trim()
        ? idValue.trim()
        : null;
  if (success === true || externalId) return { status: "ok", externalId };
  return { status: "unknown" };
}

export function beds24MessagePayload(item: OutboundItem, bookingId: number): Record<string, unknown> {
  if (!item.attachment) return { bookingId, message: item.body };
  const message = item.body.trim() ? item.body : item.channel === "booking" ? bookingPhotoCaption(1, 1) : null;
  return {
    bookingId,
    ...(message !== null ? { message } : {}),
    attachment: item.attachment.base64,
    attachmentName: item.attachment.name,
    attachmentMimeType: item.attachment.mimeType,
  };
}

type PostResult =
  | { kind: "response"; status: number; json: unknown; credit: ChannelCreditSnapshot }
  | { kind: "blocked"; retryAfterSec: number }
  | { kind: "pre_send"; errorCode: string }
  | { kind: "network_error" };

/** Beds24 보내기 POST 한 번의 시간 제한 — 발송 바퀴 마감 계산(`outboxDeadlineFrom`)에 들어간다(라우트 60초 안). 401 다시 보내기도 이 안에서. */
export const BEDS24_SEND_TIMEOUT_MS = 20_000;
/** 401 뒤 다시 보낼 때 두 번째 POST 에 적어도 남아 있어야 하는 시간. */
const BEDS24_RETRY_MIN_MS = 5_000;

export function createBeds24GuestMessageAdapter(deps: Beds24AdapterDeps = {}): GuestMessageChannelAdapter {
  const fetchImpl =
    deps.fetchImpl ?? createBeds24LedgerFetch({ feature: "guest_messages", action: "messages.send", job: "guest_messages_send" });
  const resolveToken = deps.resolveToken ?? (() => resolveBeds24AccessToken("guest-messages"));
  const invalidateToken = deps.invalidateToken ?? invalidateBeds24AccessToken;
  const now = deps.now ?? Date.now;
  const gate = deps.gate ?? defaultBeds24Gate;
  const baseUrl = (deps.baseUrl !== undefined ? deps.baseUrl : currentBeds24ApiEnv()?.baseUrl ?? null)?.replace(/\/$/, "") ?? null;

  async function post(payload: unknown[]): Promise<PostResult> {
    if (!baseUrl) return { kind: "pre_send", errorCode: "missing_env" };
    const gated = await gate();
    if (gated.blocked) return { kind: "blocked", retryAfterSec: gated.retryAfterSec };
    const startedAt = now();
    const left = () => BEDS24_SEND_TIMEOUT_MS - (now() - startedAt);
    const token = await resolveToken();
    if (!token.ok) return { kind: "pre_send", errorCode: token.skipped };
    // 토큰 해석(갱신이면 최대 5초)도 창 안 — 첫 POST 도 남은 시간만(한 번 보내기 전체가 20초를 넘지 않게).
    const first = await postWith(token.token, payload, Math.max(1, left()));
    if (first.kind !== "response" || first.status !== 401) return first;
    const rejected: PostResult = { kind: "pre_send", errorCode: "token_http_401" };
    invalidateToken();
    if (left() < BEDS24_TOKEN_REFRESH_TIMEOUT_MS + BEDS24_RETRY_MIN_MS) return rejected;
    const fresh = await resolveToken();
    if (!fresh.ok) return { kind: "pre_send", errorCode: fresh.skipped };
    if (fresh.token === token.token || left() < BEDS24_RETRY_MIN_MS) return rejected;
    const second = await postWith(fresh.token, payload, left());
    return second.kind === "response" && second.status === 401 ? rejected : second;
  }

  async function postWith(token: string, payload: unknown[], timeoutMs: number): Promise<PostResult> {
    try {
      const response = await fetchImpl(`${baseUrl}/bookings/messages`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", token },
        body: JSON.stringify(payload),
        cache: "no-store",
        // 사진 한 장 POST 가 매달려 발송 작업 시간 한도(60초)를 넘기지 않게 — 시간 초과는 아래 network_error(「모름」, 다시 안 보냄).
        signal: AbortSignal.timeout(timeoutMs),
      });
      const credit = snapshotFromHeaders(response.headers, now());
      await safeCall(() => deps.onCredit?.(credit));
      let json: unknown = null;
      try {
        json = await response.json();
      } catch {
        json = null;
      }
      return { kind: "response", status: response.status, json, credit };
    } catch {
      // 요청이 나갔을 수 있다(시간 초과 · 연결 끊김) — 결과를 모른다.
      return { kind: "network_error" };
    }
  }

  async function rateLimited(credit: ChannelCreditSnapshot) {
    const resetsInSec = credit.resetsAt !== null ? Math.max(0, Math.round((credit.resetsAt - now()) / 1000)) : null;
    await safeCall(() => deps.onRateLimited?.(resetsInSec));
    return resolveCooldownSeconds(resetsInSec);
  }

  return {
    provider: "beds24",

    receive(rawWebhookBody: unknown) {
      return extractBeds24WebhookMessages(rawWebhookBody, new Date(now()).toISOString());
    },

    async send(items: OutboundItem[]): Promise<SendOutcome> {
      const refused: SendItemResult[] = [];
      const sendable: { item: OutboundItem; bookingId: number }[] = [];
      for (const item of items) {
        const refusal = outboundChannelRefusal(item.channel);
        if (refusal) {
          refused.push({ outboxId: item.outboxId, ok: false, reason: refusal });
          continue;
        }
        // 사진 안 되는 채널 · 그 채널이 받지 않는 형식(Booking.com 의 GIF) — Beds24 를 부르지 않는다(발송 작업도 앞에서 막는다).
        if (item.attachment && !isReplyPhotoMimeForChannel(item.channel, item.attachment.mimeType)) {
          refused.push({ outboxId: item.outboxId, ok: false, reason: "photo_channel" });
          continue;
        }
        const bookingId = toBeds24Id(item.providerBookingId);
        if (bookingId === null) {
          refused.push({ outboxId: item.outboxId, ok: false, reason: "invalid_booking_id" });
          continue;
        }
        sendable.push({ item, bookingId });
      }
      const emptyCredit: ChannelCreditSnapshot = { remaining: null, resetsAt: null, requestCost: null };
      if (sendable.length === 0) return { kind: "sent", items: refused, credit: emptyCredit };

      const result = await post(sendable.map(({ item, bookingId }) => beds24MessagePayload(item, bookingId)));
      if (result.kind === "blocked") {
        return { kind: "rate_limited", retryAfterSec: result.retryAfterSec, credit: emptyCredit, items: refused };
      }
      if (result.kind === "pre_send") {
        return { kind: "failed", phase: "pre_send", errorCode: result.errorCode, credit: null, items: refused };
      }
      if (result.kind === "network_error") {
        return { kind: "failed", phase: "uncertain", errorCode: "request_error", credit: null, items: refused };
      }
      if (result.status === 429) {
        return { kind: "rate_limited", retryAfterSec: await rateLimited(result.credit), credit: result.credit, items: refused };
      }
      if (result.status >= 500) {
        return { kind: "failed", phase: "uncertain", errorCode: `http_${result.status}`, credit: result.credit, items: refused };
      }
      if (result.status < 200 || result.status >= 300) {
        console.warn("[guest-messages/beds24] send rejected", { status: result.status, detail: beds24RejectionDetail(result.json) });
        return { kind: "failed", phase: "rejected", errorCode: `http_${result.status}`, credit: result.credit, items: refused };
      }

      const rows = Array.isArray(result.json) ? result.json : [];
      const sent: SendItemResult[] = sendable.map(({ item }, index) => {
        const parsed = readBeds24PostResult(rows[index]);
        if (parsed.status === "ok") return { outboxId: item.outboxId, ok: true, externalId: parsed.externalId };
        // 줄 단위 거절은 이유를 모른다 — 「message could not be sent」도 취소 예약만의 문구가 아니다(확정 예약의 글 없는 Booking.com
        // 사진에서도 나옴). 그래서 늘 provider_rejected(다시 보내기 가능). booking_not_sendable 은 보내기 전 취소 확인에서만.
        if (parsed.status === "rejected") return { outboxId: item.outboxId, ok: false, reason: "provider_rejected", detail: parsed.detail };
        return { outboxId: item.outboxId, ok: false, reason: "uncertain" };
      });
      return { kind: "sent", items: [...refused, ...sent], credit: result.credit };
    },

    async markRead(externalIds: string[]): Promise<MarkReadOutcome> {
      const ids = externalIds.map(toBeds24Id).filter((id): id is number => id !== null);
      const emptyCredit: ChannelCreditSnapshot = { remaining: null, resetsAt: null, requestCost: null };
      if (ids.length === 0) return { kind: "ok", credit: emptyCredit };
      const result = await post(ids.map((id) => ({ id, read: true })));
      if (result.kind === "blocked") return { kind: "rate_limited", retryAfterSec: result.retryAfterSec, credit: emptyCredit };
      if (result.kind === "pre_send") return { kind: "failed", errorCode: result.errorCode, credit: null };
      if (result.kind === "network_error") return { kind: "failed", errorCode: "request_error", credit: null };
      if (result.status === 429) {
        return { kind: "rate_limited", retryAfterSec: await rateLimited(result.credit), credit: result.credit };
      }
      if (result.status < 200 || result.status >= 300) {
        console.warn("[guest-messages/beds24] mark read rejected", { status: result.status, detail: beds24RejectionDetail(result.json) });
        return { kind: "failed", errorCode: `http_${result.status}`, credit: result.credit };
      }
      return { kind: "ok", credit: result.credit };
    },
  };
}
