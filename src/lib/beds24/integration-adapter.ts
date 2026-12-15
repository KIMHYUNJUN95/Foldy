import "server-only";

import { randomBytes } from "node:crypto";

import {
  beds24Fetch,
  isBeds24PausedResponse,
  registerBeds24IntegrationCallMarker,
  withBeds24Timeout,
  type Beds24CreditHint,
} from "@/lib/beds24/credit-ledger";
import { readBeds24Credits, type Beds24CreditInfo } from "@/lib/beds24/credits";
import type { Beds24CreditFeature } from "@/lib/beds24/credit-usage-types";
import {
  BEDS24_INTEGRATION_TIMEOUT_MS,
  BEDS24_MAX_PROPERTY_PAGES,
  beds24DeviceName,
  beds24IntegrationCredentialKey,
  findMissingBeds24Scopes,
  isBeds24RefreshTokenDeadResponse,
  normalizeBeds24InviteCode,
  type Beds24IntegrationPurpose,
} from "@/lib/beds24/integration-rules";
import type {
  Beds24IntegrationMetadata,
  Beds24IntegrationRecord,
  Beds24IntegrationStore,
  Beds24RowGuard,
} from "@/lib/beds24/integration-store-types";
import { postOpsAlert } from "@/lib/automation/channels";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { BEDS24_DEADLINE_FETCH_MAX_MS, beds24DeadlinePassed, beds24DeadlineSignal } from "@/lib/beds24/sync-targets";
import { IntegrationNotImplementedError, type IntegrationAdapter, type IntegrationRef } from "@/lib/integrations/adapter";

/**
 * Beds24 회사별 연결 어댑터(PMS 0-C-1) — **connect(초대 코드) · refresh 만.** sync · write 는 0-C-2.
 *
 * - 지금 env 토큰 경로(src/lib/env.ts · beds24 동기화 · 웹훅 · 크론)는 건드리지도 감싸지도 않는다.
 * - 모든 호출은 beds24Fetch 를 지나 크레딧 기록에 `integration:<연결 id>` 로 남는다('main' 계정 크레딧 줄은 안 건드림).
 * - 초대 코드 · access token · refresh token 은 응답 · 로그 · 기록 어디에도 남기지 않는다(refresh token 은 저장소의 Vault 로만).
 * - Beds24 응답 모양 근거: apiV2.yaml — GET /authentication/setup(헤더 code · deviceName → token · expiresIn · refreshToken),
 *   GET /authentication/details(헤더 token → token.ownerId · scopes · onlyPropertyId), GET /authentication/token(헤더 refreshToken
 *   → token · expiresIn), DELETE /authentication/token(헤더 refreshToken), GET /accounts?includeUsage=true(usage.numProperties),
 *   GET /properties(pages.nextPageExists · nextPageLink).
 * - **가정(실제 응답 확인 대기 — 17b-0C 「확인 대기」)**: refresh token 은 GET /authentication/token 으로 바뀌지 않는다
 *   (응답에 token · expiresIn 만). 그래도 응답에 refreshToken 이 오고 저장된 값과 다르면 Vault 에 새로 저장한다.
 *
 * `server-only` 를 import 한다 — access token 을 돌려주는 모듈이라 클라이언트 번들에 들어가면 안 된다(테스트는 mock).
 */

export type Beds24AdapterDeps = {
  store: Beds24IntegrationStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** 끝 `/` 는 있어도 된다. */
  baseUrl: string;
  /** 테스트용 — 기본 crypto.randomUUID. */
  newId?: () => string;
  /** Beds24 호출 하나의 시간 제한(ms). 기본 BEDS24_INTEGRATION_TIMEOUT_MS. */
  timeoutMs?: number;
  /** 운영 경보 — 기본은 플랫폼 기본 회사의 운영 경보 자리(`postOpsAlert`, Slack install_conflict 와 같은 경로). 실패해도 결과는 같다. */
  opsAlert?: (text: string) => Promise<unknown>;
  /** 테스트용 — refresh 잠금 기다리기. 기본 setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * 연결이 「다시 연결 필요」로 **바뀐 순간** 한 번(24a `integration.disconnected`). `generation` = 마지막 다시 연결 시각
   * (없으면 null) — 같은 연결 세대에 한 번만 알리는 키. 실패해도 결과는 같다.
   */
  onNeedsReconnect?: (event: { organizationId: string; integrationId: string; purpose: string; generation: string | null }) => void;
};

export type Beds24ConnectInput = {
  organizationId: string;
  purpose: Beds24IntegrationPurpose;
  code: string;
  actorUserId: string | null;
};

export type Beds24ConnectError =
  | "invalid"
  | "expired"
  | "unavailable"
  | "other_org"
  | "already_connected"
  | "reservations_first";

export type Beds24ConnectResult =
  | {
      ok: true;
      result: "ok" | "partial_view";
      integrationId: string;
      visiblePropertyCount: number;
      totalPropertyCount: number | null;
      roomCount: number;
    }
  | { ok: false; error: "missing_scopes"; missingScopes: string[] }
  | { ok: false; error: Beds24ConnectError };

export type Beds24ReconnectInput = {
  organizationId: string;
  integrationId: string;
  code: string;
  actorUserId: string | null;
};

export type Beds24ReconnectResult =
  | Extract<Beds24ConnectResult, { ok: true }>
  | { ok: false; error: "missing_scopes"; missingScopes: string[] }
  | { ok: false; error: "invalid" | "expired" | "unavailable" | "not_found" | "account_mismatch" };

export type Beds24RefreshResult =
  /** accessToken 은 **서버 내부 전용 — 액션 응답 · 로그로 넘기지 말 것.** */
  | { ok: true; accessToken: string; expiresAt: string; credits: Beds24CreditInfo | null }
  /**
   * superseded = 이 refresh 가 도는 사이 다시 연결 등이 줄을 바꿨다 → 이번 회차만 건너뜀(오류로 세지 않음 · 오류 코드 안 씀).
   * 다음 회차는 새 토큰으로 다시 읽는다.
   * time_budget = 부른 쪽 대상 몫(deadlineMs)이 끝나 잠금 대기 · 토큰 요청을 그만둠(상태 · 쉬기 기록 안 함, 세 번째 수정).
   */
  | { ok: false; error: "not_found" | "needs_reconnect" | "unavailable" | "superseded" | "time_budget" };

/**
 * 이 오류 코드로 error 상태인 줄은 Beds24 를 부르지 않고 바로 needs_reconnect(사람이 다시 연결해야 풀림).
 * account_blocked = 계정 막힘(0-C-2 가 붙임) · secret_write_failed = 연결 때 비밀 저장 · 되돌리기 둘 다 실패(비밀 없음).
 */
const REFRESH_BLOCKED_ERROR_CODES: ReadonlySet<string> = new Set(["account_blocked", "secret_write_failed"]);

/** Beds24 호출 하나의 시간 제한(값은 integration-rules — 다시 연결 잠금 TTL 이 이 값에서 나온다). */
export { BEDS24_INTEGRATION_TIMEOUT_MS };

/** 판단 안 되는 refresh 거절이 이만큼 연속이면 운영 경보 한 번(그 뒤로는 안 보냄 · 성공하면 0 부터). */
const REFRESH_REJECTED_UNKNOWN_ALERT_AT = 3;

/** 만료 전 여유 — 이 안으로 들어오면 새로 받는다. */
const TOKEN_EXPIRY_MARGIN_MS = 60_000;
const MAX_PROPERTY_PAGES = BEDS24_MAX_PROPERTY_PAGES;
/**
 * refresh 잠금을 남이 들고 있을 때 기다리기(수정 F · 마지막 수정 작은 5) — 늘려 가며 모두 12초. 이긴 쪽의 Beds24 호출 하나(10초 제한)가
 * 끝날 만큼 기다린다. 그래도 안 풀리면 이번은 unavailable(기록 없음). 60초 라우트에서 기다림 12초 + 내 호출 10초 = 22초.
 */
const REFRESH_LOCK_WAITS_MS = [500, 1_000, 2_000, 3_500, 5_000] as const;

type CachedToken = { accessToken: string; expiresAtMs: number };
const tokenCache = new Map<string, CachedToken>();

/**
 * 0-C-2b-2 — 같은 프로세스에서 같은 연결의 refresh 는 하나만 돈다(열쇠 `<회사>:<연결>` — 다른 회사가 같은 id 로 불러도 섞이지 않음).
 * 일시 실패(unavailable) 뒤엔 **그 연결만** 잠시 쉰다(30초 → 60초 → … 최대 15분, 성공하면 0). 쉬는 동안은 Beds24 를 부르지 않고
 * unavailable — 동기화 하나가 Beds24 호출마다 토큰을 다시 받으려다 실패를 거듭하지 않게. 다른 연결은 영향 없음.
 */
