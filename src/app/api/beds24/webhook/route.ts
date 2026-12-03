import { NextResponse, type NextRequest } from "next/server";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { handleBeds24WebhookGet, handleBeds24WebhookPost, type Beds24WebhookScope } from "@/lib/beds24/webhook-handler";
import { requestMatchesSecret } from "@/lib/api-secret";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";

export { BEDS24_WEBHOOK_MAX_BOOKINGS, BOOKING_LOOP_BUDGET_MS } from "@/lib/beds24/webhook-handler";

/**
 * 가격 웹훅이 건물 다시 읽기(「창이 끝나면 한 번 더」면 최대 20초 대기 + 건물 하나 동기화)를 응답
 * 뒤에 돌린다. 그 시간이 이 안에 들어와야 한다.
 */
export const maxDuration = 60;

// 옛 주소 = 기본 회사(Haru) 전용(PMS 0-C-2a). 처리는 공용 처리기(`webhook-handler.ts`)가 예전 그대로 한다 — 회사 기본값만
// `BEDS24_DEFAULT_ORGANIZATION_ID` 대신 `PLATFORM_HOME_ORGANIZATION_ID`. 다른 회사는 연결 주소 `/api/beds24/webhook/[integrationId]`.

/**
 * 비밀값이 서버에 없으면 닫는다(503, 2026-11-13) — 예전엔 열린 채 통과해 누구나 가짜 예약을 upsert 할 수 있었다.
 * 상수 시간 비교 · 헤더 / Bearer / `?secret=` 중 하나라도 맞으면 통과(api-secret). 쿼리는 Beds24 배달 호환으로 유지.
 */
function authorize(request: NextRequest): NextResponse | null {
  const requiredSecret = process.env.BEDS24_WEBHOOK_SECRET?.trim();
  if (!requiredSecret) {
    console.error("[beds24/webhook] BEDS24_WEBHOOK_SECRET is not configured — rejecting delivery");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  const ok = requestMatchesSecret(request, [requiredSecret], {
    headers: ["x-beds24-webhook-secret"],
    query: true,
  });
  return ok ? null : NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
}

/** 비밀 확인 뒤 기본 회사 — 없으면 닫는다(503). 비밀이 틀린 배달에는 설정 상태를 알리지 않으려고 비밀 확인 뒤에 본다. */
function homeScope(): Beds24WebhookScope | NextResponse {
  const organizationId = getPlatformHomeOrganizationId();
  if (!organizationId) {
    console.error("[beds24/webhook] home_org_not_configured — PLATFORM_HOME_ORGANIZATION_ID is empty, rejecting delivery");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  return { kind: "home", organizationId };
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
export async function GET(request: NextRequest) {
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }
  const denied = authorize(request);
  if (denied) return denied;
  const scope = homeScope();
  if (scope instanceof NextResponse) return scope;
  return handleBeds24WebhookGet(request, scope);
}

export async function POST(request: NextRequest) {
  const startedAt = performance.now();
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }
  const denied = authorize(request);
  if (denied) return denied;
  const scope = homeScope();
  if (scope instanceof NextResponse) return scope;
  return handleBeds24WebhookPost(request, scope, startedAt);
}
