import { NextResponse, type NextRequest } from "next/server";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { handleBeds24WebhookGet, handleBeds24WebhookPost, type Beds24WebhookScope } from "@/lib/beds24/webhook-handler";
import { requestMatchesSecret } from "@/lib/api-secret";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { runAsBeds24Env } from "@/lib/beds24/credit-ledger";
import { resolveBeds24OrganizationScope } from "@/lib/beds24/sync-targets-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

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
    console.error("[beds24/webhook] home_org_not_configured — home org unresolved (empty, mismatch with legacy name, or not a UUID), rejecting delivery");
    return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  }
  return { kind: "home", organizationId };
}

/**
 * 기본 회사가 Beds24 연결을 가지면(env 넘기기 뒤) 그 연결 자격 범위 안에서 처리한다(PMS 0-C-2b-2 ⑨) — 크론 · 연결 주소와
 * 같은 잠금 · 쿨다운 이름. 연결 줄이 없을 때만 env(바깥 범위를 비우고 기본 회사 이름으로).
 *
 * env 로 조용히 돌아가지 않는다(수정 C):
 * - 옮겨 담은 연결이 「다시 연결 필요」 등으로 쓸 수 없으면(`none`) 받기만 하고(202 `deferred`) 처리하지 않는다 — 다시 연결한 뒤
 *   정합 크론의 수정 시각 커서가 그 사이 바뀐 예약을 다시 읽는다.
 * - 연결 조회가 DB 오류면 503 — Beds24 가 다시 보낸다. 서비스 클라이언트 설정 오류는 202 `service_not_configured`.
 */
async function inHomeScope(organizationId: string, fn: () => Promise<Response>): Promise<Response> {
  // 서비스 클라이언트 설정 오류(환경값 없음)는 다시 보내도 안 낫는다 — 받기만 하고(202) 정합 크론이 따라잡는다(마지막 수정 작은 2).
  let db: ReturnType<typeof getSupabaseServiceClient>;
  try {
    db = getSupabaseServiceClient();
  } catch (error) {
    console.error("[beds24/webhook] service client not configured — delivery deferred", { message: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ ok: true, deferred: "service_not_configured" }, { status: 202 });
  }
  let picked: Awaited<ReturnType<typeof resolveBeds24OrganizationScope>>;
  try {
    picked = await resolveBeds24OrganizationScope(db, organizationId);
  } catch (error) {
    console.error("[beds24/webhook] home scope lookup failed — retry later", { message: error instanceof Error ? error.message : "unknown" });
    return NextResponse.json({ ok: false, error: "scope_lookup_failed" }, { status: 503 });
  }
  if (picked.kind === "none") {
    console.warn("[beds24/webhook] home connection not usable — delivery deferred", { reason: picked.reason });
    return NextResponse.json({ ok: true, deferred: picked.reason }, { status: 202 });
  }
  return picked.kind === "integration" ? withBeds24Credential(picked.credential, fn) : runAsBeds24Env(organizationId, fn);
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
  return inHomeScope(scope.organizationId, () => handleBeds24WebhookGet(request, scope));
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
  return inHomeScope(scope.organizationId, () => handleBeds24WebhookPost(request, scope, startedAt));
}
