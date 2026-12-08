"use server";

/**
 * Beds24 연결 화면 액션(PMS 0-C-3) — 설정 「연결」 화면(/admin/settings/integrations · /mobile/settings/integrations)이 부르는 한 곳.
 * 설계: docs/product/56-integrations-settings.md · docs/engineering/17-appendix/17b-0C.md 「0-C-3」.
 *
 * - 연결 · 다시 연결 · 손님 메시지 대체 스위치는 0-C-1 의 `beds24-connection.ts` 를 **그대로 부른다**(얇은 감싸기) —
 *   권한 · 막음 스위치 · 크레딧 범위 · 응답 모양이 한 곳에만 있게. 이 파일은 화면에 필요한 **상태 읽기 · 끊기 · 웹훅 비밀 만들기(0-C-2a)**를 더한다.
 * - 공용 액션 규칙: redirect 없이 `forbidden`(getAdminSessionForApi). 회사는 세션에서만.
 * - 보기 = integrations.read, 바꾸기(연결 · 다시 연결 · 끊기 · 대체 스위치) = integrations.manage.
 * - 응답 · 로그에 초대 코드 · 토큰 · 계정 번호 없음 — 숙소 번호 · 숫자 · 상태 · 오류 코드만.
 */

import {
  connectBeds24WithInviteCode,
  reconnectBeds24WithInviteCode,
  setGuestMessagesFallbackToPrimary,
  type Beds24ConnectActionResult,
  type Beds24ReconnectActionResult,
} from "@/actions/beds24-connection";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { userCreditActor, withBeds24CreditScope } from "@/lib/beds24/credit-ledger";
import { disconnectBeds24Integration, issueBeds24WebhookSecret } from "@/lib/beds24/integration-adapter";
import { beds24IntegrationAdapterDeps } from "@/lib/beds24/integration-deps";
import { isBeds24GuestMessagesConnectEnabled } from "@/lib/beds24/integration-rules";
import {
  readBeds24Connections,
  readBeds24WebhookSetup,
  type Beds24ConnectionView,
  type Beds24WebhookSetupView,
} from "@/lib/beds24/integration-status";
import { BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER } from "@/lib/beds24/webhook-integration-auth";
import { beds24IntegrationWebhookPath, beds24IntegrationWebhookUrl } from "@/lib/beds24/webhook-url";
import { hasOrganizationContext, type AppSession } from "@/lib/session";

export type Beds24IntegrationStatusView = {
  connections: Beds24ConnectionView[];
  /** 손님 메시지 연결 더하기가 열려 있나 — 서버 막음 스위치(BEDS24_GUEST_MESSAGES_CONNECT_ENABLED)를 서버에서 계산한 값. */
  guestMessagesConnectEnabled: boolean;
  /** 손님 메시지 연결이 없을 때 기본 연결로 받기(organization_settings.guest_messages_fallback_to_primary). */
  guestMessagesFallback: boolean;
  /** 이 사람이 바꿀 수 있나(integrations.manage) — 화면은 버튼만 숨기고, 서버 액션이 다시 확인한다. */
  canManage: boolean;
  /**
   * 실시간 받기(웹훅) — 산 예약용 연결이 있을 때만(없으면 null). 비밀값은 없다: 끝 4자리 · 만든 때 · 만든 사람 · 마지막 신호 · 주소만.
   * 웹훅 비밀은 회사당 하나(`beds24.webhook_secret`), 주소는 예약용 연결 줄의 연결 주소.
   */
  webhook: Beds24WebhookSetupView | null;
};

type Forbidden = { ok: false; error: "forbidden" };
const FORBIDDEN: Forbidden = { ok: false, error: "forbidden" };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 활동 로그(docs/product/57) — 비밀 값 · 끝 4자리 · 토큰은 넣지 않는다. 연결 id · 결과 코드만. */
async function logBeds24Integration(
  session: AppSession,
  action: string,
  integrationId: string,
  result: "succeeded" | "failed" = "succeeded",
  errorCode: string | null = null,
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "integrations",
    action,
    targetType: "beds24_integration",
    targetId: integrationId,
    result,
    errorCode,
    metadata: { provider: "beds24" },
  });
}

async function sessionWith(capability: "integrations.read" | "integrations.manage"): Promise<AppSession | null> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  if (!hasOrganizationContext(auth.session)) return null;
  if (!auth.session.capabilities.includes(capability)) return null;
  return auth.session;
}

export async function getBeds24IntegrationStatus(): Promise<
  { ok: true; status: Beds24IntegrationStatusView } | Forbidden | { ok: false; error: "load_failed" }
> {
  const session = await sessionWith("integrations.read");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const deps = beds24IntegrationAdapterDeps();
    const [connections, guestMessagesFallback] = await Promise.all([
      readBeds24Connections(organizationId),
      deps.store.readGuestMessagesFallback(organizationId),
    ]);
    const reservations = connections.find((c) => c.purpose === "reservations") ?? null;
    const webhook = reservations
      ? await readBeds24WebhookSetup(organizationId, reservations, beds24IntegrationWebhookUrl(reservations.id))
      : null;
    return {
      ok: true,
      status: {
        connections,
        guestMessagesConnectEnabled: isBeds24GuestMessagesConnectEnabled(process.env.BEDS24_GUEST_MESSAGES_CONNECT_ENABLED),
        guestMessagesFallback,
        canManage: session.capabilities.includes("integrations.manage"),
        webhook,
      },
    };
  } catch {
    console.error("[beds24-integration] status read failed");
    return { ok: false, error: "load_failed" };
  }
}

