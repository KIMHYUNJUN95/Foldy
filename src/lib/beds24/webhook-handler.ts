// Beds24 웹훅 공용 처리기 — 옛 주소 `/api/beds24/webhook`(기본 회사) · 연결 주소 `/api/beds24/webhook/[integrationId]`(PMS 0-C-2a)가 같이 쓴다.
// 라우트는 멈춤 스위치 · 인증만 하고, 받은 뒤의 일은 모두 여기. 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-2a」.
//
// 범위(scope):
//   * home — 옛 주소. 예전 동작 그대로(매핑 우선 · 가격 넘겨주기 · 기록에 회사 없음). 아래 함수에 새 인자를 넘기지 않는다.
//   * integration — 연결 주소. 회사는 연결 줄의 회사로 고정(pinned) · 가격 넘겨주기 없음 · 기록에 회사.
//     `envTokenAllowed` = 그 회사가 기본 회사일 때만 true. false 면 env 토큰(기본 회사 Beds24 계정)을 쓰는 단계를 모두 건너뛴다:
//     확인 읽기(본문을 「확인 못 함」 표시로 적용) · 크레딧 읽기 · 최소숙박 읽기 · 이모지 다시 읽기 · 가격 다시 읽기.
//     그 회사 연결 토큰으로 하는 확인 · 가격은 0-C-2b.

import "server-only";

import { after, NextResponse, type NextRequest } from "next/server";
import { extractBeds24WebhookBookingCandidates } from "@/lib/beds24/booking-payload";
import { processBeds24WebhookBooking, type ProcessWebhookBookingResult } from "@/lib/beds24/process-webhook-booking";
import { extractPriceWebhookSignal, processBeds24PriceWebhook } from "@/lib/beds24/price-webhook";
import { readBeds24OwnBookingId } from "@/lib/beds24/reservation-id";
import { readBeds24AccountCredit } from "@/lib/beds24/account-credit";
import { createBeds24VerifyGate, guardBeds24WebhookBooking, type Beds24VerifyGate } from "@/lib/beds24/webhook-booking-guard";
import {
  recordBeds24WebhookEvent,
  recordBeds24WebhookRejection,
} from "@/lib/beds24/webhook-events";
import { forwardBeds24Delivery, parseForwardTargets } from "@/lib/beds24/webhook-forward";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { logSystemActivities } from "@/lib/activity-log";
import { bookingActivityEntries } from "@/lib/activity-log-model";
import { planAutoMessagesAfterWebhook } from "@/lib/guest-messages/auto-scheduler";
import { copyPendingGuestMessageMedia } from "@/lib/guest-messages/media-copy-server";
import { healEmojiAfterWebhook, type EmojiHealSuspect } from "@/lib/guest-messages/emoji-repair";
import { withGuestMessagesOrganizationCredential } from "@/lib/beds24/sync-targets-server";
import { resolveMessageOrganization } from "@/lib/guest-messages/org-resolve";
import { isWebhookCaptureEnabledForOrg } from "@/lib/org-settings";
import {
  ingestBeds24WebhookMessages,
  prepareCapturedMessagesPayload,
  shouldCaptureWebhookMessages,
  shouldCaptureWebhookMessagesForOrgs,
} from "@/lib/guest-messages/webhook-ingest";

export type Beds24WebhookScope =
  | { kind: "home"; organizationId: string }
  | { kind: "integration"; organizationId: string; integrationId: string; propertyIds: string[]; envTokenAllowed: boolean };

/** 원문 기록 회사 판정 상한(ms) — 넘으면 기록하지 않고 관측 기록을 남긴다(L2). */
const CAPTURE_ORG_LOOKUP_TIMEOUT_MS = 3_000;

/**
 * 한 배달에서 처리할 예약 수 상한(2026-11-26). Beds24 는 보통 한 배달에 예약 하나(그룹 예약도 방마다)를 싣는다.
 * 넘는 것은 처리하지 않고 `over_delivery_cap` 실패로 남긴다 — 매일 정합 작업(`modifiedFrom`)이 복구한다.
 * 실제 상한은 아래 시간 예산이 먼저 건다 — 10 은 확인이 필요 없는 빠른 배달의 행 수 상한이다.
 */
export const BEDS24_WEBHOOK_MAX_BOOKINGS = 10;

