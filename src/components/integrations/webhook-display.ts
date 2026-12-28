import type {
  activateNotificationWebhook,
  changeNotificationWebhookUrl,
  createNotificationWebhook,
  listNotificationWebhookDeliveries,
  loadNotificationWebhooks,
  NotificationWebhookView,
  removeNotificationWebhook,
  resendNotificationWebhookDelivery,
  resumeNotificationWebhookAfterTest,
  rotateNotificationWebhookSecret,
  sendNotificationWebhookTest,
  WebhookDeliveryCursor,
  WebhookDeliveryView,
  WebhookStatus,
  WebhookTestResult,
} from "@/actions/notification-webhooks";
import {
  buildWebhookBody,
  WEBHOOK_EVENT_FIELDS,
  WEBHOOK_TEST_EVENT,
  webhookEventCarriesBooking,
  type WebhookService,
} from "@/lib/notification-channels/webhook-payload";
import type { WebhookDictionary, WebhookErrorKey, WebhookReasonKey } from "@/lib/webhook-i18n";
import { zonedDateOf } from "@/lib/zoned-date";

/**
 * 웹훅 화면이 「무엇을 어떻게 보일지」 정하는 규칙(0-I D · 56b §6) — 순수하다(테스트: `webhook-ui-display.test.ts`).
 * 화면(목록 · 추가 · 상세 · 발송 기록)은 여기 값만 그린다. 막는 것은 서버 액션이 한다.
 */

// ── 서버 액션의 실패 코드가 문구 표에 모두 있는지(타입으로 막는다) ─────────────────────────
type Failure<T extends (...args: never[]) => Promise<unknown>> = Extract<Awaited<ReturnType<T>>, { ok: false }> extends { error: infer E } ? E : never;
type ActionError =
  | Failure<typeof loadNotificationWebhooks>
  | Failure<typeof createNotificationWebhook>
  | Failure<typeof activateNotificationWebhook>
  | Failure<typeof sendNotificationWebhookTest>
  | Failure<typeof resumeNotificationWebhookAfterTest>
  | Failure<typeof changeNotificationWebhookUrl>
  | Failure<typeof rotateNotificationWebhookSecret>
  | Failure<typeof removeNotificationWebhook>
  | Failure<typeof listNotificationWebhookDeliveries>
  | Failure<typeof resendNotificationWebhookDelivery>;
type Missing = Exclude<ActionError, WebhookErrorKey>;
// 액션에 새 실패 코드가 생기면 여기서 타입 오류가 난다 — `webhook-i18n.ts` 에 문구를 더한다.
const ALL_ACTION_ERRORS_HAVE_COPY: [Missing] extends [never] ? true : never = true;
void ALL_ACTION_ERRORS_HAVE_COPY;

export const WEBHOOK_ERROR_KEYS: readonly WebhookErrorKey[] = [
  "forbidden",
  "load_failed",
  "invalid_url",
  "not_https",
  "address_not_allowed",
  "rate_limited",
  "test_failed",
  "invalid_name",
  "limit",
  "save_failed",
  "not_found",
  "test_required",
  "daily_limit",
  "failed",
  "overlap_active",
  "still_open",
  "webhook_not_active",
];
const ERROR_KEY_SET = new Set<string>(WEBHOOK_ERROR_KEYS);

/** 실패 코드 → 문구 키. 모르는 코드는 `failed`(뜻 없는 코드를 화면에 내지 않는다). */
export function webhookErrorKey(code: string | null | undefined): WebhookErrorKey {
  return code && ERROR_KEY_SET.has(code) ? (code as WebhookErrorKey) : "failed";
}

export function webhookErrorText(copy: WebhookDictionary, code: string | null | undefined): string {
  return copy.errors[webhookErrorKey(code)];
}

// ── 목록 · 추가 ───────────────────────────────────────────────────────────────