const refreshInFlight = new Map<string, Promise<Beds24RefreshResult>>();
const REFRESH_BACKOFF_BASE_MS = 30_000;
const REFRESH_BACKOFF_MAX_MS = 15 * 60_000;
const refreshBackoff = new Map<string, { failures: number; untilMs: number }>();
/**
 * 쉬기 · 토큰 캐시를 만든 때의 줄 표시(`metadata.last_reconnected_at`, 마지막 수정 작은 6) — 다른 프로세스가 다시 연결하면 이 프로세스의
 * 캐시 비우기는 불리지 않으니, 읽은 줄의 표시가 바뀌면 그 연결의 쉬기 · 캐시를 버린다.
 */
const rowMarkerSeen = new Map<string, string>();

function forgetIfRowChanged(row: Beds24IntegrationRecord): void {
  const marker = String((row.metadata as Record<string, unknown>).last_reconnected_at ?? "");
  const seen = rowMarkerSeen.get(row.id);
  if (seen !== undefined && seen !== marker) {
    tokenCache.delete(row.id);
    refreshBackoff.delete(row.id);
  }
  rowMarkerSeen.set(row.id, marker);
}

/** 테스트 · 다시 연결 · 끊기 때 비운다(쉬기도 같이). id 를 주면 그 연결만. */
export function clearBeds24IntegrationTokenCache(integrationId?: string): void {
  if (integrationId) {
    tokenCache.delete(integrationId);
    refreshBackoff.delete(integrationId);
    rowMarkerSeen.delete(integrationId);
  } else {
    tokenCache.clear();
    refreshBackoff.clear();
    rowMarkerSeen.clear();
  }
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function beds24FetchImpl(deps: Beds24AdapterDeps): typeof fetch {
  return withBeds24Timeout(deps.fetchImpl ?? fetch, deps.timeoutMs ?? BEDS24_INTEGRATION_TIMEOUT_MS);
}

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

/** 연결 토큰 호출 표시 — 이 모듈 밖에서는 만들 수 없다(내보내지 않음). `beds24Fetch` 마지막 문이 이것만 통과시킨다. */
const INTEGRATION_CALL = Symbol("beds24.integration-call");
registerBeds24IntegrationCallMarker(INTEGRATION_CALL);

function hintFor(integrationId: string, organizationId: string, feature: Beds24CreditFeature, action: string): Beds24CreditHint {
  return {
    integrationCall: INTEGRATION_CALL,
    credentialKey: beds24IntegrationCredentialKey(integrationId),
    organizationId,
    feature,
    action,
    job: "integration_connect",
  };
}

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function readText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * env 경로가 아직 쓰는 refresh 토큰인가 — 다시 연결 · 끊기가 이 토큰을 Beds24 에서 지우면 env 경로(기본 회사)가 바로 멈춘다.
 * 값이 env 의 `BEDS24_API_REFRESH_TOKEN` 과 같을 때만 지킨다. `imported_from_env` 표시로는 판단하지 않는다 — 표시는 다시 연결 뒤에도
 * 이어 가므로, 표시로 지키면 그 뒤 받은 초대 코드 토큰이 끊어도 Beds24 에 살아 남는다.
 */
function isEnvOwnedRefreshToken(token: string): boolean {
  const envToken = process.env.BEDS24_API_REFRESH_TOKEN?.trim();
  return Boolean(envToken) && token === envToken;
}

/**
 * 받은 refresh token 을 Beds24 에서 지운다. 실패해도 throw 하지 않는다(로그엔 상태 코드만).
 * 돌려주는 값 = Beds24 가 실제로 받아들였는지(2xx). 부르는 쪽 결과는 바꾸지 않는다 — 끊기의 `revoked` 표시에만 쓴다.
 */
async function revokeRefreshToken(
  base: string,
  refreshToken: string,
  hint: Beds24CreditHint,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  try {
    const response = await beds24Fetch(
      `${base}/authentication/token`,
      { method: "DELETE", headers: { refreshToken, accept: "application/json" } },
      { ...hint, feature: "auth", action: "token.delete" },
      fetchImpl,
    );
    if (!response.ok) console.warn("[beds24/integration] revoke failed", response.status);
    return response.ok;
  } catch {
    console.warn("[beds24/integration] revoke failed", "network");
    return false;
  }
}

/** truncated = 쪽 상한(MAX_PROPERTY_PAGES)에 걸려 다음 쪽이 남은 채 멈춤 → 센 수는 「적어도」. */
type PropertyCount = { ok: true; propertyIds: string[]; roomCount: number; truncated: boolean } | { ok: false; timedOut?: true };

/** 이 토큰으로 보이는 숙소 · 방 수. 다음 쪽 링크는 같은 주소(origin)일 때만 따른다 — 토큰을 다른 곳에 보내지 않게. */
async function countVisibleProperties(
  base: string,
  accessToken: string,
  hint: Beds24CreditHint,
  fetchImpl: typeof fetch,
  /** 대상 몫의 끝(`performance.now()` 시계, PMS 0-C-2b-2 수정 E) — 쪽마다 확인 · 요청은 min(30초, 남은 몫). */
  deadlineMs?: number,
): Promise<PropertyCount> {
  const baseOrigin = new URL(base).origin;
  const propertyIds: string[] = [];
  let roomCount = 0;
  let truncated = false;
  let url: string | null = `${base}/properties?includeAllRooms=true&page=1`;
  for (let page = 1; url; page += 1) {
    if (beds24DeadlinePassed(deadlineMs)) return { ok: false, timedOut: true };
    const response = await beds24Fetch(
      url,
      {
        headers: { token: accessToken, accept: "application/json" },
        ...(deadlineMs !== undefined ? { signal: beds24DeadlineSignal(deadlineMs) } : {}),
      },
      { ...hint, feature: "rooms_sync", action: "properties.get" },
      fetchImpl,
    );
    if (!response.ok) return { ok: false };
    const json = await readJson(response);
    if (!json) return { ok: false };
    const data = Array.isArray(json.data) ? json.data : [];
    for (const item of data) {
      const property = asObject(item);
      const id = asString(property?.id);
      if (!id) continue;
      propertyIds.push(id);
      roomCount += Array.isArray(property?.roomTypes) ? property.roomTypes.length : 0;
    }
    const pages = asObject(json.pages);
    if (pages?.nextPageExists !== true) break;
    if (page >= MAX_PROPERTY_PAGES) {
      truncated = true;
      break;
    }
    const link = typeof pages.nextPageLink === "string" ? pages.nextPageLink : null;
    let next = `${base}/properties?includeAllRooms=true&page=${page + 1}`;
    if (link) {
      try {
        const parsed = new URL(link, base);
        if (parsed.origin === baseOrigin) next = parsed.toString();
      } catch {
        // 이상한 링크 — 쪽 번호로 계속.
      }
    }
    url = next;
  }
  return { ok: true, propertyIds: [...new Set(propertyIds)], roomCount, truncated };
}

/** 계정 전체 숙소 수(read:accounts 필요). 못 읽으면 null — 연결은 막지 않는다. */
async function readAccountPropertyTotal(
  base: string,
  accessToken: string,
  ownerId: string,
  hint: Beds24CreditHint,
  fetchImpl: typeof fetch,
): Promise<number | null> {
  try {
    const response = await beds24Fetch(
      `${base}/accounts?includeUsage=true`,
      { headers: { token: accessToken, accept: "application/json" } },
      { ...hint, feature: "other", action: "accounts.get" },
      fetchImpl,
    );
    if (!response.ok) return null;
    const json = await readJson(response);
    const data = Array.isArray(json?.data) ? json.data.map(asObject).filter((v): v is Record<string, unknown> => v !== null) : [];
    const account = data.find((a) => asString(a.id) === ownerId) ?? (data.length === 1 ? data[0] : null);
    const total = Number(asObject(account?.usage)?.numProperties);
    return Number.isInteger(total) && total >= 0 ? total : null;
  } catch {
    return null;
  }
}

function canReadAccounts(scopes: readonly string[]): boolean {
  return scopes.some((s) => {
    const v = s.trim().toLowerCase();
    return v === "read:accounts" || v === "all:accounts";
  });
}

type InspectedToken =
  | {
      ok: true;
      ownerId: string;
      scopes: string[];
      metadata: Beds24IntegrationMetadata;
      partial: boolean;
      visibleCount: number;
      total: number | null;
      roomCount: number;
    }
  | { ok: false; error: "unavailable" }
  | { ok: false; error: "missing_scopes"; missingScopes: string[] };

/** 받은 토큰 살펴보기 — 계정 · 범위 · 보이는 숙소 수 · metadata. 연결 · 다시 연결이 같이 쓴다. */
async function inspectToken(
  base: string,
  accessToken: string,
  purpose: Beds24IntegrationPurpose,
  reservations: Beds24IntegrationRecord | null,
  hint: Beds24CreditHint,
  fetchImpl: typeof fetch,
  beforeCount?: (ownerId: string) => Promise<"stop" | "go">,
): Promise<InspectedToken | { ok: false; error: "stopped" }> {
  // ② 토큰 정보 — 계정 · 범위 · 한 숙소 전용 여부
  const detailsResponse = await beds24Fetch(
    `${base}/authentication/details`,
    { headers: { token: accessToken, accept: "application/json" } },
    { ...hint, action: "details.get" },
    fetchImpl,
  );
  if (!detailsResponse.ok) {
    console.warn("[beds24/integration] details failed", detailsResponse.status);
    return { ok: false, error: "unavailable" };
  }
  const details = await readJson(detailsResponse);
  const token = asObject(details?.token);
  const ownerId = asString(token?.ownerId);
  if (details?.validToken === false || !token || !ownerId) {
    console.warn("[beds24/integration] details invalid");
    return { ok: false, error: "unavailable" };
  }
  const scopes = Array.isArray(token.scopes) ? token.scopes.filter((s): s is string => typeof s === "string") : [];
  // onlyPropertyId 0 · "0" 도 「한 숙소 전용」으로 본다(닫힌 쪽 = partial_view) — 확인 대기(17b-0C).
  const onlyPropertyId = asString(token.onlyPropertyId);

  const missingScopes = findMissingBeds24Scopes(purpose, scopes);
  if (missingScopes.length > 0) return { ok: false, error: "missing_scopes", missingScopes };

  if (beforeCount && (await beforeCount(ownerId)) === "stop") return { ok: false, error: "stopped" };

  // ③ 보이는 숙소 · 방 수 / 계정 전체 숙소 수
  const visible = await countVisibleProperties(base, accessToken, hint, fetchImpl);
  if (!visible.ok) {
    console.warn("[beds24/integration] properties failed");
    return { ok: false, error: "unavailable" };
  }
  let total: number | null = null;
  if (canReadAccounts(scopes)) {
    total = await readAccountPropertyTotal(base, accessToken, ownerId, hint, fetchImpl);
  } else {
    // 손님 메시지 연결은 계정 범위가 없다 — 예약용 연결이 본 수와 비교한다.
    const n = Number(reservations?.metadata?.visible_property_count);
    total = Number.isInteger(n) && n >= 0 ? n : null;
  }
  const visibleCount = visible.propertyIds.length;
  // 쪽 상한에 걸려 끝까지 못 셌으면 수로는 「일부만 보임」을 판단하지 않는다(onlyPropertyId 만 본다).
  const partial = onlyPropertyId !== null || (!visible.truncated && total !== null && visibleCount < total);
  const metadata: Beds24IntegrationMetadata = {
    property_ids: visible.propertyIds,
    visible_property_count: visibleCount,
    total_property_count: total,
    room_count: visible.roomCount,
    only_property_id: onlyPropertyId,
    partial_view: partial,
    ...(partial ? { partial_view_acknowledged: false } : {}),
    ...(visible.truncated ? { truncated: true } : {}),
  };
  return { ok: true, ownerId, scopes, metadata, partial, visibleCount, total, roomCount: visible.roomCount };
}

type SetupTokens =
  | { ok: true; accessToken: string; refreshToken: string; expiresIn: number }
  | { ok: false; error: "invalid" | "expired" | "unavailable" };

/** ① 초대 코드 → 토큰. 실패 응답 본문은 분류에만 쓰고 남기지 않는다. */
async function exchangeInviteCode(
  base: string,
  code: string,
  integrationId: string,
  hint: Beds24CreditHint,
  fetchImpl: typeof fetch,
): Promise<SetupTokens> {
  let setupResponse: Response;
  try {
    setupResponse = await beds24Fetch(
      `${base}/authentication/setup`,
      { headers: { code, deviceName: beds24DeviceName(integrationId), accept: "application/json" } },
      hint,
      fetchImpl,
    );
  } catch {
    console.warn("[beds24/integration] setup failed", "network");
    return { ok: false, error: "unavailable" };
  }
  if (!setupResponse.ok) {
    const status = setupResponse.status;
    console.warn("[beds24/integration] setup rejected", status);
    if (status === 400) {
      const text = await readText(setupResponse);
      return { ok: false, error: /expire/i.test(text) ? "expired" : "invalid" };
    }
    if (status === 401 || status === 403) return { ok: false, error: "invalid" };
    return { ok: false, error: "unavailable" };
  }
  const setup = await readJson(setupResponse);
  const accessToken = asString(setup?.token);
  const refreshToken = asString(setup?.refreshToken);
  if (!accessToken || !refreshToken) {
    if (refreshToken) await revokeRefreshToken(base, refreshToken, hint, fetchImpl);
    console.warn("[beds24/integration] setup response missing tokens");
    return { ok: false, error: "unavailable" };
  }
  return { ok: true, accessToken, refreshToken, expiresIn: Number(setup?.expiresIn) };
}

function cacheAccessToken(integrationId: string, accessToken: string, expiresIn: number, now: () => number): void {
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    tokenCache.set(integrationId, { accessToken, expiresAtMs: now() + expiresIn * 1000 });
  }
}

