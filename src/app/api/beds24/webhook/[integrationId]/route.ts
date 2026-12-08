import { after, NextResponse, type NextRequest } from "next/server";
import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { beds24IntegrationCredential } from "@/lib/beds24/sync-targets-server";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { handleBeds24WebhookGet, handleBeds24WebhookPost, type Beds24WebhookScope } from "@/lib/beds24/webhook-handler";
import {
  authorizeBeds24IntegrationWebhook,
  beds24IntegrationWebhookProvidedSecret,
} from "@/lib/beds24/webhook-integration-auth";
import { touchBeds24WebhookReceived } from "@/lib/beds24/webhook-last-received";
import { isPlatformHomeOrganization } from "@/lib/platform-home";

// 연결 주소 웹훅(PMS 0-C-2a, K2) — 회사마다 Beds24 에 넣는 주소. 회사는 주소의 연결 줄에서만 정한다.
// 비밀은 헤더 `x-beds24-webhook-secret`(있으면 이것) 또는 `?secret=`(헤더를 못 넣는 다른 PMS 용). Beds24 는 カスタムヘッダー 칸의
// `x-beds24-webhook-secret: <값>` 한 줄로 보낸다(2026-12-08). Bearer 는 받지 않는다.
// 주소 · 쿼리 · 비밀은 앱 로그에는 남기지 않는다(Vercel 같은 플랫폼 요청 기록에는 `?secret=` 가 남음 — 새었다고 보이면 「비밀값 다시 만들기」).
// 실패는 모두 같은 401 — 없는 id · 끊긴 연결 · 비밀 없음 · 틀림을 밖에서 가려낼 수 없게.
// 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-2a」.

export const maxDuration = 60;

/** 연결 토큰 refresh 의 마감(받은 때부터) — 잠금 대기 · 토큰 요청이 함수 시간(60초)을 넘지 않게 처리 몫을 남긴다(세 번째 수정). */
const WEBHOOK_TOKEN_DEADLINE_MS = 40_000;

type RouteContext = { params: Promise<{ integrationId: string }> };

const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;

async function integrationScope(request: NextRequest, context: RouteContext): Promise<Beds24WebhookScope | null> {
  const { integrationId } = await context.params;
  const auth = await authorizeBeds24IntegrationWebhook({
    integrationId,
    providedSecret: beds24IntegrationWebhookProvidedSecret(request),
  });
  if (!auth.ok) return null;
  markSignal(auth.organizationId, auth.integrationId);
  return {
    kind: "integration",
    organizationId: auth.organizationId,
    integrationId: auth.integrationId,
    propertyIds: auth.propertyIds,
    envTokenAllowed: isPlatformHomeOrganization(auth.organizationId),
  };
}

/**
 * 설정 「연결」 「마지막 신호」(마이그레이션 202612070401) — 인증을 통과한 배달만, 응답 뒤에(after) · 1분에 한 번까지(SQL WHERE).
 * after 를 못 쓰는 곳(요청 밖)이거나 적기가 실패해도 웹훅은 그대로 — 어떤 경우에도 던지지 않는다.
 */
function markSignal(organizationId: string, integrationId: string) {
  try {
    after(() => touchBeds24WebhookReceived({ organizationId, integrationId }));
  } catch {
    console.error("[beds24/webhook] last signal schedule failed");
  }
}

/** 그 연결 자격 범위 안에서 처리한다(PMS 0-C-2b-2 ⑨) — 잠금 · 쿨다운 · 토큰이 그 연결 것(크론과 같은 이름). */
function inIntegrationScope<T>(scope: Beds24WebhookScope, startedAt: number, fn: () => Promise<T>): Promise<T> {
  if (scope.kind !== "integration") return fn();
  const credential = beds24IntegrationCredential(scope.organizationId, scope.integrationId, {
    deadlineMs: startedAt + WEBHOOK_TOKEN_DEADLINE_MS,
  });
  return withBeds24Credential(credential, fn);
}

export async function GET(request: NextRequest, context: RouteContext) {
  const startedAt = performance.now();
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }
  const scope = await integrationScope(request, context);
  if (!scope) return NextResponse.json(UNAUTHORIZED, { status: 401 });
  return inIntegrationScope(scope, startedAt, () => handleBeds24WebhookGet(request, scope));
}

export async function POST(request: NextRequest, context: RouteContext) {
  const startedAt = performance.now();
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }
  const scope = await integrationScope(request, context);
  if (!scope) return NextResponse.json(UNAUTHORIZED, { status: 401 });
  return inIntegrationScope(scope, startedAt, () => handleBeds24WebhookPost(request, scope, startedAt));
}