/** 목록에 보일 웹훅 — 만드는 중(draft)은 숨긴다. */
export function listedWebhooks<T extends { status: WebhookStatus }>(webhooks: readonly T[]): T[] {
  return webhooks.filter((hook) => hook.status !== "draft");
}

/**
 * 「채널 추가」의 웹훅 선택 — 줄을 숨기지 않고 막은 까닭을 보인다.
 * `failed` = 웹훅을 못 읽음(몇 개인지 몰라 추가를 받지 않는다) · 아니면 회사 한도(서버 `limit`).
 * `count` 는 한 번이라도 켠 웹훅 수 — 만드는 중(초안)은 자리를 쓰지 않는다(서버와 같은 셈).
 */
export function webhookAddState(count: number, limit: number, failed = false): { disabled: boolean; reason: "limit" | "load_failed" | null } {
  if (failed) return { disabled: true, reason: "load_failed" };
  return count >= limit ? { disabled: true, reason: "limit" } : { disabled: false, reason: null };
}

/** 「웹훅 길부터」 열 수 있는지 — 추가 흐름 · 목록 칠하기 · 「연결하기」가 같은 판정을 쓴다(막혔으면 서비스 선택부터). */
export function webhookPathOpens(config: { hooks: ReadonlyArray<{ status: WebhookStatus }>; limit: number; failed: boolean } | undefined): boolean {
  if (!config) return false;
  return !webhookAddState(listedWebhooks(config.hooks).length, config.limit, config.failed).disabled;
}

/**
 * 웹훅 목록의 「웹훅 추가」 — 바꿀 권한이 없으면 숨김, 못 읽었거나(웹훅 · 채널 설정) 한도에 닿았으면 막은 까닭, 아니면 연다.
 * 막힘 판정은 `webhookAddState` 그대로.
 */
export function webhookListAdd(input: { canManage: boolean; count: number; limit: number; failed: boolean; settingsLoaded: boolean }): "hidden" | "open" | "load_failed" | "limit" {
  if (!input.canManage) return "hidden";
  const state = webhookAddState(input.count, input.limit, input.failed || !input.settingsLoaded);
  return state.disabled ? (state.reason ?? "limit") : "open";
}

/** 상세 주소에 웹훅이 없을 때 — 못 읽은 것(`load_failed`)과 정말 없는 것(`not_found`)을 가른다. */
export function webhookMissKind(failed: boolean, settingsLoaded = true): "load_failed" | "not_found" {
  return failed || !settingsLoaded ? "load_failed" : "not_found";
}

/**
 * 「완료」(켜기) 한 번 — 켜는 동안에는 「떠날 때 초안 지우기」 대상에서 뺀다(`claim.current = null`).
 * - 성공: 지우지 않는다. 그사이 화면을 닫았으면 다음 화면으로 옮기지도 않는다(`left`).
 * - 실패 응답: 화면에 있으면 초안을 다시 잡고(`claim`), 이미 닫았으면 그 초안을 지운다(지울 사람이 없으므로).
 * - 응답이 없음(예외 · 네트워크): 이미 켜졌을 수 있으므로 지우지도, 다시 잡지도 않는다.
 */
export async function finishWebhookDraft(deps: {
  id: string;
  claim: { current: string | null };
  activate: (id: string) => Promise<{ ok: true } | { ok: false; error?: string | null }>;
  mounted: () => boolean;
  discard: (id: string) => void;
}): Promise<{ kind: "done" } | { kind: "left" } | { kind: "failed"; error: string }> {
  const { id, claim } = deps;
  claim.current = null;
  let result: { ok: true } | { ok: false; error?: string | null };
  try {
    result = await deps.activate(id);
  } catch {
    return deps.mounted() ? { kind: "failed", error: "failed" } : { kind: "left" };
  }
  if (result.ok) return deps.mounted() ? { kind: "done" } : { kind: "left" };
  if (!deps.mounted()) {
    deps.discard(id);
    return { kind: "left" };
  }
  claim.current = id;
  return { kind: "failed", error: result.error ?? "failed" };
}