/** 첫 연결 · 연결 더하기 — 0-C-1 액션 그대로. */
export async function connectBeds24(input: { code: string; purpose: string }): Promise<Beds24ConnectActionResult> {
  return connectBeds24WithInviteCode(input);
}

/** 다시 연결 — 「코드만 다시 넣어 이어 붙임」(같은 줄 · 같은 계정). 0-C-1 액션 그대로. */
export async function reconnectBeds24(input: { integrationId: string; code: string }): Promise<Beds24ReconnectActionResult> {
  return reconnectBeds24WithInviteCode(input);
}

/** 「잠깐 기본 연결로 받기」 스위치 — 0-C-1 액션 그대로. */
export async function setBeds24GuestMessagesFallback(enabled: boolean) {
  return setGuestMessagesFallbackToPrimary({ enabled });
}

export type Beds24DisconnectActionResult =
  | { ok: true }
  | Forbidden
  | { ok: false; error: "invalid" | "not_found" | "guest_messages_first" | "unavailable" };

/** 연결 끊기 — 줄은 남기고(disconnected) 비밀은 지운다. 손님 메시지 연결이 있으면 예약용은 먼저 끊지 못한다. */
export async function disconnectBeds24Connection(input: { integrationId: string }): Promise<Beds24DisconnectActionResult> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (!input || typeof input !== "object" || typeof input.integrationId !== "string" || !UUID_PATTERN.test(input.integrationId)) {
    return { ok: false, error: "invalid" };
  }
  const organizationId = session.organization.id;
  try {
    const result = await withBeds24CreditScope({ actor: userCreditActor({ id: session.user.id }), organizationId }, () =>
      disconnectBeds24Integration({ organizationId, integrationId: input.integrationId.toLowerCase() }, beds24IntegrationAdapterDeps()),
    );
    const integrationId = input.integrationId.toLowerCase();
    await logBeds24Integration(
      session,
      "integration.beds24_disconnect",
      integrationId,
      result.ok ? "succeeded" : "failed",
      result.ok ? null : result.error,
    );
    // 폐기 시도 여부(revoked)는 화면에 필요 없다.
    return result.ok ? { ok: true } : result;
  } catch {
    console.error("[beds24-integration] disconnect failed");
    await logBeds24Integration(session, "integration.beds24_disconnect", input.integrationId.toLowerCase(), "failed", "unavailable");
    return { ok: false, error: "unavailable" };
  }
}

export type Beds24IssueWebhookSecretActionResult =
  | { ok: true; last4: string; webhookPath: string; webhookUrl: string; headerLine: string }
  | Forbidden
  | { ok: false; error: "invalid" | "not_found" | "unavailable" };

/**
 * 연결 주소 웹훅 비밀 만들기 · 바꾸기(PMS 0-C-2a) — 값은 이번 응답에서 한 번만 보여 준다(Beds24 웹훅 설정에 넣을 것).
 * 회사당 하나라 다시 만들면 예전 값은 바로 안 맞는다. 화면: 설정 「연결」 Beds24 상세 「실시간 받기」(webhookUrl = 절대 주소,
 * 기준 주소가 설정에 없으면 경로만). Beds24 에는 URL 칸에 `webhookUrl`, カスタムヘッダー 칸에 `headerLine`
 * (`x-beds24-webhook-secret: <비밀값>` 한 줄 — 콜론이 빠지면 Beds24 가 보내지 않음, 2026-12-08)을 넣는다. 날것 `secret` 필드는 없다.
 * 상태 보기(`webhook`)에는 비밀을 넣지 않는다.
 */
export async function issueBeds24WebhookSecretAction(input: { integrationId: string }): Promise<Beds24IssueWebhookSecretActionResult> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (!input || typeof input !== "object" || typeof input.integrationId !== "string" || !UUID_PATTERN.test(input.integrationId)) {
    return { ok: false, error: "invalid" };
  }
  const organizationId = session.organization.id;
  const integrationId = input.integrationId.toLowerCase();
  try {
    const result = await issueBeds24WebhookSecret(
      { organizationId, integrationId, actorUserId: session.user.id },
      beds24IntegrationAdapterDeps(),
    );
    if (!result.ok) {
      await logBeds24Integration(session, "integration.beds24_webhook_secret", integrationId, "failed", result.error);
      return result;
    }
    await logBeds24Integration(session, "integration.beds24_webhook_secret", integrationId);
    return {
      ok: true,
      last4: result.last4,
      webhookPath: beds24IntegrationWebhookPath(integrationId),
      webhookUrl: beds24IntegrationWebhookUrl(integrationId),
      headerLine: `${BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER}: ${result.secret}`,
    };
  } catch {
    console.error("[beds24-integration] webhook secret issue failed");
    await logBeds24Integration(session, "integration.beds24_webhook_secret", integrationId, "failed", "unavailable");
    return { ok: false, error: "unavailable" };
  }
}