export async function connectBeds24Integration(input: Beds24ConnectInput, deps: Beds24AdapterDeps): Promise<Beds24ConnectResult> {
  const code = normalizeBeds24InviteCode(input.code);
  if (!code) return { ok: false, error: "invalid" };

  const { store } = deps;
  const fetchImpl = beds24FetchImpl(deps);
  const base = trimBase(deps.baseUrl);

  // 사전 확인 — Beds24 를 부르기 전에(코드는 한 번 쓰면 끝이라 헛되이 쓰지 않게).
  // 고장 난 줄(needs_reconnect · error)도 「이미 있음」 — 새 줄이 아니라 다시 연결(reconnectBeds24Integration)로 고친다.
  const active = await store.listActive(input.organizationId);
  if (active.some((r) => r.purpose === input.purpose)) return { ok: false, error: "already_connected" };
  const reservations = active.find((r) => r.purpose === "reservations") ?? null;
  if (input.purpose === "guest_messages" && !reservations) return { ok: false, error: "reservations_first" };

  const integrationId = (deps.newId ?? (() => crypto.randomUUID()))();
  const hint = hintFor(integrationId, input.organizationId, "auth", "setup.get");

  const tokens = await exchangeInviteCode(base, code, integrationId, hint, fetchImpl);
  if (!tokens.ok) return { ok: false, error: tokens.error };
  const { accessToken, refreshToken } = tokens;
  const fail = async <T extends Beds24ConnectResult>(result: T): Promise<T> => {
    await revokeRefreshToken(base, refreshToken, hint, fetchImpl);
    return result;
  };

  try {
    const inspected = await inspectToken(base, accessToken, input.purpose, reservations, hint, fetchImpl, async (ownerId) =>
      // 다른 회사 계정 — 결과 코드만. 어느 회사인지 · 계정 번호는 응답 · 로그 · metadata 어디에도 넣지 않는다.
      (await store.isAccountActiveInOtherOrg(input.organizationId, ownerId)) ? "stop" : "go",
    );
    if (!inspected.ok) {
      if (inspected.error === "stopped") return fail({ ok: false, error: "other_org" });
      if (inspected.error === "missing_scopes") {
        return fail({ ok: false, error: "missing_scopes", missingScopes: inspected.missingScopes });
      }
      return fail({ ok: false, error: "unavailable" });
    }

    // ④ 저장 — 행 먼저(유니크 · 다른 회사 가드), 그다음 비밀. 비밀이 실패하면 행을 되돌린다.
    const inserted = await store.insertConnection({
      id: integrationId,
      organizationId: input.organizationId,
      purpose: input.purpose,
      method: "invite_code",
      externalAccountId: inspected.ownerId,
      scopes: inspected.scopes,
      metadata: inspected.metadata,
      createdBy: input.actorUserId,
    });
    if (!inserted.ok) return fail({ ok: false, error: inserted.reason });

    try {
      await store.writeRefreshToken(input.organizationId, input.purpose, refreshToken, input.actorUserId);
    } catch {
      console.error("[beds24/integration] secret write failed");
      try {
        await store.deleteConnection(input.organizationId, integrationId);
      } catch {
        // 되돌리기도 실패 — 줄을 error(secret_write_failed)로 남긴다. 「이미 있음」에 막히면 다시 연결로 푼다.
        console.error("[beds24/integration] rollback delete failed");
        try {
          await store.markRefreshFailure(input.organizationId, integrationId, { code: "secret_write_failed", status: "error" });
        } catch {
          console.error("[beds24/integration] mark secret_write_failed failed");
        }
      }
      return fail({ ok: false, error: "unavailable" });
    }

    cacheAccessToken(integrationId, accessToken, tokens.expiresIn, deps.now ?? Date.now);
    return {
      ok: true,
      result: inspected.partial ? "partial_view" : "ok",
      integrationId,
      visiblePropertyCount: inspected.visibleCount,
      totalPropertyCount: inspected.total,
      roomCount: inspected.roomCount,
    };
  } catch {
    console.error("[beds24/integration] connect failed");
    return fail({ ok: false, error: "unavailable" });
  }
}

export type Beds24AdoptEnvResult =
  | { ok: true; created: boolean; integrationId: string }
  | { ok: false; error: "already_connected" | "other_org" | "account_mismatch" | "missing_scopes" | "unavailable" };