/** 「완료」(켜기) 실패 글 — 그사이 한도가 찼으면(`limit`) 몇 개까지인지 적는다. */
export function activateFailureText(copy: WebhookDictionary, error: string | null | undefined, limit: number): string {
  return error === "limit" ? copy.limitReason.replace("{n}", String(limit)) : webhookErrorText(copy, error);
}

export type WebhookLogoKind = "zapier" | "make" | "generic";

/** 로고 — 서버가 정한 `service` 로만 고른다(주소를 화면에서 다시 읽지 않는다). */
export function webhookLogoKind(service: WebhookService | null | undefined): WebhookLogoKind {
  return service === "zapier" || service === "make" ? service : "generic";
}

export function webhookDisplayName(hook: { displayName: string; urlHost: string }, fallback: string): string {
  return hook.displayName.trim() || hook.urlHost || fallback;
}

/** 상태 점 — 켜져 있으면 「연결됨」, 멈췄으면(직접 · 자동) 「발송 중지됨」. */
export function webhookTone(status: WebhookStatus): "connected" | "failing" {
  return status === "active" ? "connected" : "failing";
}

export function webhookIsStopped(status: WebhookStatus): boolean {
  return status === "paused" || status === "paused_auto";
}

// ── 실패 사유 ────────────────────────────────────────────────────────────────

const REASON_OF: Readonly<Record<string, WebhookReasonKey>> = {
  timeout: "timeout",
  connect_failed: "connect_failed",
  address_not_allowed: "address_not_allowed",
  blocked_address: "address_not_allowed",
  dns_failed: "address_not_allowed",
  invalid_url: "invalid_url",
};

export type WebhookFailure = { kind: "response"; code: number } | { kind: "reason"; key: WebhookReasonKey };

/** 응답 코드가 있으면 「응답 404」, 없으면 짧은 오류 코드에서 사유를 고른다(`http_500` 꼴도 응답으로 읽는다). */
export function webhookFailureOf(input: { responseCode: number | null; errorCode: string | null }): WebhookFailure {
  if (input.responseCode !== null) return { kind: "response", code: input.responseCode };
  const http = /^http_(\d{3})$/.exec(input.errorCode ?? "");
  if (http) return { kind: "response", code: Number(http[1]) };
  return { kind: "reason", key: REASON_OF[input.errorCode ?? ""] ?? "other" };
}

export function failureShort(copy: WebhookDictionary, failure: WebhookFailure): string {
  return failure.kind === "response" ? copy.response.replace("{code}", String(failure.code)) : copy.reasons[failure.key];
}

/** 테스트 결과 한 줄 — `variant` = 추가 · URL 변경의 칸 아래 글(`field`) / 결과 한 줄(`toast`). */
export function testResultText(copy: WebhookDictionary, test: WebhookTestResult, variant: "field" | "toast"): string {
  if (test.sent && variant === "toast") return copy.testOk.replace("{code}", String(test.responseCode ?? 200));
  const failure = webhookFailureOf(test);
  if (failure.kind === "response") {
    return (variant === "field" ? copy.testFailedResponse : copy.testFailResponse).replace("{code}", String(failure.code));
  }
  return (variant === "field" ? copy.testFailedReason : copy.testFailReason).replace("{reason}", copy.reasons[failure.key]);
}

/**
 * 멈춤 안내에 「마지막 응답」을 보일지 — 마지막 실패가 마지막 성공보다 **뒤**일 때만.
 * (성공한 적이 없으면 실패가 마지막이다.)
 */
export function shownLastFailure(hook: Pick<NotificationWebhookView, "lastFailure" | "lastSuccessAt">): WebhookFailure | null {
  const failure = hook.lastFailure;
  if (!failure) return null;
  if (hook.lastSuccessAt && Date.parse(failure.at) <= Date.parse(hook.lastSuccessAt)) return null;
  return webhookFailureOf(failure);
}

export type WebhookStopNotice = { body: string };