/**
 * 처리 중 이 시간을 넘기면 남은 예약은 같은 실패로 넘긴다 — 60초(`maxDuration`)에 잘려 결과 기록까지 잃지 않게.
 * 20초 근거: 예산 직전에 시작한 마지막 한 건이 확인 읽기 5초 + DB 왕복 ~2초 → 루프 최대 ~27초.
 * 응답 뒤(`after()`) 일 = 결과 기록 ~1초 + 메시지 받기 ~3초 + 같은 예약 잠금 기다림 최대 3초(배달 전체 예산,
 * `GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS` — 두 웹훅 주소로 같은 배달이 동시에 올 때 진 쪽만) + 동시에 max(사진 복사 예산 20초 + 마지막 한 장 ~2초,
 * 이모지 다시 읽기 ~17초 = 예산 15초 + 마지막 고치기 · 맞추기 ~2초 — 마감 2초 안에는 새 요청을 시작하지 않는다) ≈ 29초.
 * 합 ~56초 — 60초 안에 ~4초 여유(잠금 기다림은 진 쪽 배달에만 생긴다).
 */
export const BOOKING_LOOP_BUDGET_MS = 20_000;

/**
 * 받은 **가격** 배달을 다른 수신처로 넘긴다 — **기본 꺼짐**. 예약 배달(손님 전화 · 메일 · 주소)은 절대 넘기지 않는다
 * (2026-11-26) — 부르는 쪽이 예약이 없고 가격 신호(`extractPriceWebhookSignal`)가 있을 때만 부른다.
 *
 * 전환일에 Beds24 재고 웹훅의 주인을 우리로 가져오면서 저쪽 프로젝트를 계속 살려두기 위한
 * 스위치다. 설계·근거는 `src/lib/beds24/webhook-forward.ts`.
 *
 * `after()` 로 **응답을 보낸 뒤에** 돈다. 저쪽이 느리거나 죽어도 Beds24 에게는 이미 2xx 를
 * 준 뒤라 재배달이 일어나지 않는다.
 */
function scheduleForward(args: {
  request: NextRequest;
  method: "GET" | "POST";
  rawBody?: string;
  contentType?: string | null;
}) {
  const targets = parseForwardTargets(process.env.BEDS24_PRICE_WEBHOOK_FORWARD_URL);
  if (targets.length === 0) return;

  // `after()` 밖에서 미리 읽어 둔다 — 응답 후에는 요청 객체를 건드릴 수 없다.
  const search = new URLSearchParams(args.request.nextUrl.searchParams);

  after(async () => {
    const outcomes = await forwardBeds24Delivery({
      targets,
      method: args.method,
      search,
      rawBody: args.rawBody,
      contentType: args.contentType,
    });
    const failed = outcomes.filter((outcome) => !outcome.ok);
    if (failed.length > 0) {
      // 주소는 남기지 않는다(경로에 토큰이 들어 있을 수 있다) — 몇 건 실패했는지만 남긴다.
      console.warn("[beds24/webhook] forward failed", {
        total: outcomes.length,
        failed: failed.length,
        statuses: failed.map((outcome) => outcome.status ?? outcome.error),
      });
    }
  });
}

/**
 * 응답 뒤에 할 일 — 건물 다시 읽기(지금 읽기 · 「창이 끝나면 한 번 더 읽기」 둘 다)를 `after()` 로
 * 돌린다(`price-webhook.ts`). Beds24 에는 바로 200 을 준다 — 12개월 읽기를 기다렸다 주면 늦어서
 * 재배달이 온다. 응답에 함수는 싣지 않는다.
 */
function schedulePriceDeferred<T extends object>(result: T) {
  if (!("deferred" in result) || typeof result.deferred !== "function") return result;
  const { deferred, ...rest } = result as T & { deferred: () => Promise<void> };
  after(async () => {
    try {
      await deferred();
    } catch (error) {
      console.error("[beds24/webhook] deferred price refresh failed", error);
    }
  });
  return rest;
}

/** 거절 · 미분류 · 실패 배치 원문 저장 상한(글자). 넘으면 앞부분 표본과 길이만 남긴다(2026-10-26, 실패 배치 2026-11-26). */
const MAX_STORED_REJECTED_BODY_CHARS = 20_000;
const REJECTED_BODY_SAMPLE_CHARS = 4_000;

