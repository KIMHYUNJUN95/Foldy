import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import type { Database } from "@/types/database";
import { recordBeds24AccountCredit } from "@/lib/beds24/account-credit";
import { readBeds24Credits } from "@/lib/beds24/credits";
import { resolveCooldownSeconds } from "@/lib/beds24/sync-locks";
import {
  currentBeds24Credential,
  currentBeds24EnvOrganizationId,
  withBeds24EnvScope,
} from "@/lib/beds24/credential-context";
import { beds24EnvTokenAdopted } from "@/lib/beds24/env-adopt-guard";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { beds24IntegrationCredentialKey } from "@/lib/beds24/integration-rules";
import {
  BEDS24_DEFAULT_CREDENTIAL_KEY,
  type Beds24CreditActor,
  type Beds24CreditCallContext,
  type Beds24CreditFeature,
} from "@/lib/beds24/credit-usage-types";

/**
 * Beds24 크레딧 사용 기록 — **모든 Beds24 호출이 지나는 한 곳** (2026-11-18).
 *
 * 도메인 계약: docs/engineering/01-beds24-integration.md → 「크레딧 사용 기록」.
 *
 * - `beds24Fetch` 가 응답(실패 · 429 · 네트워크 오류 포함)마다 `beds24_credit_usage` 에 한 줄을 남기고,
 *   헤더가 있으면 계정 마지막 값(`beds24_sync_locks` 'account_credit')도 갱신한다.
 * - 「누가」는 호출 지점이 아니라 **바깥에서** 정한다: 사람이 누른 서버 액션 · 요금 작업 워커가
 *   `withBeds24CreditScope` 로 감싸면 그 안의 모든 호출(토큰 갱신 · 되읽기 포함)이 그 사람 몫이 된다.
 *   감싸지 않은 호출(크론 · 웹훅 · 백필)은 `{ kind: "auto", job }` — job 은 호출 지점이 준 이름.
 * - **기록은 절대 던지지 않는다.** 기록이 실패해도 Beds24 호출 결과는 그대로 돌려준다.
 * - 호출마다 두 쓰기를 **바로 시작**하고, 각자 중단 시한(`BEDS24_CREDIT_WRITE_TIMEOUT_MS`)을 건다. 요청 사이에
 *   공유되는 상태는 없다 — 순서는 DB 함수(`beds24_record_account_credit`)가 지킨다.
 *   · 계정 마지막 값 — **늦으면 안 된다.** 응답은 그 쓰기를 최대 `BEDS24_ACCOUNT_CREDIT_WAIT_MS` 만 기다린다.
 *   · 사용 줄 — **늦어도 되지만 사라지면 안 된다.** 기다리지 않는다.
 *   두 쓰기 모두 그 호출이 속한 요청의 `after()` 에 걸어, 서버리스가 끝까지(시한 안) 지켜보게 한다.
 * - 토큰 · 헤더 원문 · 요청 본문은 남기지 않는다 — 숫자 헤더 3개와 상태 코드만.
 *
 * `server-only` 를 직접 import 하지 않는다 — Beds24 호출 모듈을 읽는 기존 테스트가 많다. 서비스 클라이언트는
 * 기록할 때 동적으로 불러오고, 못 불러오면(테스트 · 환경 변수 없음) 조용히 건너뛴다.
 */

export type Beds24CreditScope = {
  actor?: Beds24CreditActor;
  organizationId?: string | null;
  feature?: Beds24CreditFeature;
};

/** 호출 지점이 아는 것. 사람(`actor`)은 여기서 정하지 않는다. */
export type Beds24CreditHint = {
  feature?: Beds24CreditFeature;
  action?: string;
  itemCount?: number | null;
  organizationId?: string | null;
  /** 바깥에 사람이 없을 때 「자동 — 무슨 작업」. */
  job?: string;
  credentialKey?: string;
  /**
   * 연결 토큰을 직접 쓰는 호출의 표시(세 번째 수정 · 작은 2) — `integration-adapter` 가 모듈 안에 숨긴 심볼을 등록하고 그것만 붙인다.
   * 마지막 문은 열쇠 글자(`integration:<id>`)가 아니라 이 표시로만 범위 밖 호출을 통과시킨다.
   */
  integrationCall?: symbol;
};

