/**
 * 서버에서 쓰는 Beds24 어댑터. docs/product/47-guest-messaging.md §4-1
 * - 부르기 전: Beds24 동기화 멈춤 · 계정 쿨다운이면 부르지 않는다(`rate_limited` 로 돌려 큐가 그 뒤로 미룸).
 * - 응답마다: 이 조직 화면용 사본(계정 전체 기록 · 'account_credit' 갱신은 `beds24Fetch` 가 한다), 남은 크레딧이
 *   `LOW_CREDIT_THRESHOLD` 아래면 계정 쿨다운(low_credit — 가격 작업과 같은 선).
 * - 429: 계정 쿨다운(rate_limit).
 * 2단계 발송 작업(`processOutboxBatch` 를 부르는 쪽)이 이걸 쓴다.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { createBeds24LedgerFetch, runAsBeds24Env } from "@/lib/beds24/credit-ledger";
import { beds24ApiBaseUrl } from "@/lib/beds24/integration-rules";
import { resolveGuestMessagesSendTarget, type GuestMessagesSendTarget } from "@/lib/beds24/sync-targets-server";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { activateBeds24Cooldown, getBeds24Cooldown } from "@/lib/beds24/sync-locks";
import { createBeds24GuestMessageAdapter, type Beds24CallGate } from "@/lib/guest-messages/beds24-adapter";
import { isBelowLowCreditThreshold } from "@/lib/guest-messages/credit";
import { recordChannelCredit } from "@/lib/guest-messages/store";
import type { ChannelCreditSnapshot, GuestMessageChannelAdapter } from "@/lib/guest-messages/types";

type Client = SupabaseClient<Database>;

export function beds24ServerGate(supabase: Client): Beds24CallGate {
  return async () => {
    if (isBeds24SyncPaused()) return { blocked: true, retryAfterSec: 300, reason: "paused" };
    const cooldown = await getBeds24Cooldown(supabase);
    if (cooldown.active) return { blocked: true, retryAfterSec: Math.max(15, cooldown.remainingSec), reason: "cooldown" };
    return { blocked: false };
  };
}

/** 받은 크레딧 헤더 기록 + 저크레딧 쿨다운. 보정 조회도 같은 함수를 쓴다. */
export async function recordGuestMessageCredit(
  supabase: Client,
  organizationIds: readonly string[],
  credit: ChannelCreditSnapshot,
  source: string,
  nowMs: number = Date.now(),
): Promise<void> {
  // 계정 마지막 값('account_credit')은 기록 함수(`beds24Fetch` → credit-ledger)가 이미 갱신했다.
  for (const organizationId of organizationIds) await recordChannelCredit(supabase, organizationId, credit);
  if (isBelowLowCreditThreshold(credit.remaining)) {
    const resetInSec = credit.resetsAt !== null ? Math.max(0, Math.round((credit.resetsAt - nowMs) / 1000)) : null;
    await activateBeds24Cooldown(supabase, { reason: "low_credit", resetInSec, fallbackSec: 30 });
  }
}

/**
 * 회사의 손님 메시지 연결(PMS 0-C-2b-1 — 전용 연결 → 대체 스위치일 때 예약 연결 → 기본 회사만 env)을 처음 보낼 때 한 번 읽어,
 * 연결이면 그 연결 범위(`withBeds24Credential`) 안에서 그 연결 토큰 · 주소 · 쿨다운 · 계정 크레딧으로 보낸다.
 * 연결이 없으면 Beds24 를 부르지 않고 pre_send(`guest-messages:no-connection`).
 * 연결 읽기가 실패하면 던지지 않고 pre_send(`guest-messages:target-lookup-failed`) — 묶음이 「대기」로 남아 다음에 다시 보낸다.
 * 실패한 읽기는 기억하지 않는다(다음 호출에서 다시 읽음).
 */
export function createServerBeds24GuestMessageAdapter(supabase: Client, organizationId: string): GuestMessageChannelAdapter {
  const build = (overrides: Partial<Parameters<typeof createBeds24GuestMessageAdapter>[0]> = {}) =>
    createBeds24GuestMessageAdapter({
      fetchImpl: createBeds24LedgerFetch({
        feature: "guest_messages",
        action: "messages.send",
        job: "guest_messages_send",
        organizationId,
      }),
      gate: beds24ServerGate(supabase),
      onCredit: (credit) => recordGuestMessageCredit(supabase, [organizationId], credit, "guest-messages-send"),
      onRateLimited: async (resetsInSec) => {
        await activateBeds24Cooldown(supabase, { reason: "rate_limit", resetInSec: resetsInSec });
      },
      ...overrides,
    });

  let target: Promise<GuestMessagesSendTarget> | null = null;
  const refuse = (skipped: string) =>
    build({
      baseUrl: beds24ApiBaseUrl(process.env.BEDS24_API_BASE_URL),
      gate: async () => ({ blocked: false }),
      resolveToken: async () => ({ ok: false, skipped }),
    });
  const run = async <T>(fn: (adapter: GuestMessageChannelAdapter) => Promise<T>): Promise<T> => {
    let resolved: GuestMessagesSendTarget;
    try {
      target ??= resolveGuestMessagesSendTarget(organizationId, supabase);
      resolved = await target;
    } catch (error) {
      target = null;
      console.error("[guest-messages] send target lookup failed", error instanceof Error ? error.message : "unknown");
      return fn(refuse("guest-messages:target-lookup-failed"));
    }
    if (resolved.kind === "env") return runAsBeds24Env(organizationId, () => fn(build()));
    if (resolved.kind === "integration") {
      return withBeds24Credential(resolved.credential, () => fn(build({ baseUrl: resolved.credential.baseUrl })));
    }
    return fn(refuse("guest-messages:no-connection"));
  };

  const receiver = build();
  return {
    provider: "beds24",
    receive: (rawWebhookBody) => receiver.receive(rawWebhookBody),
    send: (items) => run((adapter) => adapter.send(items)),
    markRead: (externalIds) => run((adapter) => adapter.markRead(externalIds)),
  };
}