function capRejectedBody(body: unknown, rawText: string): unknown {
  let serialized: string;
  try {
    serialized = JSON.stringify(body ?? rawText) ?? "";
  } catch {
    serialized = rawText;
  }
  if (serialized.length <= MAX_STORED_REJECTED_BODY_CHARS) return body ?? rawText;
  return {
    truncated: true,
    length: serialized.length,
    sample: serialized.slice(0, REJECTED_BODY_SAMPLE_CHARS),
  };
}

/**
 * 수신한 웹훅 본문을 방어적으로 파싱한다. Beds24 전송은 계정/설정에 따라
 * JSON 으로도, `application/x-www-form-urlencoded` 로도(필드 값 자체가 JSON 문자열인 경우도)
 * 온 적이 있다. 원문 텍스트를 한 번 읽어
 * 두 방식을 모두 시도하므로 수신 경로가 단지
 * 전송 인코딩 때문에 전달을 거부하는 일이 없다.
 */
function parseWebhookBody(raw: string): { body: unknown; parsed: boolean } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { body: null, parsed: false };

  // 1) JSON (Beds24 API v2 웹훅).
  try {
    return { body: JSON.parse(trimmed), parsed: true };
  } catch {
    // 다음 단계로 넘어감
  }

  // 2) 폼 인코딩. 각 필드 값이 JSON 일 수도 있다.
  try {
    const params = new URLSearchParams(trimmed);
    const keys = Array.from(params.keys());
    if (keys.length > 0) {
      const obj: Record<string, unknown> = {};
      for (const [key, value] of params) {
        try {
          obj[key] = JSON.parse(value);
        } catch {
          obj[key] = value;
        }
      }
      return { body: obj, parsed: true };
    }
  } catch {
    // 다음 단계로 넘어감
  }

  return { body: trimmed, parsed: false };
}

/** env 토큰을 쓰지 않는 확인 문 — 늘 닫힘 → 확인 읽기 없이 「확인 못 함」 표시로 적용(크레딧 읽기도 없음). */
const DENIED_VERIFY_GATE: Beds24VerifyGate = { allow: async () => false, tripRateLimit() {} };

/** 다른 회사 연결 주소의 가격 배달 — env 토큰으로 다시 읽지 않고 받기만 한다(그 회사 토큰 가격 읽기는 0-C-2b). */
const PRICE_NOT_PROCESSED_NOTE = "price_delivery_not_processed_for_connection";

function pinnedArgs(scope: Beds24WebhookScope) {
  return scope.kind === "integration" ? { pinOrganization: { propertyIds: scope.propertyIds } } : {};
}
function messagePin(scope: Beds24WebhookScope) {
  return scope.kind === "integration" ? { organizationId: scope.organizationId, propertyIds: scope.propertyIds } : undefined;
}
/**
 * 웹훅 뒤 이모지 복구를 회사마다 그 회사 손님 메시지 자격 범위 안에서(마지막 수정 작은 7) — 범위 없이 부르면 env 토큰 문이 거절한다.
 * 범위를 못 고른 회사(다시 연결 필요 등)는 건너뛴다(다음 이모지 복구 크론이 다시 본다).
 */
export async function healWebhookEmojiInOrganizationScope(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  suspects: readonly EmojiHealSuspect[],
): Promise<void> {
  const byOrganization = new Map<string, EmojiHealSuspect[]>();
  for (const suspect of suspects) byOrganization.set(suspect.organizationId, [...(byOrganization.get(suspect.organizationId) ?? []), suspect]);
  for (const [organizationId, group] of byOrganization) {
    const run = await withGuestMessagesOrganizationCredential(organizationId, () => healEmojiAfterWebhook(supabase, group), supabase);
    if (!run.ok) console.warn("[beds24/webhook] emoji heal skipped — no Beds24 scope", { reason: run.reason });
  }
}

function envTokenAllowed(scope: Beds24WebhookScope) {
  return scope.kind === "home" || scope.envTokenAllowed;
}
function eventOrgArgs(scope: Beds24WebhookScope) {
  return scope.kind === "integration" ? { organizationId: scope.organizationId } : {};
}