/**
 * env refresh 토큰을 기본 회사의 예약 연결 줄 + 회사 비밀(Vault)로 옮긴다 — PMS 0-C-2b-1 앱 쪽 1회 단계(POST /api/beds24/adopt-env).
 * metadata.imported_from_env = true 로 표시(마이그레이션 202612030301 의 DO 블록 · beds24_adopt_env_state 가 이 줄을 찾는다).
 * 이미 그 표시 줄이 있으면: Vault 비밀이 있으면 Beds24 를 부르지 않고 그대로(다시 불러도 같다). 비밀이 없으면 env 토큰이
 * 그 줄과 같은 계정인지 확인한 뒤 비밀만 다시 쓴다(다른 계정 → account_mismatch). 비밀 없이 ok 를 돌려주지 않는다.
 * 초대 코드로 연결된 줄이 있으면 손대지 않는다.
 * **env 토큰은 어떤 경우에도 취소(DELETE)하지 않는다** — env 경로가 아직 쓰고, 되돌리기에도 필요하다.
 */
export async function adoptEnvBeds24Connection(
  input: { organizationId: string; refreshToken: string },
  deps: Beds24AdapterDeps,
): Promise<Beds24AdoptEnvResult> {
  const { store } = deps;
  const active = await store.listActive(input.organizationId);
  const existing = active.find((r) => r.purpose === "reservations");
  if (existing && existing.metadata.imported_from_env !== true) return { ok: false, error: "already_connected" };
  if (existing) {
    try {
      if (await store.readRefreshToken(input.organizationId, "reservations")) {
        return { ok: true, created: false, integrationId: existing.id };
      }
    } catch {
      console.error("[beds24/integration] adopt secret read failed");
      return { ok: false, error: "unavailable" };
    }
  }

  const fetchImpl = beds24FetchImpl(deps);
  const base = trimBase(deps.baseUrl);
  const integrationId = existing?.id ?? (deps.newId ?? (() => crypto.randomUUID()))();
  const hint: Beds24CreditHint = { ...hintFor(integrationId, input.organizationId, "auth", "token.get"), job: "integration_adopt_env" };

  try {
    const response = await beds24Fetch(
      `${base}/authentication/token`,
      { headers: { refreshToken: input.refreshToken, accept: "application/json" } },
      hint,
      fetchImpl,
    );
    if (!response.ok) return { ok: false, error: "unavailable" };
    const json = await readJson(response);
    const accessToken = asString(json?.token);
    if (!accessToken) return { ok: false, error: "unavailable" };
    const expiresIn = typeof json?.expiresIn === "number" ? json.expiresIn : 0;

    const inspected = await inspectToken(base, accessToken, "reservations", null, hint, fetchImpl, async (ownerId) => {
      if (existing) return ownerId === existing.externalAccountId ? "go" : "stop";
      return (await store.isAccountActiveInOtherOrg(input.organizationId, ownerId)) ? "stop" : "go";
    });
    if (!inspected.ok) {
      if (inspected.error === "stopped") return { ok: false, error: existing ? "account_mismatch" : "other_org" };
      if (inspected.error === "missing_scopes") return { ok: false, error: "missing_scopes" };
      return { ok: false, error: "unavailable" };
    }

    if (existing) {
      try {
        await store.writeRefreshToken(input.organizationId, "reservations", input.refreshToken, null);
      } catch {
        console.error("[beds24/integration] adopt secret rewrite failed");
        return { ok: false, error: "unavailable" };
      }
      if (expiresIn > 0) cacheAccessToken(existing.id, accessToken, expiresIn, deps.now ?? Date.now);
      return { ok: true, created: false, integrationId: existing.id };
    }

    const inserted = await store.insertConnection({
      id: integrationId,
      organizationId: input.organizationId,
      purpose: "reservations",
      method: "invite_code",
      externalAccountId: inspected.ownerId,
      scopes: inspected.scopes,
      metadata: { ...inspected.metadata, imported_from_env: true },
      createdBy: null,
    });
    if (!inserted.ok) return { ok: false, error: inserted.reason };

    try {
      await store.writeRefreshToken(input.organizationId, "reservations", input.refreshToken, null);
    } catch {
      console.error("[beds24/integration] adopt secret write failed");
      try {
        await store.deleteConnection(input.organizationId, integrationId);
      } catch {
        console.error("[beds24/integration] adopt rollback delete failed");
      }
      return { ok: false, error: "unavailable" };
    }

    if (expiresIn > 0) cacheAccessToken(integrationId, accessToken, expiresIn, deps.now ?? Date.now);
    return { ok: true, created: true, integrationId };
  } catch {
    console.error("[beds24/integration] adopt failed");
    return { ok: false, error: "unavailable" };
  }
}

/**
 * 다시 연결 — **같은 연결 줄(id)에 비밀만 교체.** 새 토큰의 계정(ownerId)이 줄의 external_account_id 와 같을 때만.
 * 다르면 account_mismatch + 받은 토큰을 DELETE 로 지운다. 회사는 부르는 쪽(세션)에서만 — 다른 회사 줄 id 는 not_found.
 * 성공: status=connected · 마지막 오류 비움 · metadata 에 누가 · 언제(last_reconnected_*). 옛 refresh token 은 지운다.
 */
export async function reconnectBeds24Integration(
  input: Beds24ReconnectInput,
  deps: Beds24AdapterDeps,
): Promise<Beds24ReconnectResult> {
  const code = normalizeBeds24InviteCode(input.code);
  if (!code) return { ok: false, error: "invalid" };

  const { store } = deps;

  // 사전 확인 — Beds24 를 부르기 전에.
  const row = await store.getById(input.organizationId, input.integrationId);
  if (!row || row.status === "disconnected" || row.organizationId !== input.organizationId || !row.externalAccountId) {
    return { ok: false, error: "not_found" };
  }
  const reservations =
    row.purpose === "reservations"
      ? null
      : ((await store.listActive(input.organizationId)).find((r) => r.purpose === "reservations") ?? null);

  // 두 다시 연결이 겹치면 둘 다 옛 토큰을 읽고 각자 새 비밀을 써서 먼저 쓴 쪽 토큰이 버려진 채 살아 남는다 —
  // Beds24 를 부르기 전에 연결별 잠금을 잡는다(초대 코드를 쓰지 않은 채 다시 시도할 수 있게).
  const lockId = randomBytes(12).toString("hex");
  let locked: boolean;
  try {
    locked = await store.tryReconnectLock(row.id, lockId);
  } catch {
    console.error("[beds24/integration] reconnect lock check failed");
    return { ok: false, error: "unavailable" };
  }
  if (!locked) return { ok: false, error: "unavailable" };
  try {
    return await reconnectLocked(input, deps, row, reservations, code);
  } finally {
    await store.releaseReconnectLock(row.id, lockId).catch(() => {
      console.error("[beds24/integration] reconnect lock release failed");
    });
  }
}

