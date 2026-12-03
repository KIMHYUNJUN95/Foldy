import { NextResponse, type NextRequest } from "next/server";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { handleBeds24WebhookGet, handleBeds24WebhookPost, type Beds24WebhookScope } from "@/lib/beds24/webhook-handler";
import {
  authorizeBeds24IntegrationWebhook,
  BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER,
} from "@/lib/beds24/webhook-integration-auth";
import { isPlatformHomeOrganization } from "@/lib/platform-home";

// 연결 주소 웹훅(PMS 0-C-2a, K2) — 회사마다 Beds24 에 넣는 주소. 회사는 주소의 연결 줄에서만 정한다.
// 비밀은 헤더 `x-beds24-webhook-secret` 만(주소 · 로그에 남지 않게 `?secret=` · Bearer 는 받지 않는다).
// 실패는 모두 같은 401 — 없는 id · 끊긴 연결 · 비밀 없음 · 틀림을 밖에서 가려낼 수 없게.
// 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-2a」.

export const maxDuration = 60;

type RouteContext = { params: Promise<{ integrationId: string }> };

const UNAUTHORIZED = { ok: false, error: "unauthorized" } as const;

async function integrationScope(request: NextRequest, context: RouteContext): Promise<Beds24WebhookScope | null> {
  const { integrationId } = await context.params;
  const auth = await authorizeBeds24IntegrationWebhook({
    integrationId,
    providedSecret: request.headers.get(BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER),
  });
  if (!auth.ok) return null;
  return {
    kind: "integration",
    organizationId: auth.organizationId,
    integrationId: auth.integrationId,
    propertyIds: auth.propertyIds,
    envTokenAllowed: isPlatformHomeOrganization(auth.organizationId),
  };
}

export async function GET(request: NextRequest, context: RouteContext) {
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }
  const scope = await integrationScope(request, context);
  if (!scope) return NextResponse.json(UNAUTHORIZED, { status: 401 });
  return handleBeds24WebhookGet(request, scope);
}

export async function POST(request: NextRequest, context: RouteContext) {
  const startedAt = performance.now();
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }
  const scope = await integrationScope(request, context);
  if (!scope) return NextResponse.json(UNAUTHORIZED, { status: 401 });
  return handleBeds24WebhookPost(request, scope, startedAt);
}
