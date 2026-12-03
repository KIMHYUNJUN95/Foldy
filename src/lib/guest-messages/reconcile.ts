/**
 * 손님 메시지 보정 조회 — 웹훅이 놓친 손님 말을 채운다. docs/product/47-guest-messaging.md §4-0-1 · §4-1(순위 4)
 *
 * **한 번 실행 = 계정 전체를 한 번 읽기**(2026-11-12 검토 반영): `GET /bookings/messages?filter=unread&maxAge=2&page=N` 을 읽고,
 * 예약마다 조직을 정해(웹훅과 같은 매핑 규칙) 웹훅과 **같은 함수**(`ingestConversationMessages`)로 넣는다.
 *
 * 조직 정하기: 매핑(건물 · 객실 → 조직)이 정확히 한 회사면 그 회사. 매핑으로 못 정하면 그 예약의 기존 대화가 있는 조직(하나일 때).
 * 그래도 없으면 **넣지 않는다**(`noOrganization` — 서버 기본값으로 떨어지지 않는다, 2026-12-03 점검 수정 · 과거 가져오기와 같은 규칙).
 * 매핑을 못 읽으면 그 예약은 `failedBookings`(다음 실행이 다시 본다). 매핑 조직과 기존 대화 조직이 다르면 **넣지 않고 로그**(조직 섞임 방지).
 *
 * 크레딧:
 * - Beds24 동기화 멈춤 · 계정 쿨다운이면 부르지 않는다.
 * - 계정 전체 마지막 기록(`readBeds24AccountCredit`, 리셋 전만 믿음)이 남겨 둘 선(`reconcileCreditReserve`) 아래면 부르지 않는다.
 * - 페이지마다 헤더를 기록하고(계정 + 조직 사본, 저크레딧이면 계정 쿨다운), 선 아래로 내려가면 남은 페이지를 미룬다. 429 면 계정 쿨다운.
 * - `last_reconcile_at` 은 한 페이지라도 읽었을 때만, 실패 이유는 `last_reconcile_error`. 페이지 상한에 닿으면 `stoppedEarly: "max_pages"`
 *   (응답에만 — 정상 종료라 `last_reconcile_error` 에는 적지 않는다).
 *
 * 정기 실행: Supabase pg_cron 15분(`202611130006_guest_messages_cron.sql`, 운영 미적용 — 적용은 사용자 허락 뒤).
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { readBeds24AccountCredit } from "@/lib/beds24/account-credit";
import { resolveBeds24AccessToken, type Beds24TokenState } from "@/lib/beds24/access-token";
import { createBeds24LedgerFetch } from "@/lib/beds24/credit-ledger";
import { readBeds24Credits } from "@/lib/beds24/credits";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { activateBeds24Cooldown, getBeds24Cooldown } from "@/lib/beds24/sync-locks";
import { currentBeds24ApiEnv } from "@/lib/beds24/credential-context";
import { beds24DeadlineSignal } from "@/lib/beds24/sync-targets";
import { recordGuestMessageCredit } from "@/lib/guest-messages/adapter-server";
import { normalizeBeds24Message } from "@/lib/guest-messages/beds24-normalize";
import { parseBeds24MessagesPage } from "@/lib/guest-messages/beds24-page";
import { effectiveCreditReserve, knownRemainingCredit } from "@/lib/guest-messages/credit";
import { decideReconcileOrganization } from "@/lib/guest-messages/org-resolve";
import { readMappedOrganizationIds } from "@/lib/beds24/webhook-organization";
import {
  groupMessagesByBooking,
  ingestConversationMessages,
  recordChannelState,
  resolveConversationSeed,
} from "@/lib/guest-messages/store";
import { SETTINGS_LIMITS } from "@/lib/guest-messages/settings-model";
import { readGuestMessageSettings, type NormalizedMessage } from "@/lib/guest-messages/types";
import { warnAssumedUtcTimes } from "@/lib/guest-messages/webhook-ingest";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const RECONCILE_MAX_AGE_DAYS = 2;
export const RECONCILE_MAX_PAGES = 10;

export type ReconcileSkip = "paused" | "cooldown" | "low_credit" | "missing_env" | "token";
/** `max_pages` = 페이지 상한 · `time_budget` = 대상 하나의 시간 몫(PMS 0-C-2b-2)을 다 써 멈춤 — 둘 다 실패 · 오류 표시가 아니다(다음 실행이 이어 읽음). */
export type ReconcileStop = "low_credit" | "rate_limited" | "http_error" | "request_error" | "max_pages" | "time_budget";

export type ReconcileResult = {
  attempted: boolean;
  skipped: ReconcileSkip | null;
  pages: number;
  fetched: number;
  stoppedEarly: ReconcileStop | null;
  creditsRemaining: number | null;
  organizations: Record<string, { inserted: number; merged: number }>;
  otherOrganization: number;
  noOrganization: number;
  organizationMismatch: number;
  failedBookings: number;
  assumedUtcTimes: number;
};

