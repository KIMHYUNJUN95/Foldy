"use server";

/**
 * Beds24 회사별 연결 — 초대 코드 연결 · 손님 메시지 대체 스위치(PMS 0-C-1, 서버만. 화면은 0-C-3).
 * 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-1 구현(202612020012)」 · docs/engineering/01-beds24-integration.md.
 *
 * - 공용 액션 규칙: redirect 없이 `forbidden` — getAdminSessionForApi. 회사는 세션에서만.
 * - 연결: `integrations.manage` 권한. 손님 메시지 연결은 env 막음 스위치(BEDS24_GUEST_MESSAGES_CONNECT_ENABLED=1)가
 *   열려 있을 때만 — 지금은 손님 메시지가 env 토큰으로 돌고, 연결별 동기화는 0-C-2.
 * - 기본 회사(PLATFORM_HOME_ORGANIZATION_ID) + env Beds24 토큰이 있으면 env 에서 옮긴 줄(imported_from_env)이 생기기 전까지
 *   초대 코드 연결을 막는다(`use_env_adopt`) — 새 줄이 생기면 env 대상이 멈추는데 env 토큰은 그대로 살아 있어 두 길이 갈린다.
 *   옮기기는 POST /api/beds24/adopt-env(0-C-2b-2 에서 켬). 다시 연결은 이미 있는 줄에만 하므로 따로 막지 않는다.
 * - 다시 연결: `integrations.manage` 권한. 같은 연결 줄에 비밀만 교체 — 새 토큰의 계정이 줄의 계정과 같을 때만(아니면 account_mismatch).
 * - 대체 스위치: `integrations.manage` 권한(역할 기본 + 개별 부여, 2026-12-02 foldy-04 판정) — 막히면 forbidden(redirect 없음).
 * - 초대 코드 · 토큰은 응답 · 로그에 남기지 않는다. 결과는 오류 키만.
 * - 지금 돌고 있는 env 동기화 · 웹훅 · 크론은 이 파일과 상관없다.
 */

import { logActivityAfterResponse } from "@/lib/activity-log";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { withBeds24CreditScope, userCreditActor } from "@/lib/beds24/credit-ledger";
import {
  connectBeds24Integration,
  reconnectBeds24Integration,
  type Beds24ConnectResult,
  type Beds24ReconnectResult,
} from "@/lib/beds24/integration-adapter";
import { beds24IntegrationAdapterDeps } from "@/lib/beds24/integration-deps";
import {
  isBeds24GuestMessagesConnectEnabled,
  isBeds24IntegrationPurpose,
} from "@/lib/beds24/integration-rules";
import { writeGuestMessagesFallbackSetting } from "@/lib/beds24/integration-store";
import { getOptionalBeds24ApiEnv } from "@/lib/env";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type Beds24ConnectActionResult =
  | Exclude<Beds24ConnectResult, { ok: true }>
  | Omit<Extract<Beds24ConnectResult, { ok: true }>, "integrationId">
  | { ok: false; error: "forbidden" | "disabled" | "use_env_adopt" };

export type Beds24ReconnectActionResult =
  | Exclude<Beds24ReconnectResult, { ok: true }>
  | Omit<Extract<Beds24ReconnectResult, { ok: true }>, "integrationId">
  | { ok: false; error: "forbidden" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const adapterDeps = beds24IntegrationAdapterDeps;

/**
 * 활동 로그(docs/product/57) — 연결 코드 · 토큰 · 비밀은 절대 넣지 않는다. 용도 · 결과 코드 · 숫자만.
 * 실패도 남긴다(누가 언제 연결을 시도했는지가 감사 대상).
 */
async function logBeds24(
  session: AppSession,
  action: string,
  integrationId: string | null,
  extra: { result?: "succeeded" | "failed"; errorCode?: string | null; metadata?: Record<string, string | number | boolean | null> },
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "integrations",
    action,
    targetType: "beds24_integration",
    targetId: integrationId,
    result: extra.result,
    errorCode: extra.errorCode ?? null,
    metadata: { provider: "beds24", ...(extra.metadata ?? {}) },
  });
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
    const deps = adapterDeps();
    if (organizationId === getPlatformHomeOrganizationId() && getOptionalBeds24ApiEnv() !== null) {
      const active = await deps.store.listActive(organizationId);
      if (!active.some((r) => r.purpose === "reservations" && r.metadata?.imported_from_env === true)) {
        return { ok: false, error: "use_env_adopt" };
      }
    }
    const result = await withBeds24CreditScope(
      { actor: userCreditActor({ id: session.user.id }), organizationId },
      () =>
        connectBeds24Integration(
          { organizationId, purpose, code: input.code, actorUserId: session.user.id },
          deps,
        ),
    );
    if (!result.ok) {
      await logBeds24(session, "integration.beds24_connect", null, {
        result: "failed",
        errorCode: result.error,
        metadata: { purpose },
      });
      return result;
    }
    await logBeds24(session, "integration.beds24_connect", result.integrationId, {
      metadata: { purpose, outcome: result.result, properties: result.visiblePropertyCount, rooms: result.roomCount },
    });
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
    await logBeds24(session, "integration.beds24_connect", null, {
      result: "failed",
      errorCode: "unavailable",
      metadata: { purpose },
    });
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
    const integrationId = input.integrationId.toLowerCase();
    if (!result.ok) {
      await logBeds24(session, "integration.beds24_reconnect", integrationId, { result: "failed", errorCode: result.error });
      return result;
    }
    await logBeds24(session, "integration.beds24_reconnect", integrationId, {
      metadata: { outcome: result.result, properties: result.visiblePropertyCount, rooms: result.roomCount },
    });
    return {
      ok: true,
      result: result.result,
      visiblePropertyCount: result.visiblePropertyCount,
      totalPropertyCount: result.totalPropertyCount,
      roomCount: result.roomCount,
    };
  } catch {
    console.error("[beds24-connection] reconnect failed");
    await logBeds24(session, "integration.beds24_reconnect", input.integrationId.toLowerCase(), {
      result: "failed",
      errorCode: "unavailable",
    });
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
    await logActivityAfterResponse({
      organizationId: session.organization.id,
      actorUserId: session.user.id,
      actorName: session.user.name,
      feature: "integrations",
      action: "integration.beds24_fallback",
      targetType: "beds24_integration",
      changes: [{ field: "guest_messages_fallback", before: !input.enabled, after: input.enabled }],
      metadata: { provider: "beds24" },
    });
    return { ok: true, enabled: input.enabled };
  } catch {
    console.error("[beds24-connection] fallback write failed");
    return { ok: false, error: "failed" };
  }
}