async function reconnectLocked(
  input: Beds24ReconnectInput,
  deps: Beds24AdapterDeps,
  row: Beds24IntegrationRecord,
  reservations: Beds24IntegrationRecord | null,
  code: string,
): Promise<Beds24ReconnectResult> {
  const { store } = deps;
  const fetchImpl = beds24FetchImpl(deps);
  const base = trimBase(deps.baseUrl);
  const now = deps.now ?? Date.now;
  const hint = hintFor(row.id, input.organizationId, "auth", "setup.get");
  const tokens = await exchangeInviteCode(base, code, row.id, hint, fetchImpl);
  if (!tokens.ok) return { ok: false, error: tokens.error };
  const { accessToken, refreshToken } = tokens;
  const fail = async <T extends Beds24ReconnectResult>(result: T): Promise<T> => {
    await revokeRefreshToken(base, refreshToken, hint, fetchImpl);
    return result;
  };

  try {
    const inspected = await inspectToken(base, accessToken, row.purpose, reservations, hint, fetchImpl, async (ownerId) =>
      // 다른 계정 — 결과 코드만(어느 계정인지 남기지 않음). 숙소 수는 세지 않는다.
      ownerId === row.externalAccountId ? "go" : "stop",
    );
    if (!inspected.ok) {
      if (inspected.error === "stopped") return fail({ ok: false, error: "account_mismatch" });
      if (inspected.error === "missing_scopes") {
        return fail({ ok: false, error: "missing_scopes", missingScopes: inspected.missingScopes });
      }
      return fail({ ok: false, error: "unavailable" });
    }

    // 일부만 보임을 이미 확인했고 보이는 숙소가 그대로면 확인 표시를 이어 간다.
    const previous = row.metadata ?? {};
    const sameProperties =
      Array.isArray(previous.property_ids) &&
      previous.property_ids.length === inspected.metadata.property_ids?.length &&
      [...previous.property_ids].sort().join(",") === [...(inspected.metadata.property_ids ?? [])].sort().join(",");
    const metadata: Beds24IntegrationMetadata = {
      ...inspected.metadata,
      ...(inspected.partial && sameProperties && previous.partial_view_acknowledged === true
        ? { partial_view_acknowledged: true }
        : {}),
      ...(previous.imported_from_env === true ? { imported_from_env: true } : {}),
      last_reconnected_at: new Date(now()).toISOString(),
      last_reconnected_by: input.actorUserId,
    };

    let oldRefreshToken: string | null = null;
    let oldKnown = true;
    try {
      oldRefreshToken = await store.readRefreshToken(input.organizationId, row.purpose);
    } catch {
      oldKnown = false; // 못 읽어도 다시 연결은 계속 — 옛 토큰만 못 지우고, 상태 표시가 실패해도 되돌리지 못한다.
    }

    try {
      await store.writeRefreshToken(input.organizationId, row.purpose, refreshToken, input.actorUserId);
    } catch {
      console.error("[beds24/integration] reconnect secret write failed");
      return fail({ ok: false, error: "unavailable" });
    }

    // 줄이 connected 가 되면 그 회사 가격 작업이 바로 돈다 — 그 전에 7일 넘게 기다린 묵은 작업을 끝낸다(세 번째 수정).
    if (row.purpose === "reservations") {
      try {
        await store.expireStalePriceJobs(input.organizationId);
      } catch {
        console.error("[beds24/integration] reconnect: stale price job expiry failed");
      }
    }

    try {
      await store.markReconnected(input.organizationId, row.id, { scopes: inspected.scopes, metadata });
    } catch {
      // 그 사이 다른 요청이 이 줄을 끊었으면(markReconnected 는 끊긴 줄을 건드리지 않음 → no_row) 방금 쓴 새 비밀이
      // 끊긴 줄 뒤에 살아 남는다 → 다시 읽어 disconnected 면 새 토큰을 Beds24 에서 폐기하고, 비밀은 아래 조건일 때만 지운다.
      // 그 밖(DB 오류 등)은 비밀이 이미 새것(같은 계정)이라 그대로 둔다 — 다음 refresh 가 새 토큰을 쓴다. 상태 표시만 실패.
      console.error("[beds24/integration] reconnect mark failed");
      let current: Beds24IntegrationRecord | null = null;
      let lookupFailed = false;
      try {
        current = await store.getById(input.organizationId, row.id);
      } catch {
        lookupFailed = true;
      }
      // 다시 읽기도 실패하면 줄이 살아 있다고 보고 되돌린다 — 새 비밀을 남긴 채 줄만 옛 상태로 두지 않게(수정 작은 3).
      if (lookupFailed || (current && current.status !== "disconnected")) {
        await rollbackReconnectSecret(deps, input.organizationId, row, refreshToken, oldKnown ? oldRefreshToken : undefined, hint, fetchImpl);
        return { ok: false, error: "unavailable" };
      }
      // 줄이 없어졌거나(지움) 끊겼다.
      {
        // 비밀은 (회사, 용도) 하나라 줄과 1:1 이 아니다 — 그 사이 같은 용도의 새 연결이 생겨 자기 비밀을 썼을 수 있다.
        // 지우기는 ① 같은 용도의 산 줄이 없고 ② 지금 비밀이 이 호출이 쓴 값일 때만. 받은 토큰 폐기는 항상.
        try {
          const live = await store.listActive(input.organizationId);
          const stored = live.some((r) => r.purpose === row.purpose)
            ? null
            : await store.readRefreshToken(input.organizationId, row.purpose);
          if (stored === refreshToken) await store.deleteRefreshToken(input.organizationId, row.purpose);
        } catch {
          console.error("[beds24/integration] reconnect cleanup: secret delete failed");
        }
        await revokeRefreshToken(base, refreshToken, { ...hint, action: "token.delete" }, fetchImpl);
      }
      return { ok: false, error: "unavailable" };
    }

    clearBeds24IntegrationTokenCache(row.id);
    cacheAccessToken(row.id, accessToken, tokens.expiresIn, now);
    if (oldRefreshToken && oldRefreshToken !== refreshToken && !isEnvOwnedRefreshToken(oldRefreshToken)) {
      await revokeRefreshToken(base, oldRefreshToken, { ...hint, action: "token.delete" }, fetchImpl);
    }
    return {
      ok: true,
      result: inspected.partial ? "partial_view" : "ok",
      integrationId: row.id,
      visiblePropertyCount: inspected.visibleCount,
      totalPropertyCount: inspected.total,
      roomCount: inspected.roomCount,
    };
  } catch {
    console.error("[beds24/integration] reconnect failed");
    return fail({ ok: false, error: "unavailable" });
  }
}

/**
 * 다시 연결의 쓰기 순서는 **비밀 먼저, 줄 표시 나중**이다. 줄 표시(markReconnected)만 실패하고 줄이 살아 있으면 비밀을 옛 값으로
 * 되돌린다(옛 비밀이 없었으면 지운다) → 줄 · 비밀이 다시 연결 전과 같아지고, 받은 새 토큰은 Beds24 에서 폐기한다.
 * 되돌리기도 실패하면 새 비밀(살아 있는 토큰)을 그대로 두고, Vault 에서 밀려난 옛 토큰을 폐기한다(env 토큰이면 두기).
 * 옛 값을 못 읽었으면(`old === undefined`) 되돌릴 값을 모르니 새 비밀을 두고 아무것도 폐기하지 않는다 — 줄은 needs_reconnect 그대로라
 * 다음 다시 연결이 그 비밀을 옛 토큰으로 읽어 정리한다.
 */
async function rollbackReconnectSecret(
  deps: Beds24AdapterDeps,
  organizationId: string,
  row: Beds24IntegrationRecord,
  newRefreshToken: string,
  old: string | null | undefined,
  hint: Beds24CreditHint,
  fetchImpl: typeof fetch,
): Promise<void> {
  if (old === undefined) return;
  const base = trimBase(deps.baseUrl);
  const revokeHint = { ...hint, action: "token.delete" };
  try {
    if (old === null) await deps.store.deleteRefreshToken(organizationId, row.purpose);
    else await deps.store.writeRefreshToken(organizationId, row.purpose, old, null);
  } catch {
    console.error("[beds24/integration] reconnect rollback: secret restore failed");
    if (old && old !== newRefreshToken && !isEnvOwnedRefreshToken(old)) await revokeRefreshToken(base, old, revokeHint, fetchImpl);
    return;
  }
  await revokeRefreshToken(base, newRefreshToken, revokeHint, fetchImpl);
}

/** refresh 시작 때 읽은 줄 상태 — 쓰기는 모두 이 값과 같을 때만(다시 연결이 끼면 0줄 → superseded). */
function refreshGuardFor(row: Beds24IntegrationRecord): Beds24RowGuard {
  const raw = (key: string): string | null => {
    const value = (row.metadata as Record<string, unknown>)[key];
    return value === undefined || value === null ? null : String(value);
  };
  return {
    status: row.status,
    metadata: {
      last_reconnected_at: raw("last_reconnected_at"),
      refresh_rejected_unknown_streak: raw("refresh_rejected_unknown_streak"),
    },
  };
}