type Client = SupabaseClient<Database>;

const scopeStorage = new AsyncLocalStorage<Beds24CreditScope>();

function definedOnly(scope: Beds24CreditScope): Beds24CreditScope {
  const out: Beds24CreditScope = {};
  if (scope.actor !== undefined) out.actor = scope.actor;
  if (scope.organizationId !== undefined) out.organizationId = scope.organizationId;
  if (scope.feature !== undefined) out.feature = scope.feature;
  return out;
}

/** 안쪽 값이 바깥 값을 덮는다. */
export function withBeds24CreditScope<T>(scope: Beds24CreditScope, fn: () => Promise<T>): Promise<T> {
  return scopeStorage.run({ ...scopeStorage.getStore(), ...definedOnly(scope) }, fn);
}

/** 감싼 뒤에야 알게 된 것(요금 작업 워커가 작업을 집은 뒤의 요청자)을 지금 범위에 채운다. 범위 밖이면 아무것도 안 한다. */
export function updateBeds24CreditScope(patch: Beds24CreditScope): void {
  const store = scopeStorage.getStore();
  if (store) Object.assign(store, definedOnly(patch));
}

export function currentBeds24CreditScope(): Beds24CreditScope | undefined {
  return scopeStorage.getStore();
}

export function userCreditActor(user: { id: string; name?: string | null }): Beds24CreditActor {
  return { kind: "user", userId: user.id, name: user.name?.trim() || "" };
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split("?")[0] ?? "";
  }
}

/** URL · 메서드로 짐작한 「어디에」. 호출 지점 · 범위가 정해 주면 그쪽이 이긴다. */
export function inferBeds24CreditFeature(url: string, method: string): Beds24CreditFeature {
  const path = pathOf(url).toLowerCase();
  const post = method.toUpperCase() !== "GET";
  if (path.includes("/authentication/")) return "auth";
  if (path.includes("/bookings/messages")) return "guest_messages";
  if (path.includes("/reviews")) return "reviews_sync";
  if (path.includes("/inventory/")) return post ? "rates_write" : "rates_read";
  if (path.endsWith("/bookings")) return post ? "booking_write" : "bookings_sync";
  if (path.includes("/properties")) return "rooms_sync";
  return "other";
}

/** `calendar.get` · `bookings.post` 처럼 마지막 경로 조각 + 메서드. */
export function inferBeds24CreditAction(url: string, method: string): string {
  const segments = pathOf(url).split("/").filter(Boolean);
  const last = segments[segments.length - 1] ?? "unknown";
  return `${last}.${method.toLowerCase()}`;
}

export function resolveBeds24CreditContext(
  url: string,
  method: string,
  hint: Beds24CreditHint = {},
  scope: Beds24CreditScope | undefined = scopeStorage.getStore(),
): Beds24CreditCallContext {
  // 범위의 job(크론 · 워커 입구)이 호출 지점 job 보다 이긴다 — 요금 작업 크론이 「calendar」로 남지 않게.
  const credential = currentBeds24Credential();
  const actor: Beds24CreditActor =
    scope?.actor?.kind === "user"
      ? scope.actor
      : { kind: "auto", job: (scope?.actor?.kind === "auto" ? scope.actor.job : undefined) ?? hint.job ?? "unknown" };
  return {
    organizationId: hint.organizationId ?? scope?.organizationId ?? credential?.organizationId ?? null,
    feature: hint.feature ?? scope?.feature ?? inferBeds24CreditFeature(url, method),
    actor,
    action: hint.action ?? inferBeds24CreditAction(url, method),
    itemCount: hint.itemCount ?? null,
    credentialKey:
      hint.credentialKey ??
      (credential ? beds24IntegrationCredentialKey(credential.integrationId) : BEDS24_DEFAULT_CREDENTIAL_KEY),
  };
}