/** 두 문장을 한 문단으로 — 「。」로 끝나는 말(일본어)은 붙이고, 아니면 한 칸 띄운다. */
function joinSentences(first: string, second: string): string {
  return first.endsWith("。") ? `${first}${second}` : `${first} ${second}`;
}

/**
 * 멈춤 안내 첫 문단 — 멈춘 까닭(3일 실패 · 410 · 직접) 뒤에 마지막 응답을 붙인다. 켜져 있으면 null.
 * `when` = 회사 시간대로 적은 멈춘 시각. 모르면(null · 빈 글) 시각 없는 문장을 쓴다(「에 중지했습니다」처럼 깨지지 않게).
 */
export function webhookStopNotice(
  copy: WebhookDictionary,
  hook: Pick<NotificationWebhookView, "status" | "pausedReason" | "lastFailure" | "lastSuccessAt">,
  when: string | null,
): WebhookStopNotice | null {
  if (!webhookIsStopped(hook.status)) return null;
  const at = when?.trim() ?? "";
  const reason = hook.pausedReason === "gone_410" ? "gone" : hook.pausedReason === "failing_3d" ? "failing" : "manual";
  const body = at
    ? { gone: copy.stopGone410, failing: copy.stopFailing3d, manual: copy.stopManual }[reason].replace("{when}", at)
    : { gone: copy.stopGone410NoTime, failing: copy.stopFailing3dNoTime, manual: copy.stopManualNoTime }[reason];
  const failure = shownLastFailure(hook);
  // 410 으로 멈춘 것은 본문이 이미 응답을 말한다 — 같은 말을 두 번 하지 않는다.
  if (!failure || (reason === "gone" && failure.kind === "response" && failure.code === 410)) return { body };
  const last =
    failure.kind === "response"
      ? copy.stopLastResponse.replace("{code}", String(failure.code))
      : copy.stopLastReason.replace("{reason}", copy.reasons[failure.key]);
  return { body: joinSentences(body, last) };
}

// ── 상세 · 발송 기록 ───────────────────────────────────────────────────────────

/** 「최근 7일 N건 · 실패 M건」 — 집계를 못 읽었으면(null) 그 줄만 숨긴다. */
export function recentLine(copy: WebhookDictionary, recent7d: { total: number; failed: number } | null): string | null {
  return recent7d ? copy.logRecent.replace("{total}", String(recent7d.total)).replace("{failed}", String(recent7d.failed)) : null;
}

/** 「실패」 필터 글 — 건수를 못 읽었으면(null) 숫자 없이. */
export function failedFilterLabel(copy: WebhookDictionary, failedCount: number | null): string {
  return failedCount === null ? copy.filterFailed : copy.filterFailedCount.replace("{n}", String(failedCount));
}

/**
 * 「다음 시도」 시각 — 회사 시간대로 오늘이면 시각만(「오전 11:07」), 다른 날이면 날짜까지.
 * 글 모양은 화면이 넘긴다(`fmt`) — 여기는 어느 쪽을 쓸지만 정한다.
 */
export function nextTryWhen(
  nextAttemptAt: string | null,
  now: number,
  timezone: string,
  fmt: { time: (at: Date) => string; dayTime: (at: Date) => string },
): string | null {
  if (!nextAttemptAt) return null;
  const at = new Date(nextAttemptAt);
  if (Number.isNaN(at.getTime())) return null;
  return zonedDateOf(at.getTime(), timezone) === zonedDateOf(now, timezone) ? fmt.time(at) : fmt.dayTime(at);
}

// ── 발송 기록 목록의 상태 ──────────────────────────────────────────────────────

export type WebhookLogFilter = "all" | "failed";

export type WebhookLogState = {
  filter: WebhookLogFilter;
  rows: WebhookDeliveryView[];
  cursor: WebhookDeliveryCursor | null;
  failedCount: number | null;
  rejectedToday: number;
  status: "loading" | "ready" | "error";
  error: string | null;
  /** 「더 보기」만 실패했을 때 — 받은 줄은 그대로 두고 아래에 이 글과 다시 시도 단추를 둔다. */
  moreError: string | null;
};