function unknownStreakOf(row: Beds24IntegrationRecord): number {
  const value = Number((row.metadata as Record<string, unknown>).refresh_rejected_unknown_streak);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** 기본 경보 경로 — 플랫폼 기본 회사(`PLATFORM_HOME_ORGANIZATION_ID`)의 `ops_alert` 자리. 기본 회사가 없으면 보내지 않는다(닫힘). */
async function sendPlatformOpsAlert(text: string): Promise<void> {
  const home = getPlatformHomeOrganizationId();
  if (!home) {
    console.warn("[beds24/integration] ops alert skipped: no platform home");
    return;
  }
  const sent = await postOpsAlert(home, text);
  if (!sent.ok) console.warn("[beds24/integration] ops alert failed", sent.reason);
}

async function sendUnknownRejectionAlert(deps: Beds24AdapterDeps, organizationId: string): Promise<void> {
  // 운영 채널 경보 — 크론 · 서버 경로라 보는 사람의 로케일이 없다. 운영 언어(한국어) 고정 · UI 문구 아님(reviews-sync/health 와 같음).
  // 회사 id 와 코드만 — 응답 본문 · 연결 id · 토큰은 넣지 않는다.
  const text = `[Beds24] 회사 ${organizationId} — refresh_rejected_unknown ${REFRESH_REJECTED_UNKNOWN_ALERT_AT}회 연속 (실제 응답 확인 필요)`;
  try {
    await (deps.opsAlert ?? sendPlatformOpsAlert)(text);
  } catch {
    console.error("[beds24/integration] ops alert failed");
  }
}

export type Beds24DisconnectInput = {
  organizationId: string;
  integrationId: string;
};

export type Beds24DisconnectResult =
  | { ok: true; revoked: boolean }
  | { ok: false; error: "not_found" | "guest_messages_first" | "unavailable" };

/**
 * 연결 끊기(PMS 0-C-3) — 줄은 남기고(상태 disconnected) 비밀값은 지운다.
 *   * 예약용(기본) 연결은 손님 메시지 연결이 살아 있으면 끊지 않는다(guest_messages_first) — 말없이 하위 연결이
 *     멈추지 않게, 손님 메시지 연결부터 끊게 한다(설계 시안의 「함께 멈춤」 대신 막기 · 문서 56 §끊기).
 *   * 비밀은 줄이 아니라 (회사, 용도) 하나에 묶인다 — 같은 용도의 산 줄은 하나(부분 유니크). 그래서 「이 용도 비밀
 *     지우기」는 같은 용도의 더 새로운 산 연결이 가진 비밀을 지우면 안 된다.
 *   * 순서: ① 토큰 T1 읽기 → ② (T1 이 있으면) 비밀 지우기 → ③ 상태 disconnected(조건부) →
 *     ③-1 회사에 산 연결이 하나도 안 남았으면(지우기 직전에 다시 확인) 웹훅 비밀 `beds24.webhook_secret` 지우기(0-C-2a) →
 *     ④ 다시 읽어 T2 → ⑤ T1 · T2 폐기(같은 값은 한 번, best effort).
 *     - ① 읽기 오류 · ② 지우기 실패: 아무것도 바꾸지 않고 unavailable — 줄이 그대로 보여 다시 누르면 처음부터.
 *       (T1 이 null 이면 지울 · 폐기할 것이 없을 뿐 — 계속.)
 *     - ③-1 은 ③ 이 성공한 뒤에만 — 「연결됨」 줄이 웹훅 비밀 없이 남아 받기가 조용히 멈추지 않게. 실패는 로그만(T2 와 같음);
 *       남은 비밀은 맞는 산 연결 줄이 없어 아무 배달도 열지 못한다. 다른 산 연결(예: 손님 메시지만 끊기)이 있으면 지우지 않는다.
 *     - ③ 이 실패하면 unavailable. 비밀은 이미 지워져 T1 은 어디에도 안 남으니 T1 만 폐기한다(다시 누르면 끊김으로 끝남).
 *       ③ 에서 줄이 이미 끊겨 있으면(다른 요청이 먼저) 그대로 ok.
 *     - ④ T2 가 있으면 ②와 ③ 사이에 다시 연결이 끼어 새 비밀을 쓴 것 → 같은 용도의 산 줄이 없을 때만 지우고
 *       폐기한다. 산 줄이 있으면 그 연결의 비밀이라 지우지도 폐기하지도 않는다. 지우기 실패는 로그만.
 *     - 상태를 비밀 뒤에 바꾸는 까닭: 비밀 지우기가 실패해도 줄이 「연결됨」으로 남아 다시 시도할 수 있게.
 *       다시 연결이 ③ 뒤에 끝나면 그쪽 markReconnected 가 끊긴 줄에서 실패하고 자기 토큰을 정리한다
 *       (reconnectBeds24Integration — 같은 조건: 산 줄 없음 · 비밀이 자기 값일 때만 지움).
 *   * `revoked` = 시도한 폐기가 모두 받아들여졌는지(시도가 없으면 false). 서버 액션은 이 값을 클라이언트에 넘기지 않는다.
 */
export async function disconnectBeds24Integration(
  input: Beds24DisconnectInput,
  deps: Beds24AdapterDeps,
): Promise<Beds24DisconnectResult> {
  const { store } = deps;
  const row = await store.getById(input.organizationId, input.integrationId);
  if (!row || row.status === "disconnected") return { ok: false, error: "not_found" };
  const active = await store.listActive(input.organizationId);
  if (row.purpose === "reservations" && active.some((r) => r.purpose === "guest_messages" && r.id !== row.id)) {
    return { ok: false, error: "guest_messages_first" };
  }

  const fetchImpl = beds24FetchImpl(deps);
  const base = trimBase(deps.baseUrl);
  const hint = hintFor(row.id, input.organizationId, "auth", "token.delete");
  const revokeAll = async (tokens: (string | null)[]) => {
    const unique = [...new Set(tokens.filter((t): t is string => Boolean(t)))].filter((t) => !isEnvOwnedRefreshToken(t));
    let allOk = unique.length > 0;
    for (const token of unique) {
      if (!(await revokeRefreshToken(base, token, hint, fetchImpl))) allOk = false;
    }
    return allOk;
  };

  // ① 읽기
  let first: string | null;
  try {
    first = await store.readRefreshToken(input.organizationId, row.purpose);
  } catch {
    console.warn("[beds24/integration] disconnect: token read failed");
    return { ok: false, error: "unavailable" };
  }

  // ② 비밀 지우기 — 실패하면 아무것도 바꾸지 않는다(줄 그대로 → 다시 시도).
  if (first) {
    try {
      await store.deleteRefreshToken(input.organizationId, row.purpose);
    } catch (error) {
      console.error("[beds24/integration] disconnect: secret delete failed", error instanceof Error ? error.message : "unknown");
      return { ok: false, error: "unavailable" };
    }
  }

  // ③ 상태 표시(조건부 — 이미 끊긴 줄이면 false 지만 결과는 같다)
  try {
    await store.markDisconnected(input.organizationId, row.id);
  } catch (error) {
    console.error("[beds24/integration] disconnect failed", error instanceof Error ? error.message : "unknown");
    if (first) await revokeAll([first]); // 비밀은 이미 지웠다 — 어디에도 안 남은 토큰
    return { ok: false, error: "unavailable" };
  }
  clearBeds24IntegrationTokenCache(row.id);

  // ③-1 웹훅 비밀(회사당 하나) — 지우기 직전에 산 연결이 없는지 다시 본다(그 사이 연결 더하기 · 다시 연결).
  try {
    if ((await store.listActive(input.organizationId)).length === 0) {
      await store.deleteWebhookSecret(input.organizationId);
    }
  } catch (error) {
    console.error("[beds24/integration] disconnect: webhook secret delete failed", error instanceof Error ? error.message : "unknown");
  }

  // ④ 다시 읽기 — ②와 ③ 사이에 다시 연결이 새 비밀을 썼는지
  let slipped: string | null = null;
  try {
    const second = await store.readRefreshToken(input.organizationId, row.purpose);
    if (second) {
      const live = await store.listActive(input.organizationId);
      if (!live.some((r) => r.purpose === row.purpose)) {
        slipped = second;
        try {
          await store.deleteRefreshToken(input.organizationId, row.purpose);
        } catch (error) {
          console.error("[beds24/integration] disconnect: late secret delete failed", error instanceof Error ? error.message : "unknown");
        }
      }
    }
  } catch {
    console.warn("[beds24/integration] disconnect: re-read failed");
  }

  // ⑤ 폐기(best effort · 같은 값은 한 번)
  const revoked = await revokeAll([first, slipped]);
  return { ok: true, revoked };
}

export type Beds24IssueWebhookSecretInput = {
  organizationId: string;
  integrationId: string;
  actorUserId: string;
};

export type Beds24IssueWebhookSecretResult =
  | { ok: true; secret: string; last4: string }
  | { ok: false; error: "not_found" | "unavailable" };

/**
 * 연결 주소 웹훅 비밀 만들기 · 바꾸기(PMS 0-C-2a) — 난수 32바이트(base64url), Vault(`beds24.webhook_secret`)에 쓰고
 * 값은 이번 한 번만 돌려준다(화면이 Beds24 에 넣을 수 있게). 표에는 끝 4자리만. 회사당 하나라 바꾸면 예전 값은 바로 안 맞는다.
 * 끊긴 줄 · 다른 회사 줄은 not_found.
 */
export async function issueBeds24WebhookSecret(
  input: Beds24IssueWebhookSecretInput,
  deps: Pick<Beds24AdapterDeps, "store">,
): Promise<Beds24IssueWebhookSecretResult> {
  const row = await deps.store.getById(input.organizationId, input.integrationId);
  if (!row || row.organizationId !== input.organizationId || row.status === "disconnected") return { ok: false, error: "not_found" };
  const secret = randomBytes(32).toString("base64url");
  try {
    await deps.store.writeWebhookSecret(input.organizationId, secret, input.actorUserId);
  } catch (error) {
    console.error("[beds24/integration] webhook secret write failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "unavailable" };
  }
  return { ok: true, secret, last4: secret.slice(-4) };
}

export type Beds24PropertyRecheckResult =
  | {
      ok: true;
      /** 지금 이 토큰으로 보이는 숙소 id. null = 쪽 상한에 걸려 끝까지 못 셈(좁히지 않는다). */
      allowedPropertyIds: string[] | null;
      /** 연결 때 본 숙소(metadata.property_ids) 중 지금 안 보이는 것. */
      missingPropertyIds: string[];
    }
  | { ok: false; error: "not_found" | "properties_unavailable" | "time_budget" | Exclude<Beds24RefreshResult, { ok: true }>["error"] };

/**
 * 동기화 때 숙소 다시 보기(PMS 0-C-2b-2 ⑦) — 연결 때 본 숙소 중 지금 토큰이 못 보는 것을 `metadata.missing_property_ids` 에
 * 기록하고(바뀔 때만 · 확인 시각 `property_ids_checked_at`), 보정이 쓸 「보이는 숙소」를 돌려준다. 연결 때 목록(property_ids)은 그대로.
 * 숙소 목록을 못 읽으면 ok:false — 호출부는 그 연결을 이번에 건너뛴다(못 본 채로 쓰지 않는다).
 */
export async function recheckBeds24IntegrationProperties(
  ref: IntegrationRef,
  deps: Beds24AdapterDeps,
  options: { deadlineMs?: number } = {},
): Promise<Beds24PropertyRecheckResult> {
  const { organizationId, integrationId } = ref;
  const row = await deps.store.getById(organizationId, integrationId);
  if (!row || row.organizationId !== organizationId || row.status === "disconnected") return { ok: false, error: "not_found" };
  const refreshed = await refreshBeds24Integration(ref, deps, { deadlineMs: options.deadlineMs });
  if (!refreshed.ok) return { ok: false, error: refreshed.error };

  const hint: Beds24CreditHint = { ...hintFor(integrationId, organizationId, "rooms_sync", "properties.get"), job: "integration_property_recheck" };
  let visible: PropertyCount;
  try {
    visible = await countVisibleProperties(trimBase(deps.baseUrl), refreshed.accessToken, hint, beds24FetchImpl(deps), options.deadlineMs);
  } catch (error) {
    const aborted = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    visible = aborted && options.deadlineMs !== undefined ? { ok: false, timedOut: true } : { ok: false };
  }
  if (!visible.ok) return { ok: false, error: visible.timedOut ? "time_budget" : "properties_unavailable" };
  if (visible.truncated) return { ok: true, allowedPropertyIds: null, missingPropertyIds: [] };

  // refresh 가 metadata 를 바꿨을 수 있다(연속 거절 수) — 다시 읽은 줄 위에 쓴다.
  const latest = (await deps.store.getById(organizationId, integrationId)) ?? row;
  const seen = new Set(visible.propertyIds);
  const expected = Array.isArray(latest.metadata.property_ids) ? latest.metadata.property_ids : [];
  const missing = expected.filter((id) => !seen.has(id));
  const previous = Array.isArray(latest.metadata.missing_property_ids) ? (latest.metadata.missing_property_ids as string[]) : null;
  const changed = previous === null ? missing.length > 0 : [...previous].sort().join(",") !== [...missing].sort().join(",");
  if (changed) {
    const now = deps.now ?? Date.now;
    const marked = await deps.store.markRefreshSuccess(organizationId, integrationId, {
      // 읽은 뒤 다시 연결 · 거절 수가 바뀌었으면 쓰지 않는다(다음 동기화가 다시 본다) — 남의 새 metadata 를 덮지 않게.
      guard: refreshGuardFor(latest),
      metadata: { ...latest.metadata, missing_property_ids: missing, property_ids_checked_at: new Date(now()).toISOString() },
    });
    if (marked !== "applied") console.warn("[beds24/integration] property recheck not recorded", marked);
  }
  if (missing.length > 0) console.warn("[beds24/integration] properties no longer visible", { integrationId, missing: missing.length });
  return { ok: true, allowedPropertyIds: visible.propertyIds, missingPropertyIds: missing };
}

/** 대상 몫(`performance.now()` 시계의 마감). 없으면 몫 없이 — 사람이 누른 동작 등. */
type RefreshOptions = { deadlineMs?: number };

const TIME_BUDGET: Beds24RefreshResult = { ok: false, error: "time_budget" };

/** 남은 몫(ms). 마감이 없으면 Infinity. */
function remainingBudgetMs(deadlineMs: number | undefined): number {
  return deadlineMs === undefined || !Number.isFinite(deadlineMs) ? Infinity : deadlineMs - performance.now();
}

/**
 * 같은 프로세스의 같은 연결 refresh 는 하나로 합친다. 마감은 처음 시작한 쪽 것이 실제 요청에 걸리고, 뒤에 붙은 쪽은 자기 몫이
 * 끝나면 time_budget 으로 먼저 돌아간다(돌던 요청은 계속 — 결과는 캐시로 다음 회차가 쓴다).
 */
export function refreshBeds24Integration(
  ref: IntegrationRef,
  deps: Beds24AdapterDeps,
  options: RefreshOptions = {},
): Promise<Beds24RefreshResult> {
  if (remainingBudgetMs(options.deadlineMs) <= 0) return Promise.resolve(TIME_BUDGET);
  const key = `${ref.organizationId}:${ref.integrationId}`;
  const running = refreshInFlight.get(key);
  if (running) return withinBudget(running, options.deadlineMs);
  const started = refreshWithBackoff(ref, deps, options).finally(() => refreshInFlight.delete(key));
  refreshInFlight.set(key, started);
  return started;
}

async function withinBudget(task: Promise<Beds24RefreshResult>, deadlineMs: number | undefined): Promise<Beds24RefreshResult> {
  const remaining = remainingBudgetMs(deadlineMs);
  if (remaining === Infinity) return task;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<Beds24RefreshResult>((resolve) => {
    timer = setTimeout(() => resolve(TIME_BUDGET), Math.max(0, remaining));
  });
  try {
    return await Promise.race([task, expired]);
  } finally {
    clearTimeout(timer);
  }
}

async function refreshWithBackoff(ref: IntegrationRef, deps: Beds24AdapterDeps, options: RefreshOptions): Promise<Beds24RefreshResult> {
  const now = deps.now ?? Date.now;
  const result = await refreshOnce(ref, deps, () => {
    const backoff = refreshBackoff.get(ref.integrationId);
    return backoff !== undefined && now() < backoff.untilMs;
  }, options);
  if (result.ok) {
    refreshBackoff.delete(ref.integrationId);
  } else if (result.error === "unavailable" && !("backedOff" in result)) {
    const failures = (refreshBackoff.get(ref.integrationId)?.failures ?? 0) + 1;
    const waitMs = Math.min(REFRESH_BACKOFF_BASE_MS * 2 ** (failures - 1), REFRESH_BACKOFF_MAX_MS);
    refreshBackoff.set(ref.integrationId, { failures, untilMs: now() + waitMs });
  }
  if (!result.ok && "backedOff" in result) return { ok: false, error: result.error };
  return result;
}

type RefreshOnceResult = Beds24RefreshResult | { ok: false; error: "unavailable"; backedOff: true };

async function refreshOnce(
  ref: IntegrationRef,
  deps: Beds24AdapterDeps,
  backingOff: () => boolean,
  options: RefreshOptions,
): Promise<RefreshOnceResult> {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const { organizationId, integrationId } = ref;
  const row = await store.getById(organizationId, integrationId);
  if (!row || row.organizationId !== organizationId) return { ok: false, error: "not_found" };
  forgetIfRowChanged(row);

  // 사람이 다시 연결해야 하는 줄 — Beds24 를 부르지 않는다(캐시도 쓰지 않음).
  if (
    row.status === "needs_reconnect" ||
    row.status === "disconnected" ||
    (row.status === "error" && row.lastErrorCode !== null && REFRESH_BLOCKED_ERROR_CODES.has(row.lastErrorCode))
  ) {
    tokenCache.delete(integrationId);
    return { ok: false, error: "needs_reconnect" };
  }

  const cached = tokenCache.get(integrationId);
  if (cached && now() < cached.expiresAtMs - TOKEN_EXPIRY_MARGIN_MS) {
    return { ok: true, accessToken: cached.accessToken, expiresAt: new Date(cached.expiresAtMs).toISOString(), credits: null };
  }
  tokenCache.delete(integrationId);
  if (backingOff()) return { ok: false, error: "unavailable", backedOff: true };

  // 프로세스 사이 겹침(수정 F) — 같은 연결의 refresh 는 DB 잠금 `beds24_refresh:<연결 id>` 를 잡은 쪽 하나만 Beds24 를 부른다.
  // 진 쪽은 잠시 기다렸다 다시 잡고, 잡으면 Vault 를 그때 읽는다(이긴 쪽이 회전한 새 refresh token). 끝내 못 잡으면 이번은
  // unavailable — 아무것도 기록하지 않고 쉬기도 켜지 않는다(옛 토큰으로 불러 건강한 연결을 needs_reconnect 로 만들지 않게).
  // 대상 몫이 있으면 남은 시간보다 길게 자지 않는다 — 다음 기다림이 몫을 넘으면 time_budget 으로 끝(기록 없음, 세 번째 수정).
  const lockId = randomBytes(12).toString("hex");
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let locked = false;
  try {
    for (let attempt = 0; ; attempt += 1) {
      locked = await store.tryRefreshLock(integrationId, lockId);
      if (locked || attempt >= REFRESH_LOCK_WAITS_MS.length) break;
      if (REFRESH_LOCK_WAITS_MS[attempt] >= remainingBudgetMs(options.deadlineMs)) return TIME_BUDGET;
      await sleep(REFRESH_LOCK_WAITS_MS[attempt]);
      const fresh = tokenCache.get(integrationId);
      if (fresh && now() < fresh.expiresAtMs - TOKEN_EXPIRY_MARGIN_MS) {
        return { ok: true, accessToken: fresh.accessToken, expiresAt: new Date(fresh.expiresAtMs).toISOString(), credits: null };
      }
    }
  } catch {
    console.error("[beds24/integration] refresh lock check failed");
    return { ok: false, error: "unavailable", backedOff: true };
  }
  if (!locked) return { ok: false, error: "unavailable", backedOff: true };
  try {
    // 잠금을 기다린 사이 줄이 바뀌었을 수 있다(다시 연결 · 끊기) — 잡은 뒤의 줄로 판단한다.
    const lockedRow = await store.getById(organizationId, integrationId);
    if (!lockedRow || lockedRow.organizationId !== organizationId) return { ok: false, error: "not_found" };
    if (remainingBudgetMs(options.deadlineMs) <= 0) return TIME_BUDGET;
    return await refreshLocked(ref, deps, lockedRow, options);
  } finally {
    await store.releaseRefreshLock(integrationId, lockId).catch(() => {
      console.error("[beds24/integration] refresh lock release failed");
    });
  }
}

async function refreshLocked(
  ref: IntegrationRef,
  deps: Beds24AdapterDeps,
  row: Beds24IntegrationRecord,
  options: RefreshOptions,
): Promise<RefreshOnceResult> {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const { organizationId, integrationId } = ref;
  if (
    row.status === "needs_reconnect" ||
    row.status === "disconnected" ||
    (row.status === "error" && row.lastErrorCode !== null && REFRESH_BLOCKED_ERROR_CODES.has(row.lastErrorCode))
  ) {
    tokenCache.delete(integrationId);
    return { ok: false, error: "needs_reconnect" };
  }

  // 이 회차의 모든 상태 쓰기는 guard 조건부 — 그 사이 다시 연결(status · last_reconnected_at 갱신)이 끼면 0줄 → superseded.
  const guard = refreshGuardFor(row);
  const superseded: Beds24RefreshResult = { ok: false, error: "superseded" };
  /** 실패 기록. no_match → superseded(오류 코드 안 씀) · DB 오류(failed) → 원래 결과 그대로. */
  const recordFailure = async (
    failure: Parameters<Beds24IntegrationStore["markRefreshFailure"]>[2],
    result: Beds24RefreshResult,
  ): Promise<Beds24RefreshResult> => {
    const marked = await store.markRefreshFailure(organizationId, integrationId, failure, guard);
    if (marked === "no_match") {
      tokenCache.delete(integrationId);
      return superseded;
    }
    // 위에서 needs_reconnect 줄은 이미 돌려보냈고 guard 가 상태를 고정하니, 적용됨 = 이번에 바뀐 것.
    if (marked === "applied" && failure.status === "needs_reconnect" && deps.onNeedsReconnect) {
      try {
        deps.onNeedsReconnect({ organizationId, integrationId, purpose: row.purpose, generation: guard.metadata.last_reconnected_at ?? null });
      } catch {
        console.error("[beds24/integration] needs_reconnect notify failed");
      }
    }
    return result;
  };

  const refreshToken = await store.readRefreshToken(organizationId, row.purpose);
  if (!refreshToken) {
    return recordFailure({ code: "missing_refresh_token", status: "needs_reconnect" }, { ok: false, error: "needs_reconnect" });
  }

  const base = trimBase(deps.baseUrl);
  const fetchImpl = beds24FetchImpl(deps);
  const hint: Beds24CreditHint = { ...hintFor(integrationId, organizationId, "auth", "token.get"), job: "integration_refresh" };
  // 몫 signal 이 남은 몫으로 끊는가(30초 상한이 아니라) — 그때 끊긴 건 Beds24 탓이 아니라 우리 몫이 끝난 것.
  const budgetSignal = beds24DeadlineSignal(options.deadlineMs);
  const budgetBound = remainingBudgetMs(options.deadlineMs) <= BEDS24_DEADLINE_FETCH_MAX_MS;
  let response: Response;
  try {
    response = await beds24Fetch(
      `${base}/authentication/token`,
      { headers: { refreshToken, accept: "application/json" }, ...(budgetSignal ? { signal: budgetSignal } : {}) },
      hint,
      fetchImpl,
    );
  } catch (error) {
    if (isTimeoutError(error) && budgetSignal?.aborted && budgetBound) return TIME_BUDGET;
    // 시간 제한 · 네트워크 = 일시 오류: 상태 그대로, 코드만.
    return recordFailure({ code: isTimeoutError(error) ? "timeout" : "network" }, { ok: false, error: "unavailable" });
  }

  // 연결이 429 로 쉬는 중(우리 쪽 응답) — Beds24 를 부르지 않았다. 기록 · backoff 없이 이번만 건너뛴다.
  if (isBeds24PausedResponse(response)) return { ok: false, error: "unavailable", backedOff: true };
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    // 실제 응답 확인 대기(17b-0C) — 본문이 「token 이 만료 · 무효 · 취소됨」을 분명히 말할 때만 needs_reconnect.
    // 본문은 분류에만 쓰고 어디에도 남기지 않는다.
    const text = await readText(response);
    if (isBeds24RefreshTokenDeadResponse(text)) {
      // 덤: Vault 를 다시 읽어 그 사이 다른 토큰이 들어왔으면(다시 연결) 이 거절은 옛 토큰 얘기 → superseded.
      // 값은 비교에만 쓰고 로그 · 결과로 내보내지 않는다. 읽기 오류면 조건부 update 에 맡긴다.
      try {
        const current = await store.readRefreshToken(organizationId, row.purpose);
        if (current && current !== refreshToken) {
          tokenCache.delete(integrationId);
          return superseded;
        }
      } catch {
        console.error("[beds24/integration] refresh token re-read failed");
      }
      return recordFailure({ code: "refresh_token_invalid", status: "needs_reconnect" }, { ok: false, error: "needs_reconnect" });
    }
    // 판단 안 됨 — 상태 그대로 · refresh_rejected_unknown · 연속 횟수 +1(3번째에 운영 경보 한 번).
    const streak = unknownStreakOf(row) + 1;
    const marked = await store.markRefreshFailure(
      organizationId,
      integrationId,
      { code: "refresh_rejected_unknown", metadata: { ...row.metadata, refresh_rejected_unknown_streak: streak } },
      guard,
    );
    if (marked === "no_match") return superseded;
    if (marked === "applied" && streak === REFRESH_REJECTED_UNKNOWN_ALERT_AT) await sendUnknownRejectionAlert(deps, organizationId);
    return { ok: false, error: "unavailable" };
  }
  if (!response.ok) {
    return recordFailure({ code: `http_${response.status}` }, { ok: false, error: "unavailable" });
  }
  const json = await readJson(response);
  const accessToken = asString(json?.token);
  if (!accessToken) {
    return recordFailure({ code: "invalid_response" }, { ok: false, error: "unavailable" });
  }

  // 가정: refresh token 은 바뀌지 않는다. 그래도 새 값이 오면 Vault 에 저장(시스템이 넣음 → actor null).
  // 그 사이 다시 연결이 새 비밀을 넣었으면 덮어쓰지 않는다(Vault 다시 읽어 비교 — 값은 비교에만).
  const rotated = asString(json?.refreshToken);
  let rotateFailed = false;
  if (rotated && rotated !== refreshToken) {
    try {
      const current = await store.readRefreshToken(organizationId, row.purpose);
      if (current !== refreshToken) return superseded;
      await store.writeRefreshToken(organizationId, row.purpose, rotated, null);
    } catch {
      rotateFailed = true;
      console.error("[beds24/integration] rotated refresh token write failed");
    }
  }

  const expiresIn = Number(json?.expiresIn);
  const expiresAtMs = now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 0);
  let marked: Awaited<ReturnType<Beds24IntegrationStore["markRefreshSuccess"]>>;
  if (rotateFailed) {
    marked = await store.markRefreshFailure(organizationId, integrationId, { code: "refresh_token_rotate_failed" }, guard);
  } else {
    // 성공도 guard 조건부 — 상태는 안 바꾸지만 metadata(연속 횟수 0)를 쓰므로 다시 연결의 metadata 를 덮지 않게.
    const metadata = unknownStreakOf(row) > 0 ? { ...row.metadata, refresh_rejected_unknown_streak: 0 } : undefined;
    marked = await store.markRefreshSuccess(organizationId, integrationId, { guard, metadata });
  }
  // 그 사이 다시 연결됨 — 옛 refresh token 으로 받은 access token 은 캐시하지 않고 이번 회차만 건너뜀.
  if (marked === "no_match") return superseded;
  if (expiresAtMs > now()) tokenCache.set(integrationId, { accessToken, expiresAtMs });
  return { ok: true, accessToken, expiresAt: new Date(expiresAtMs).toISOString(), credits: readBeds24Credits(response.headers) };
}

export function getBeds24IntegrationAdapter(
  deps: Beds24AdapterDeps,
): IntegrationAdapter<Beds24ConnectInput, Beds24ConnectResult, Beds24RefreshResult> {
  return {
    provider: "beds24",
    connect: (input) => connectBeds24Integration(input, deps),
    refresh: (ref) => refreshBeds24Integration(ref, deps),
    async sync() {
      throw new IntegrationNotImplementedError("beds24", "sync");
    },
    async write() {
      throw new IntegrationNotImplementedError("beds24", "write");
    },
  };
}
