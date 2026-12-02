"use server";

/**
 * Beds24 회사별 연결 — 초대 코드 연결 · 손님 메시지 대체 스위치(PMS 0-C-1, 서버만. 화면은 0-C-3).
 * 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-1 구현(202612020012)」 · docs/engineering/01-beds24-integration.md.
 *
 * - 공용 액션 규칙: redirect 없이 `forbidden` — getAdminSessionForApi. 회사는 세션에서만.
 * - 연결: `integrations.manage` 권한. 손님 메시지 연결은 env 막음 스위치(BEDS24_GUEST_MESSAGES_CONNECT_ENABLED=1)가
 *   열려 있을 때만 — 지금은 손님 메시지가 env 토큰으로 돌고, 연결별 동기화는 0-C-2.
 * - 다시 연결: `integrations.manage` 권한. 같은 연결 줄에 비밀만 교체 — 새 토큰의 계정이 줄의 계정과 같을 때만(아니면 account_mismatch).
 * - 대체 스위치: `integrations.manage` 권한(역할 기본 + 개별 부여, 2026-12-02 foldy-04 판정) — 막히면 forbidden(redirect 없음).
 * - 초대 코드 · 토큰은 응답 · 로그에 남기지 않는다. 결과는 오류 키만.
 * - 지금 돌고 있는 env 동기화 · 웹훅 · 크론은 이 파일과 상관없다.
 */

import { getAdminSessionForApi } from "@/lib/admin-session";
import { withBeds24CreditScope, userCreditActor } from "@/lib/beds24/credit-ledger";
import {
  connectBeds24Integration,
  reconnectBeds24Integration,
  type Beds24AdapterDeps,
  type Beds24ConnectResult,
  type Beds24ReconnectResult,
} from "@/lib/beds24/integration-adapter";
import {
  beds24ApiBaseUrl,
  isBeds24GuestMessagesConnectEnabled,
  isBeds24IntegrationPurpose,
} from "@/lib/beds24/integration-rules";
import { createSupabaseBeds24IntegrationStore, writeGuestMessagesFallbackSetting } from "@/lib/beds24/integration-store";
import { hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type Beds24ConnectActionResult =
  | Exclude<Beds24ConnectResult, { ok: true }>
  | Omit<Extract<Beds24ConnectResult, { ok: true }>, "integrationId">
  | { ok: false; error: "forbidden" | "disabled" };

export type Beds24ReconnectActionResult =
  | Exclude<Beds24ReconnectResult, { ok: true }>
  | Omit<Extract<Beds24ReconnectResult, { ok: true }>, "integrationId">
  | { ok: false; error: "forbidden" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function adapterDeps(): Beds24AdapterDeps {
  return {
    store: createSupabaseBeds24IntegrationStore(),
    fetchImpl: (url, init) => fetch(url, init),
    now: Date.now,
    baseUrl: beds24ApiBaseUrl(process.env.BEDS24_API_BASE_URL),
  };
}

export async function connectBeds24WithInviteCode(input: { code: string; purpose: string }): Promise<Beds24ConnectActionResult> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return { ok: false, error: "forbidden" };
  const { session } = auth;
  if (!hasOrganizationContext(session) || !session.capabilities.includes("integrations.manage")) {
    return { ok: false, error: "forbidden" };
  }

  if (!input || typeof input !== "object" || typeof input.code !== "string" || !isBeds24IntegrationPurpose(input.purpose)) {
    return { ok: false, error: "invalid" };
  }
  const purpose = input.purpose;
  if (purpose === "guest_messages" && !isBeds24GuestMessagesConnectEnabled(process.env.BEDS24_GUEST_MESSAGES_CONNECT_ENABLED)) {
    return { ok: false, error: "disabled" };
  }

  const organizationId = session.organization.id;
  try {
    const result = await withBeds24CreditScope(
      { actor: userCreditActor({ id: session.user.id }), organizationId },
      () =>
        connectBeds24Integration(
          { organizationId, purpose, code: input.code, actorUserId: session.user.id },
          adapterDeps(),
        ),
    );
    if (!result.ok) return result;
    // 연결 id 는 화면에 필요 없다 — 결과 · 숫자만.
    return {
      ok: true,
      result: result.result,
      visiblePropertyCount: result.visiblePropertyCount,
      totalPropertyCount: result.totalPropertyCount,
      roomCount: result.roomCount,
    };
  } catch {
    console.error("[beds24-connection] connect failed");
    return { ok: false, error: "unavailable" };
  }
}

/** 고장 난(또는 살아 있는) 연결을 같은 줄에서 다시 연결 — 회사는 세션에서만, 연결 id 는 그 회사 안에서만 찾는다. */
export async function reconnectBeds24WithInviteCode(input: {
  integrationId: string;
  code: string;
}): Promise<Beds24ReconnectActionResult> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return { ok: false, error: "forbidden" };
  const { session } = auth;
  if (!hasOrganizationContext(session) || !session.capabilities.includes("integrations.manage")) {
    return { ok: false, error: "forbidden" };
  }
  if (
    !input ||
    typeof input !== "object" ||
    typeof input.code !== "string" ||
    typeof input.integrationId !== "string" ||
    !UUID_PATTERN.test(input.integrationId)
  ) {
    return { ok: false, error: "invalid" };
  }

  const organizationId = session.organization.id;
  try {
    const result = await withBeds24CreditScope(
      { actor: userCreditActor({ id: session.user.id }), organizationId },
      () =>
        reconnectBeds24Integration(
          {
            organizationId,
            integrationId: input.integrationId.toLowerCase(),
            code: input.code,
            actorUserId: session.user.id,
          },
          adapterDeps(),
        ),
    );
    if (!result.ok) return result;
    return {
      ok: true,
      result: result.result,
      visiblePropertyCount: result.visiblePropertyCount,
      totalPropertyCount: result.totalPropertyCount,
      roomCount: result.roomCount,
    };
  } catch {
    console.error("[beds24-connection] reconnect failed");
    return { ok: false, error: "unavailable" };
  }
}

export async function setGuestMessagesFallbackToPrimary(input: {
  enabled: boolean;
}): Promise<{ ok: true; enabled: boolean } | { ok: false; error: "forbidden" | "invalid" | "failed" }> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return { ok: false, error: "forbidden" };
  const { session } = auth;
  if (!hasOrganizationContext(session) || !session.capabilities.includes("integrations.manage")) {
    return { ok: false, error: "forbidden" };
  }
  if (!input || typeof input !== "object" || typeof input.enabled !== "boolean") return { ok: false, error: "invalid" };

  try {
    await writeGuestMessagesFallbackSetting(getSupabaseServiceClient(), session.organization.id, input.enabled);
    return { ok: true, enabled: input.enabled };
  } catch {
    console.error("[beds24-connection] fallback write failed");
    return { ok: false, error: "failed" };
  }
}