export const EMPTY_LOG: WebhookLogState = { filter: "all", rows: [], cursor: null, failedCount: null, rejectedToday: 0, status: "loading", error: null, moreError: null };

export type WebhookLogPage = {
  deliveries: WebhookDeliveryView[];
  hasMore: boolean;
  nextCursor: WebhookDeliveryCursor | null;
  failedCount: number | null;
  rejectedToday: number;
};

/** 한 장을 받았다 — `more` 면 이어 붙이고, 아니면 갈아 끼운다. */
export function logLoaded(prev: WebhookLogState, filter: WebhookLogFilter, more: boolean, page: WebhookLogPage): WebhookLogState {
  return {
    filter,
    rows: more ? [...prev.rows, ...page.deliveries] : page.deliveries,
    cursor: page.hasMore ? page.nextCursor : null,
    failedCount: page.failedCount,
    rejectedToday: page.rejectedToday,
    status: "ready",
    error: null,
    moreError: null,
  };
}

/** 읽기 실패 — 「더 보기」(`more`)가 실패한 것이면 받은 줄 · 다음 장 자리를 그대로 두고 아래 한 줄만 바꾼다. */
export function logLoadFailed(prev: WebhookLogState, filter: WebhookLogFilter, more: boolean, error: string): WebhookLogState {
  if (more) return { ...prev, status: "ready", moreError: error };
  return { ...prev, filter, status: "error", error, moreError: null };
}


/** 재발송 뒤 다시 읽기가 실패했을 때 — 보이던 줄은 그대로 둔다(알림은 토스트). 그사이 필터를 바꿔 줄이 없으면 목록 자리에 오류. */
export function logReloadFailed(prev: WebhookLogState, filter: WebhookLogFilter, error: string): WebhookLogState {
  if (prev.status === "ready" && prev.filter === filter) return prev;
  return logLoadFailed(prev, filter, false, error);
}

/**
 * 발송 기록의 요청 차례 — 늦게 온 앞 응답을 버리고, 「지금 필터」를 기억한다.
 * 재발송처럼 한참 뒤 다시 읽는 곳은 단추를 누를 때의 필터가 아니라 `filter()` 를 쓴다(그사이 바꾼 필터를 덮지 않게).
 */
export function createLogTracker(initial: WebhookLogFilter = "all") {
  let seq = 0;
  let current = initial;
  return {
    begin(filter: WebhookLogFilter): number {
      current = filter;
      seq += 1;
      return seq;
    },
    isCurrent: (token: number) => token === seq,
    filter: () => current,
  };
}

/** 「오늘 N건은 하루 한도를 넘어 발송하지 않음」 — 0건이면 숨긴다. */
export function rejectedTodayLine(copy: WebhookDictionary, rejectedToday: number): string | null {
  return rejectedToday > 0 ? copy.rejectedToday.replace("{n}", String(rejectedToday)) : null;
}

export type DeliveryTone = "sent" | "failed" | "wait" | "not_sent" | "pending";

/** 「발송 실패」는 재시도가 모두 끝난 뒤에만 — 그 전에는 「재시도 대기」. */
export function deliveryTone(status: string): DeliveryTone {
  switch (status) {
    case "sent":
      return "sent";
    case "failed":
      return "failed";
    case "retry_wait":
      return "wait";
    case "not_sent":
      return "not_sent";
    default:
      return "pending";
  }
}

export function deliveryStatusLabel(copy: WebhookDictionary, tone: DeliveryTone): string {
  return { sent: copy.statusSent, failed: copy.statusFailed, wait: copy.statusWait, not_sent: copy.statusNotSent, pending: copy.statusPending }[tone];
}