export type Beds24CreditUsageInsert = Database["public"]["Tables"]["beds24_credit_usage"]["Insert"];

/** 응답 헤더(없으면 null = 네트워크 오류) → 기록 한 줄. **순수 함수.** */
export function buildBeds24CreditUsageRow(
  ctx: Beds24CreditCallContext,
  response: { status: number; headers: Headers } | null,
  nowMs: number,
): Beds24CreditUsageInsert {
  const credit = response ? readBeds24Credits(response.headers) : null;
  const intOrNull = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
  return {
    called_at: new Date(nowMs).toISOString(),
    organization_id: ctx.organizationId,
    credential_key: ctx.credentialKey ?? BEDS24_DEFAULT_CREDENTIAL_KEY,
    feature: ctx.feature,
    action: ctx.action.slice(0, 80),
    item_count: intOrNull(ctx.itemCount),
    actor_kind: ctx.actor.kind,
    actor_user_id: ctx.actor.kind === "user" ? ctx.actor.userId : null,
    actor_name: ctx.actor.kind === "user" ? ctx.actor.name || null : null,
    actor_job: ctx.actor.kind === "auto" ? ctx.actor.job.slice(0, 80) : null,
    cost: intOrNull(credit?.requestCost),
    remaining: intOrNull(credit?.remaining),
    resets_at:
      credit && credit.resetsIn !== null ? new Date(nowMs + credit.resetsIn * 1000).toISOString() : null,
    http_status: response ? response.status : null,
  };
}

async function loadServiceClient(): Promise<Client | null> {
  try {
    const { getSupabaseServiceClient } = await import("@/lib/supabase/service");
    return getSupabaseServiceClient();
  } catch {
    return null;
  }
}

/**
 * 계정 값 쓰기를 기다리는 상한. 부른 쪽 시간 제한 중 가장 짧은 것(웹훅 전달 10초 · 예약 되읽기 10초 ·
 * 예약 쓰기 20초)의 10분의 1 — 평소 RPC 한 번(수십 ms)은 넉넉히 들어오고, DB 가 막혀도 호출당 1초 넘게 먹지 않는다.
 */
export const BEDS24_ACCOUNT_CREDIT_WAIT_MS = 1_000;
/** 기록 쓰기 하나의 중단 시한. 이 안에 못 쓰면 버린다(로그) — `after()` 가 maxDuration 까지 붙잡히지 않게. */
export const BEDS24_CREDIT_WRITE_TIMEOUT_MS = 4_000;

type ResponseSnapshot = { status: number; headers: Headers };