export async function reconcileGuestMessages(
  organizationIds: readonly string[],
  deps: {
    supabase?: SupabaseClient<Database>;
    fetchImpl?: typeof fetch;
    resolveToken?: () => Promise<Beds24TokenState>;
    baseUrl?: string | null;
    now?: () => Date;
    maxPages?: number;
    /** 이 대상의 마감(`clock` 시계, PMS 0-C-2b-2). 지나면 다음 페이지를 읽지 않고 `time_budget` 으로 멈춘다. */
    deadlineMs?: number;
    clock?: () => number;
  } = {},
): Promise<ReconcileResult> {
  const supabase = deps.supabase ?? getSupabaseServiceClient();
  const fetchImpl =
    deps.fetchImpl ??
    createBeds24LedgerFetch({
      feature: "guest_messages",
      action: "messages.reconcile",
      job: "guest_messages_reconcile",
      organizationId: organizationIds.length === 1 ? organizationIds[0] : null,
    });
  const now = deps.now ?? (() => new Date());
  const maxPages = deps.maxPages ?? RECONCILE_MAX_PAGES;
  const result: ReconcileResult = {
    attempted: false,
    skipped: null,
    pages: 0,
    fetched: 0,
    stoppedEarly: null,
    creditsRemaining: null,
    organizations: Object.fromEntries(organizationIds.map((id) => [id, { inserted: 0, merged: 0 }])),
    otherOrganization: 0,
    noOrganization: 0,
    organizationMismatch: 0,
    failedBookings: 0,
    assumedUtcTimes: 0,
  };

  const finish = async () => {
    const nowIso = now().toISOString();
    // 페이지 상한(max_pages) · 시간 몫(time_budget)은 정상 종료 — 장애 칸에 적지 않는다(화면이 빨간 오류로 보임, 다음 실행이 이어 읽음).
    const stop = result.stoppedEarly === "max_pages" || result.stoppedEarly === "time_budget" ? null : result.stoppedEarly;
    const error = stop ?? result.skipped ?? (result.failedBookings > 0 ? "failed_bookings" : null);
    for (const organizationId of organizationIds) {
      await recordChannelState(supabase, organizationId, {
        ...(result.pages > 0 ? { last_reconcile_at: nowIso } : {}),
        last_reconcile_error: error,
      });
    }
    return result;
  };

  const baseUrl = (deps.baseUrl !== undefined ? deps.baseUrl : currentBeds24ApiEnv()?.baseUrl ?? null)?.replace(/\/$/, "");
  if (!baseUrl) {
    result.skipped = "missing_env";
    return finish();
  }
  if (isBeds24SyncPaused()) {
    result.skipped = "paused";
    return finish();
  }
  const cooldown = await getBeds24Cooldown(supabase);
  if (cooldown.active) {
    result.skipped = "cooldown";
    return finish();
  }

  // 남겨 둘 선 — 한 회사만 보는 실행(「지금 확인하기」)은 그 회사 값, 여러 회사 실행은 플랫폼 기본값(`reconcileCreditReserve`).
  const states =
    organizationIds.length === 1
      ? await supabase
          .from("guest_message_channel_state")
          .select("organization_id, settings, night_pause, credit_reserve, stall_hours")
          .eq("organization_id", organizationIds[0])
      : { data: [] };
  const reserve = reconcileCreditReserve(
    organizationIds.length,
    ((states.data ?? []) as Array<Parameters<typeof readGuestMessageSettings>[0]>)[0] ?? null,
  );

  const nowMs = now().getTime();
  const account = await readBeds24AccountCredit(supabase, nowMs);
  const remainingBefore = knownRemainingCredit(account, nowMs);
  if (remainingBefore !== null && remainingBefore < reserve) {
    result.skipped = "low_credit";
    result.creditsRemaining = remainingBefore;
    return finish();
  }

  const token = await (deps.resolveToken ?? (() => resolveBeds24AccessToken("guest-messages-reconcile")))();
  if (!token.ok) {
    result.skipped = "token";
    return finish();
  }
  result.attempted = true;

  const collected: NormalizedMessage[] = [];
  const clock = deps.clock ?? (() => performance.now());
  for (let page = 1; page <= maxPages; page += 1) {
    if (deps.deadlineMs !== undefined && clock() > deps.deadlineMs) {
      result.stoppedEarly = "time_budget";
      break;
    }
    const url = `${baseUrl}/bookings/messages?filter=unread&maxAge=${RECONCILE_MAX_AGE_DAYS}&page=${page}`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: "application/json", token: token.token },
        cache: "no-store",
        // 요청 하나가 대상 몫을 넘기지 않게 — min(30초, 남은 몫)(PMS 0-C-2b-2 수정 E).
        ...(deps.deadlineMs !== undefined ? { signal: beds24DeadlineSignal(deps.deadlineMs, clock) } : {}),
      });
    } catch (error) {
      const timedOut =
        deps.deadlineMs !== undefined && error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      result.stoppedEarly = timedOut ? "time_budget" : "request_error";
      break;
    }
    const headerCredit = readBeds24Credits(response.headers);
    const pageMs = now().getTime();
    const credit = {
      remaining: headerCredit.remaining,
      resetsAt: headerCredit.resetsIn !== null ? pageMs + headerCredit.resetsIn * 1000 : null,
      requestCost: headerCredit.requestCost,
      ...(headerCredit.limit !== undefined ? { limit: headerCredit.limit } : {}),
    };
    await recordGuestMessageCredit(supabase, organizationIds, credit, "guest-messages-reconcile", pageMs);
    result.creditsRemaining = credit.remaining;
    if (response.status === 429) {
      await activateBeds24Cooldown(supabase, { reason: "rate_limit", resetInSec: headerCredit.resetsIn });
      result.stoppedEarly = "rate_limited";
      break;
    }
    if (!response.ok) {
      result.stoppedEarly = "http_error";
      break;
    }
    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    const parsed = parseBeds24MessagesPage(json);
    result.pages += 1;
    const receivedAt = now().toISOString();
    for (const row of parsed.rows) {
      const message = normalizeBeds24Message(row, { receivedAt });
      if (message) collected.push(message);
    }
    if (!parsed.nextPageExists) break;
    if (page === maxPages) {
      result.stoppedEarly = "max_pages";
      break;
    }
    const remaining = knownRemainingCredit(credit, pageMs);
    if (remaining !== null && remaining < reserve) {
      result.stoppedEarly = "low_credit";
      break;
    }
  }
  result.fetched = collected.length;
  result.assumedUtcTimes = warnAssumedUtcTimes(collected, "reconcile");

  const wanted = new Set(organizationIds);
  for (const [providerBookingId, group] of groupMessagesByBooking(collected)) {
    const first = group[0];
    try {
      const mapped = await readMappedOrganizationIds(
        supabase,
        { externalPropertyId: first.externalPropertyId, externalRoomId: first.externalRoomId },
        { strict: true },
      );
      const existing = await supabase
        .from("guest_conversations")
        .select("organization_id")
        .eq("provider", "beds24")
        .eq("provider_booking_id", providerBookingId);
      if (existing.error) throw new Error(`conversation owner lookup failed: ${existing.error.message}`);
      const decision = decideReconcileOrganization({
        mapped,
        existing: ((existing.data ?? []) as Array<{ organization_id: string }>).map((row) => row.organization_id),
      });
      if (decision.mismatch) {
        result.organizationMismatch += group.length;
        console.warn("[guest-messages/reconcile] organization mismatch — skipped", { providerBookingId });
        continue;
      }
      const organizationId = decision.organizationId;
      if (!organizationId) {
        result.noOrganization += group.length;
        continue;
      }
      if (!wanted.has(organizationId)) {
        result.otherOrganization += group.length;
        continue;
      }
      const seed = await resolveConversationSeed(supabase, {
        organizationId,
        providerBookingId,
        booking: null,
        externalPropertyId: first.externalPropertyId,
        externalRoomId: first.externalRoomId,
      });
      const ingest = await ingestConversationMessages(supabase, {
        organizationId,
        provider: "beds24",
        providerBookingId,
        seed,
        messages: group,
        now: now(),
      });
      const bucket = result.organizations[organizationId] ?? { inserted: 0, merged: 0 };
      bucket.inserted += ingest.inserted;
      bucket.merged += ingest.merged;
      result.organizations[organizationId] = bucket;
    } catch (error) {
      result.failedBookings += 1;
      console.error("[guest-messages/reconcile] booking ingest failed", {
        providerBookingId,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  return finish();
}

/**
 * 보정 조회가 남겨 둘 크레딧 선. Beds24 계정 하나를 모든 회사가 같이 쓰는 지금 구조에서, 여러 회사를 한 번에 읽는 실행은
 * **플랫폼 기본값**만 쓴다 — 한 회사가 선을 높여도(최대 150) 다른 회사의 받기 보정을 멈추지 않게(2026-12-03 점검 수정).
 * 회사 값은 그 회사 차례에서만: 한 회사 실행(「지금 확인하기」) · 발송 큐 · 과거 가져오기 · 이모지 되살리기.
 * 어느 쪽이든 서버 상한(`SETTINGS_LIMITS.reserveMax`)으로 자르고, 계정 저크레딧 선 아래로는 내리지 않는다.
 */
export function reconcileCreditReserve(
  organizationCount: number,
  singleOrganizationState: Parameters<typeof readGuestMessageSettings>[0],
): number {
  const base = readGuestMessageSettings(null).creditReserve;
  const chosen = organizationCount === 1 ? readGuestMessageSettings(singleOrganizationState).creditReserve : base;
  return effectiveCreditReserve(Math.min(chosen, SETTINGS_LIMITS.reserveMax));
}

/** 라우트가 실패로 볼 결과인가. */
export function isReconcileFailure(result: ReconcileResult): boolean {
  return (
    result.stoppedEarly === "http_error" ||
    result.stoppedEarly === "request_error" ||
    result.skipped === "token" ||
    result.failedBookings > 0
  );
}