/** 재발송 단추 — 끝났는데 받는 쪽에 가지 않은 줄(실패 · 발송 안 함)에만. 테스트 줄에는 두지 않는다. */
export function deliveryCanResend(delivery: Pick<WebhookDeliveryView, "status" | "eventKey">, canManage: boolean): boolean {
  if (!canManage || delivery.eventKey === WEBHOOK_TEST_EVENT) return false;
  return delivery.status === "failed" || delivery.status === "not_sent";
}

export function deliveryEventTitle(copy: WebhookDictionary, eventKey: string, eventTitles: Readonly<Record<string, string>>): string {
  return eventKey === WEBHOOK_TEST_EVENT ? copy.testEvent : eventTitles[eventKey] ?? eventKey;
}

/**
 * 발송 기록 한 줄의 둘째 줄 조각 — 시각 · 결과(응답 · 사유) · 다음 시도 / 시도 횟수 · 재발송 표시.
 * 시각은 화면이 회사 시간대로 적어 넘긴다(`time` · `nextTry`).
 */
export function deliveryParts(
  copy: WebhookDictionary,
  delivery: Pick<WebhookDeliveryView, "status" | "responseCode" | "errorCode" | "attempts" | "isResend">,
  when: { time: string; nextTry: string | null },
): string[] {
  const tone = deliveryTone(delivery.status);
  const parts = [when.time];
  if (tone === "sent") {
    if (delivery.responseCode !== null) parts.push(copy.response.replace("{code}", String(delivery.responseCode)));
  } else if (tone === "failed" || tone === "wait") {
    if (delivery.responseCode !== null || delivery.errorCode) parts.push(failureShort(copy, webhookFailureOf(delivery)));
    if (tone === "wait" && when.nextTry) parts.push(copy.nextTry.replace("{when}", when.nextTry));
    if (tone === "failed" && delivery.attempts > 0) parts.push(copy.tries.replace("{n}", String(delivery.attempts)));
  }
  if (delivery.isResend) parts.push(copy.resendTag);
  return parts;
}

// ── 발송 데이터 예시(미리보기) ─────────────────────────────────────────────────────

const SAMPLE_AT = new Date("2030-01-15T01:00:00.000Z");
const SAMPLE_TEXT: Readonly<Record<string, string>> = { buildingName: "Sample Building", roomLabel: "101" };

/**
 * 「발송 데이터 예시」 — 실제 본문을 만드는 함수(`buildWebhookBody`)에 보기 값을 넣어 만든다. 그래서 칸 이름 · 모양이 실제 발송과 같다.
 * 값은 모두 보기 값(회사 데이터 없음). 「예약 정보 포함」을 켠 예약 알림에만 `data.booking` 이 붙는다.
 */
export function webhookPreviewJson(eventKey: string, org: { timezone: string; currencyCode: string }, includeBookingDetails: boolean): string {
  const payload: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(WEBHOOK_EVENT_FIELDS[eventKey] ?? {})) {
    payload[key] = kind === "date" ? "2030-01-15" : kind === "number" ? 1 : kind === "boolean" ? true : SAMPLE_TEXT[key] ?? "sample";
  }
  const body = buildWebhookBody({
    eventKey,
    payload,
    occurredAt: SAMPLE_AT,
    org,
    includeBookingDetails,
    booking: webhookEventCarriesBooking(eventKey)
      ? { reservationNumber: "SAMPLE-0001", guestName: "Sample Guest", amount: 12000, adults: 2, children: 0, checkInDate: "2030-01-15", checkOutDate: "2030-01-17", channel: "Sample" }
      : null,
  });
  return JSON.stringify(body, null, 2);
}

/** 웹훅 목록의 막힘 까닭 줄(`id="itg-webhook-blocked"`)이 그려지는지 — 막혔고, 못 읽었거나 까닭 글이 있을 때. `webhook-list-panel.tsx` 와 같은 조건. */
export function webhookBlockedNoteShown(data: { add: "hidden" | "open" | "blocked"; failed: boolean; blockedText: string | null }): boolean {
  return data.add === "blocked" && (data.failed || Boolean(data.blockedText));
}