/**
 * **재고(가격) 웹훅의 V1 배달** — `GET ?roomId=…&action=…&propId=…`.
 *
 * Beds24 는 재고 웹훅을 `GET` + 질의 파라미터로도 보낸다(저쪽 원본 `functions/index.js`
 * → `priceWebhook`: `const data = method === "GET" ? req.query : req.body`). 여기가 없으면
 * 그런 배달은 **405 로 떨어지고, Beds24 는 실패를 화면에 알려주지 않는다** — 가격 알림이
 * 통째로 사라진 것을 아무도 모른 채 요금이 주기 동기화로만 갱신된다(즉시 → 15분).
 *
 * 예약은 `GET` 으로 오지 않는다. 그래서 여기서는 **가격 배달만** 처리하고, 나머지는
 * 원문을 남긴 뒤 2xx 로 받아준다(재배달 폭주 방지 — `POST` 쪽과 같은 원칙).
 */
export async function handleBeds24WebhookGet(request: NextRequest, scope: Beds24WebhookScope) {
  // 질의 파라미터가 곧 페이로드다. 우리 시크릿은 배달 내용이 아니므로 뺀다.
  const body: Record<string, string> = {};
  for (const [key, value] of request.nextUrl.searchParams) {
    if (key.toLowerCase() === "secret") continue;
    body[key] = value;
  }

  const supabase = getSupabaseServiceClient();
  if (scope.kind === "integration" && !scope.envTokenAllowed && extractPriceWebhookSignal(body)) {
    console.log("[beds24/webhook] price delivery (GET) not processed for connection", { integrationId: scope.integrationId });
    return NextResponse.json({ ok: true, accepted: true, processed: 0, note: PRICE_NOT_PROCESSED_NOTE }, { status: 200 });
  }
  if (scope.kind === "home" && extractPriceWebhookSignal(body)) scheduleForward({ request, method: "GET" });

  const priceResult = await processBeds24PriceWebhook(
    scope.kind === "integration" ? { body, supabase, organizationId: scope.organizationId } : { body, supabase },
  );
  if (priceResult.handled) {
    const price = schedulePriceDeferred(priceResult);
    console.log("[beds24/webhook] price delivery (GET)", price);
    return NextResponse.json({ ok: true, accepted: true, price }, { status: 200 });
  }

  console.warn("[beds24/webhook] GET delivery was not a price signal", { keys: Object.keys(body) });
  await recordBeds24WebhookRejection({
    supabase,
    httpStatus: 200,
    reason: `get_not_price_delivery:${priceResult.reason}`,
    rawBody: capRejectedBody(body, ""),
    contentType: null,
    ...eventOrgArgs(scope),
  });
  return NextResponse.json(
    { ok: true, accepted: true, processed: 0, note: priceResult.reason },
    { status: 200 },
  );
}