/** `task` 가 `ms` 안에 끝나면 "done", 아니면 "timeout". 어느 쪽이든 타이머는 치운다. */
async function raceTimeout(task: Promise<unknown>, ms: number): Promise<"done" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([task.then(() => "done" as const), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** 중단 신호 + 같은 시한의 race — 드라이버가 신호를 무시해도 이 promise 는 시한 안에 끝난다. */
async function withDeadline(label: string, write: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const controller = new AbortController();
  try {
    const outcome = await raceTimeout(write(controller.signal), BEDS24_CREDIT_WRITE_TIMEOUT_MS);
    if (outcome === "timeout") console.error(`[beds24/credit-ledger] ${label} timed out`);
  } catch (error) {
    console.error(`[beds24/credit-ledger] ${label} failed`, error instanceof Error ? error.message : "unknown");
  } finally {
    controller.abort();
  }
}

/** 이 호출이 속한 요청의 `after()` 에 건다. 요청 밖(스크립트 · 테스트)이면 이미 돌고 있는 promise 그대로 둔다. */
function keepAliveAfterResponse(task: Promise<void>): void {
  try {
    after(() => task);
  } catch {
    // 요청 밖.
  }
}

/** 없는 사람 id(탈퇴 · 삭제 직후)로 FK 가 막히면 id 만 비우고 한 번 더 — 이름 사본은 남는다. */
async function insertUsageRow(supabase: Client, row: Beds24CreditUsageInsert, signal: AbortSignal): Promise<void> {
  const insert = (value: Beds24CreditUsageInsert) =>
    supabase.from("beds24_credit_usage").insert(value).abortSignal(signal);
  let result = await insert(row);
  if (result.error?.code === "23503" && row.actor_user_id) {
    result = await insert({ ...row, actor_user_id: null });
  }
  if (result.error) console.error("[beds24/credit-ledger] insert failed", result.error.message);
}

function accountCreditInput(response: ResponseSnapshot, nowMs: number) {
  const credit = readBeds24Credits(response.headers);
  return {
    remaining: credit.remaining,
    resetsAt: credit.resetsIn !== null ? nowMs + credit.resetsIn * 1000 : null,
    requestCost: credit.requestCost,
    limit: credit.limit ?? null,
  };
}

const INTEGRATION_KEY_PREFIX = "integration:";

/**
 * 계정 크레딧 줄 — 'main'(env 토큰) = 'account_credit', 'integration:<id>' = 'account_credit:<id>'(0-C-2b-1).
 * 그 밖의 열쇠는 쓰지 않는다(undefined).
 */
function accountCreditTarget(ctx: Beds24CreditCallContext): { integrationId: string | null } | undefined {
  const key = ctx.credentialKey ?? BEDS24_DEFAULT_CREDENTIAL_KEY;
  if (key === BEDS24_DEFAULT_CREDENTIAL_KEY) return { integrationId: null };
  if (key.startsWith(INTEGRATION_KEY_PREFIX)) return { integrationId: key.slice(INTEGRATION_KEY_PREFIX.length) };
  return undefined;
}

async function recordCall(ctx: Beds24CreditCallContext, response: Response | null): Promise<void> {
  try {
    const nowMs = Date.now();
    const snapshot: ResponseSnapshot | null = response
      ? { status: response.status, headers: new Headers(response.headers) }
      : null;
    const row = buildBeds24CreditUsageRow(ctx, snapshot, nowMs);
    const clientPromise = loadServiceClient();
    keepAliveAfterResponse(
      withDeadline("insert", async (signal) => {
        const supabase = await clientPromise;
        if (supabase) await insertUsageRow(supabase, row, signal);
      }),
    );
    const target = accountCreditTarget(ctx);
    if (!snapshot || !target) return;
    const account = withDeadline("account write", async (signal) => {
      const supabase = await clientPromise;
      if (supabase) {
        await recordBeds24AccountCredit(supabase, accountCreditInput(snapshot, nowMs), `${ctx.feature}:${ctx.action}`, nowMs, {
          signal,
          integrationId: target.integrationId,
        });
      }
    });
    keepAliveAfterResponse(account);
    await raceTimeout(account, BEDS24_ACCOUNT_CREDIT_WAIT_MS);
  } catch (error) {
    console.error("[beds24/credit-ledger] record failed", error instanceof Error ? error.message : "unknown");
  }
}

/**
 * Beds24 를 부르는 유일한 fetch. 동작은 `fetch` 그대로다(던지면 그대로 던지고, 응답은 그대로 돌려준다) —
 * 그 사이에 기록만 더한다(계정 값은 최대 `BEDS24_ACCOUNT_CREDIT_WAIT_MS` 기다림, 사용 줄은 기다리지 않음). 응답 본문은 읽지 않는다.
 */
/** 호출부가 시간 제한을 따로 주지 않은 Beds24 호출의 기본 시간 제한(PMS 0-C-2b-2). 서버리스 함수 한도(60초)보다 짧게. */
export const BEDS24_FETCH_TIMEOUT_MS = 30_000;

/** 모든 호출에 시간 제한 signal 을 붙인다(호출마다 새 타이머 — 이미 signal 이 있으면 둘 다). */
export function withBeds24Timeout(fetchImpl: typeof fetch, timeoutMs: number): typeof fetch {
  return (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetchImpl(input, { ...init, signal });
  };
}

/**
 * 연결별 429 쉬기(PMS 0-C-2b-2) — 키 = 연결 id, 값 = 다시 불러도 되는 시각(ms).
 *
 * 한 회사 연결이 429 를 맞으면 **그 연결만** 리셋까지 Beds24 를 부르지 않고 합성 429 를 돌려준다 — 같은 함수 안에서 그 회사의
 * 나머지 호출이 또 429 를 맞으며 시간을 쓰지 않게(다음 회사 차례가 굶지 않게). 함수 하나 안의 기억이다 — 함수를 넘는 쉬기는
 * 연결 이름 쿨다운(`activateBeds24Cooldown`, `api_cooldown:<id>`)이 맡는다. env 경로(범위 밖)는 건드리지 않는다.
 */
const connectionPause = new Map<string, number>();

export function beds24ConnectionPausedUntil(integrationId: string, nowMs = Date.now()): number | null {
  const until = connectionPause.get(integrationId);
  if (until === undefined) return null;
  if (until <= nowMs) {
    connectionPause.delete(integrationId);
    return null;
  }
  return until;
}

export function clearBeds24ConnectionPause(integrationId?: string): void {
  if (integrationId) connectionPause.delete(integrationId);
  else connectionPause.clear();
}

const PAUSED_HEADER = "x-foldy-beds24-paused";

function pausedResponse(untilMs: number): Response {
  const resetsIn = Math.max(1, Math.ceil((untilMs - Date.now()) / 1000));
  return new Response(JSON.stringify({ success: false, error: "foldy_connection_paused" }), {
    status: 429,
    headers: { "content-type": "application/json", "x-five-min-limit-resets-in": String(resetsIn), [PAUSED_HEADER]: "1" },
  });
}

/** Beds24 가 아니라 우리 쪽 연결별 쉬기가 돌려준 429 인가 — 새 실패로 기록하거나 backoff 를 켜지 않는다(수정 작은 4). */
export function isBeds24PausedResponse(response: Response): boolean {
  return response.headers.get(PAUSED_HEADER) === "1";
}

/**
 * env 토큰(기본 회사 Beds24 계정)은 기본 회사만(PMS 0-C-2b-2 ⑨ · 마지막 수정 1). 범위로 감싸지 않은 경로가 남아 있어도
 * 남의 계정으로 읽고 쓰지 않게 막는 마지막 문.
 * - 회사는 hint 가 아니라 **env 범위**(`runAsBeds24Env`)로 판정한다 — 범위가 없으면 「회사 모름」으로 거절. hint 는 사용량 기록에만.
 * - 기본 회사는 `getPlatformHomeOrganizationId()` 하나로 판정(옛 이름 대체 · 두 값이 다르면 닫힘 · UUID 아니면 닫힘 포함).
 *   기본 회사가 없거나 범위 회사가 기본 회사가 아니면 거절.
 * - 기본 회사에 끊기지 않은 예약 연결이 있으면(adopt 됨) 거절 — 60초 기억, 확인 실패는 닫힘(`env-adopt-guard.ts`).
 */
async function envTokenRefusal(): Promise<{ organizationId: string | null } | null> {
  const home = getPlatformHomeOrganizationId();
  const scoped = currentBeds24EnvOrganizationId();
  if (!home || scoped !== home) return { organizationId: scoped };
  if (await beds24EnvTokenAdopted(home)) return { organizationId: scoped };
  return null;
}

const REFUSED_HEADER = "x-foldy-beds24-refused";

function notScopedResponse(organizationId: string | null): Response {
  console.error("[beds24] 연결 범위 밖 호출 거절 — env 토큰은 adopt 전 기본 회사의 env 범위에서만", { organizationId });
  return new Response(JSON.stringify({ success: false, error: "beds24_org_not_scoped" }), {
    status: 403,
    headers: { "content-type": "application/json", [REFUSED_HEADER]: "1" },
  });
}

/** Beds24 가 아니라 우리 쪽 마지막 문이 거절한 응답인가 — 토큰 고장(401 · 403)과 구분한다. */
export function isBeds24RefusedResponse(response: Response): boolean {
  return response.headers.get(REFUSED_HEADER) === "1";
}

/**
 * env 분기 실행(PMS 0-C-2b-2 수정 B · C · 마지막 수정 1a) — 바깥 연결 범위를 env 범위로 바꾸고, 사용량 회사를 기본 회사로 둔다.
 * env 토큰 호출은 **이 안에서만** 나간다. 범위 고르기가 env 를 돌려줬을 때(= 기본 회사이고 연결 줄이 없을 때)만 쓴다.
 */
export function runAsBeds24Env<T>(homeOrganizationId: string, fn: () => Promise<T>): Promise<T> {
  return withBeds24EnvScope(homeOrganizationId, () => withBeds24CreditScope({ organizationId: homeOrganizationId }, fn));
}

let integrationCallMarker: symbol | null = null;

/**
 * `integration-adapter` 만 부른다(모듈을 읽을 때 한 번) — 그 모듈 안의 내보내지 않은 심볼을 등록한다. 다시 부르면 바뀐다(개발 중
 * 다시 읽기) — 다른 곳이 부르면 어댑터 호출이 막혀 바로 드러난다.
 */
export function registerBeds24IntegrationCallMarker(marker: symbol): void {
  integrationCallMarker = marker;
}

function isIntegrationCall(hint: Beds24CreditHint): boolean {
  return integrationCallMarker !== null && hint.integrationCall === integrationCallMarker;
}

export async function beds24Fetch(
  url: string,
  init: RequestInit = {},
  hint: Beds24CreditHint = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const integrationId = currentBeds24Credential()?.integrationId ?? null;
  if (integrationId) {
    const pausedUntil = beds24ConnectionPausedUntil(integrationId);
    if (pausedUntil !== null) return pausedResponse(pausedUntil);
  }
  const ctx = resolveBeds24CreditContext(url, init.method ?? "GET", hint);
  // 연결 토큰을 직접 쓰는 호출(연결 · 다시 연결 · 숙소 다시 보기 · refresh)은 env 토큰이 아니라 막지 않는다 — 어댑터의 숨긴 표시로만.
  // hint 의 열쇠 글자(`integration:<id>` · `messages`)만으로는 넘지 못한다(세 번째 수정 · 작은 2).
  const usesEnvToken = !integrationId && !isIntegrationCall(hint);
  if (usesEnvToken) {
    const refusal = await envTokenRefusal();
    if (refusal) return notScopedResponse(refusal.organizationId);
  }
  const guarded = init.signal ? init : { ...init, signal: AbortSignal.timeout(BEDS24_FETCH_TIMEOUT_MS) };
  let response: Response;
  try {
    response = await fetchImpl(url, guarded);
  } catch (error) {
    await recordCall(ctx, null);
    throw error;
  }
  if (integrationId && response.status === 429) {
    const seconds = resolveCooldownSeconds(readBeds24Credits(response.headers).resetsIn);
    connectionPause.set(integrationId, Date.now() + seconds * 1000);
  }
  await recordCall(ctx, response);
  return response;
}

/**
 * 주입형 fetch 를 쓰는 곳(손님 메시지)에 넘기는 기록용 fetch.
 * **문자열 · URL 입력만** 쓴다 — 주입 자리 모양 때문에 `typeof fetch` 지만, `Request` 를 넘기면 url 만 쓰고
 * 그 안의 method · headers · body 는 버린다(지금 호출부는 모두 문자열 URL + init).
 */
export function createBeds24LedgerFetch(hint: Beds24CreditHint = {}): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return beds24Fetch(url, init ?? {}, hint);
  };
}