/** `startedAt` = 라우트가 요청을 받은 시각(`performance.now()`) — 처리 시간 예산 · 기록 시간에 쓴다. */
export async function handleBeds24WebhookPost(request: NextRequest, scope: Beds24WebhookScope, startedAt: number) {
  const contentType = request.headers.get("content-type");
  const rawText = await request.text();
  const { body } = parseWebhookBody(rawText);

  const supabase = getSupabaseServiceClient();
  const bookingPayloads = extractBeds24WebhookBookingCandidates(body);

  if (scope.kind === "home" && bookingPayloads.length === 0 && extractPriceWebhookSignal(body)) {
    scheduleForward({ request, method: "POST", rawBody: rawText, contentType });
  }
  if (scope.kind === "integration" && !scope.envTokenAllowed && bookingPayloads.length === 0 && extractPriceWebhookSignal(body)) {
    console.log("[beds24/webhook] price delivery not processed for connection", { integrationId: scope.integrationId });
    return NextResponse.json({ ok: true, accepted: true, processed: 0, note: PRICE_NOT_PROCESSED_NOTE }, { status: 200 });
  }

  // 예약이 없는 배달 중 **가격 변경 웹훅**을 먼저 걸러낸다 (2026-09-17).
  //
  // Beds24 는 가격 변경을 같은 엔드포인트로 보내는데 실린 것은 `roomId` 와 `action` 뿐이다.
  // 이걸 「알 수 없는 배달」로 처리하면 (1) 에러 로그가 쌓이고 (2) **요금 표가 갱신되지 않아**
  // 판매 캘린더가 없는 가격을 보여준다.
  // 저쪽도 같은 이유로 `priceWebhook` 을 따로 둔다.
  if (bookingPayloads.length === 0) {
    const priceResult = await processBeds24PriceWebhook(
      scope.kind === "integration" ? { body, supabase, organizationId: scope.organizationId } : { body, supabase },
    );
    if (priceResult.handled) {
      const price = schedulePriceDeferred(priceResult);
      console.log("[beds24/webhook] price delivery", price);
      return NextResponse.json({ ok: true, accepted: true, price }, { status: 200 });
    }
  }

  // 예약을 추출하지 못했다 (파싱 불가 본문이거나 알 수 없는 봉투 형식).
  // 절대 조용히 버리지 말 것: 원문 본문을 저장해 형태를 디버깅하고
  // 전달을 재생할 수 있게 한 뒤, Beds24 가 재시도 폭주를 하지 않도록 ACK 한다. 그 사이 누락된 예약은
  // 매일 하는 정합 작업이 Beds24 API 에서 복구한다.
  if (bookingPayloads.length === 0) {
    console.error("[beds24/webhook] no booking candidates in delivery", {
      contentType,
      topLevelKeys:
        body && typeof body === "object" && !Array.isArray(body)
          ? Object.keys(body as Record<string, unknown>)
          : Array.isArray(body)
            ? "(array)"
            : typeof body,
      // 원문 표본은 남기지 않는다(2026-10-26) — 예약자 개인정보가 로그에 흐르지 않게 키 · 길이만.
      rawLength: rawText.length,
    });
    await recordBeds24WebhookRejection({
      supabase,
      httpStatus: 200,
      reason: "no_booking_candidates",
      rawBody: capRejectedBody(body, rawText),
      contentType,
      ...eventOrgArgs(scope),
    });
    return NextResponse.json(
      { ok: true, accepted: true, processed: 0, note: "no_booking_candidates_captured" },
      { status: 200 },
    );
  }

  const organizationIdDefault = scope.organizationId;

  // 결과는 `bookingPayloads` 와 같은 순서 · 같은 길이다(메시지 받기가 번호로 짝짓는다).
  const results: ProcessWebhookBookingResult[] = [];
  let stale = 0;
  let verified = 0;
  let verifyUnavailableApplied = 0;
  let overCap = 0;
  // 확인하지 못하고 적용한 것 · 없는 예약 취소는 자동 안내를 계획하지 않는다.
  const noAutoMessages = new Set<ProcessWebhookBookingResult>();
  const verifyGate = envTokenAllowed(scope)
    ? createBeds24VerifyGate(async () => (await readBeds24AccountCredit(supabase))?.remaining ?? null)
    : DENIED_VERIFY_GATE;
  for (const [index, payload] of bookingPayloads.entries()) {
    if (index >= BEDS24_WEBHOOK_MAX_BOOKINGS || performance.now() - startedAt > BOOKING_LOOP_BUDGET_MS) {
      overCap += 1;
      results.push({
        ok: false,
        mode: "over_delivery_cap",
        sourceReservationId: readBeds24OwnBookingId(payload),
      });
      continue;
    }
    let guard: Awaited<ReturnType<typeof guardBeds24WebhookBooking>>;
    try {
      guard = await guardBeds24WebhookBooking({
        payload,
        organizationIdDefault,
        supabase,
        gate: verifyGate,
        ...pinnedArgs(scope),
      });
    } catch (error) {
      console.error("[beds24/webhook] booking guard failed", error instanceof Error ? error.message : "unknown");
      results.push({
        ok: false,
        mode: "upsert_failed",
        sourceReservationId: readBeds24OwnBookingId(payload),
        error: "guard_failed",
      });
      continue;
    }
    if (guard.kind === "stale") {
      stale += 1;
      const bookingId = readBeds24OwnBookingId(payload) ?? "";
      console.warn("[beds24/webhook] skip:stale_delivery", {
        bookingId,
        incomingModifiedTime: guard.incomingModifiedTime,
      });
      results.push({
        ok: true,
        mode: "skipped_stale",
        sourceReservationId: bookingId,
        originalReservationId: bookingId,
        mappedStatus: guard.status,
      });
      continue;
    }
    if (guard.kind === "verify_failed") {
      console.warn("[beds24/webhook] skip:verify_failed", {
        bookingId: readBeds24OwnBookingId(payload),
        mode: guard.mode,
        reason: guard.reason,
      });
      results.push({
        ok: false,
        mode: guard.mode,
        sourceReservationId: readBeds24OwnBookingId(payload),
      });
      continue;
    }
    if (guard.verified) verified += 1;
    if (guard.fallback) {
      if (guard.fallback === "verify_unavailable") verifyUnavailableApplied += 1;
      const tag = guard.fallback === "verify_unavailable" ? "verify_unavailable_applied" : "verify_not_found_cancelled";
      console.warn(`[beds24/webhook] ${tag}`, { bookingId: readBeds24OwnBookingId(payload) });
    }
    const unverifiedAt =
      guard.fallback === "verify_unavailable" ? new Date().toISOString() : (guard.carryUnverifiedAt ?? null);
    const result = await processBeds24WebhookBooking({
      payload: guard.payload,
      organizationIdDefault,
      supabase,
      unverifiedAt,
      ...(scope.kind === "integration"
        ? { pinOrganization: { propertyIds: scope.propertyIds }, envTokenAllowed: scope.envTokenAllowed }
        : {}),
    });
    if (guard.fallback) noAutoMessages.add(result);
    results.push(result);
  }
  if (overCap > 0) {
    console.warn("[beds24/webhook] skip:over_delivery_cap", {
      total: bookingPayloads.length,
      skipped: overCap,
    });
  }

  const succeeded = results.filter((result) => result.ok).length;
  const failed = results.length - succeeded;

  // 활동 로그(docs/product/57) — 새 예약 · 변경 · 취소를 시스템(Beds24) 줄로. 응답 뒤에, 실패해도 던지지 않는다.
  const activityEntries = bookingActivityEntries(results, new Date().toISOString());
  if (activityEntries.length > 0) after(() => logSystemActivities(activityEntries).then(() => undefined));

  if (process.env.NODE_ENV === "development") {
    console.log("[beds24/webhook] batch processed", {
      total: results.length,
      succeeded,
      failed,
      modes: results.map((result) => result.mode),
    });
  }

  // 관측성: 배치 결과를 저장해 누락/실패한 예약을 추적할 수 있게 한다
  // (public.beds24_webhook_events 참고). 응답 뒤(`after()`)에 기록하므로
  // 웹훅 지연에 DB 왕복이 더해지지 않는다.
  // 일부 예약 처리에 실패하면 재생/디버깅을 위해 그 원문 본문을 보관한다.
  const anyFailed = failed > 0;
  const durationMs = Math.round(performance.now() - startedAt);
  // 손님 메시지 임시 원문 기록(V1, docs/product/47 §3-4) — `BEDS24_WEBHOOK_CAPTURE_MESSAGES=1` AND 회사 칸일 때만, 메시지가 실린 배달만.
  // 실제 배달 모양을 확인하면 끈다. 표는 같은 beds24_webhook_events(모드 `messages_capture`). 첨부는 길이만, 크기 상한.
  // 실패 배치는 원문(재처리용)을 남기되 거절 배달과 같은 20,000자 상한(2026-11-26).
  // PMS 0-A-1 ④ — env AND 이 배달에 든 회사들의 칸(organization_settings.beds24_webhook_capture_messages). 응답 뒤에 판정한다.
  // 회사 판정이 실패하거나 느리면(CAPTURE_ORG_LOOKUP_TIMEOUT_MS) 기록하지 않고(닫힌 쪽) 관측 기록은 바로 남긴다 — 2026-12-02 검토 L2.
  after(async () => {
    let captureTimer: ReturnType<typeof setTimeout> | undefined;
    const captureMessages = shouldCaptureWebhookMessages(body)
      ? await Promise.race([
          shouldCaptureWebhookMessagesForOrgs({
            body,
            bookingPayloads,
            resolveOrganizationId: async (ids) =>
              (scope.kind === "integration"
                ? await resolveMessageOrganization(supabase, ids, messagePin(scope))
                : await resolveMessageOrganization(supabase, ids)
              ).organizationId,
            orgAllowsCapture: (organizationId) => isWebhookCaptureEnabledForOrg(supabase, organizationId),
          }).catch((error: unknown) => {
            console.error("[beds24/webhook] capture org check failed — not capturing", {
              error: error instanceof Error ? error.name : "unknown",
            });
            return false;
          }),
          new Promise<false>((resolve) => {
            captureTimer = setTimeout(() => {
              console.warn("[beds24/webhook] capture org check timed out — not capturing");
              resolve(false);
            }, CAPTURE_ORG_LOOKUP_TIMEOUT_MS);
          }),
        ]).finally(() => clearTimeout(captureTimer))
      : false;
    const keepRaw = anyFailed || captureMessages;
    await recordBeds24WebhookEvent({
      supabase,
      durationMs,
      httpStatus: anyFailed ? 207 : 200,
      results,
      rawBody: anyFailed
        ? capRejectedBody(body, rawText)
        : captureMessages
          ? prepareCapturedMessagesPayload(body)
          : undefined,
      contentType: keepRaw ? contentType : undefined,
      extraModes: captureMessages ? ["messages_capture"] : undefined,
      ...eventOrgArgs(scope),
    });
  });

  // 손님 메시지 받기(docs/product/47 §4) — 예약 처리가 끝난 뒤, 응답 뒤에. Beds24 를 새로 부르지 않는다(크레딧 0).
  // 안에서 모든 오류를 삼킨다 — 예약 처리 결과 · 웹훅 응답에 영향이 없다. 바깥 try 는 혹시 모를 동기 예외까지 막는다.
  after(async () => {
    try {
      const ingest = await ingestBeds24WebhookMessages({
        supabase,
        body,
        bookingPayloads,
        results,
        pinOrganization: messagePin(scope),
      });
      // 방금 들어온 메시지의 Airbnb 사진만 Foldy 저장소로 복사(47 §5-8) — 밀린 것은 건드리지 않는다(따라잡기 라우트 몫).
      // 조직마다 6개 · 20초, 던지지 않음. Beds24 호출 없음.
      // 같은 때 「?」가 든 새 줄이 들어간 예약만 API 로 한 번 다시 읽어 이모지를 되살린다(47 §4-0-3 — 이벤트 기반, 15초 예산, 던지지 않음).
      await Promise.all([
        (async () => {
          for (const [organizationId, messageIds] of Object.entries(ingest.mediaMessageIds)) {
            await copyPendingGuestMessageMedia(supabase, organizationId, { messageIds, limit: 6, budgetMs: 20_000 });
          }
        })(),
        ingest.emojiSuspects.length > 0 && envTokenAllowed(scope) ? healWebhookEmojiInOrganizationScope(supabase, ingest.emojiSuspects) : null,
      ]);
    } catch (error) {
      console.error("[beds24/webhook] guest message ingest failed", error instanceof Error ? error.message : "unknown");
    }
  });

  // 손님 메시지 자동 안내(docs/product/47 §5-6) — 들어온 예약만 다시 계획한다(날짜 바뀜 · 취소 · 확정 직후). 큐 넣기 · Beds24 호출 없음.
  // 안에서 모든 오류를 삼킨다.
  after(() =>
    planAutoMessagesAfterWebhook(
      supabase,
      results.filter((result) => result.mode !== "skipped_stale" && !noAutoMessages.has(result)),
    ),
  );

  // 부분 실패한 배치를 Beds24 가 전달 실패로 보고 재시도 폭주를 하지 않도록
  // 항상 2xx 로 ACK 한다. 실패한 행은 위에서(응답 뒤) 기록되고
  // 정합 작업이 복구한다.
  return NextResponse.json(
    {
      ok: !anyFailed,
      processed: results.length,
      succeeded,
      failed,
      stale,
      verified,
      verifyUnavailableApplied,
      // 활동 정보(손님 이름 · 방 · 날짜)는 응답에 싣지 않는다 — 활동 로그에만 쓰인다(2026-12-07 검토).
      results: results.map(withoutActivity),
    },
    { status: 200 },
  );
}

function withoutActivity(result: ProcessWebhookBookingResult): ProcessWebhookBookingResult {
  if (!("activity" in result) || result.activity === undefined) return result;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { activity, ...rest } = result;
  return rest;
}
