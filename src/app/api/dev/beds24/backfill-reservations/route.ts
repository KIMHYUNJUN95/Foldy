import { NextResponse, type NextRequest } from "next/server";
import { requestMatchesSecret } from "@/lib/api-secret";
import { backfillBeds24Reservations } from "@/lib/beds24/reservations-backfill";
import { withBeds24OrganizationCredential } from "@/lib/beds24/sync-targets-server";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

function ensureDevOnly(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (process.env.ENABLE_LOCAL_DEV_TOOLS !== "true") {
    console.warn("[dev/beds24-reservations] gate not enabled");
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const host = request.nextUrl.hostname;
  if (host !== "localhost" && host !== "127.0.0.1") {
    console.warn(`[dev/beds24-reservations] blocked non-local host: ${host}`);
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return null;
}

function isUuid(value: string | null) {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function handle(request: NextRequest) {
  const blocked = ensureDevOnly(request);
  if (blocked) return blocked;

  const requiredSecret = process.env.BEDS24_WEBHOOK_SECRET?.trim();
  if (!requiredSecret) {
    console.warn("[dev/beds24-reservations] webhook secret not configured");
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // 상수 시간 비교 · 헤더 / Bearer / `?secret=` 중 하나라도 맞으면 통과(api-secret).
  if (!requestMatchesSecret(request, [requiredSecret], { headers: ["x-beds24-webhook-secret"], query: true })) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const organizationIdParam = request.nextUrl.searchParams.get("organizationId");
  if (organizationIdParam && !isUuid(organizationIdParam)) {
    return NextResponse.json({ error: "invalid_organization_id" }, { status: 400 });
  }

  const dryRun = request.nextUrl.searchParams.get("dryRun") === "true";

  // 선택적 일회성 넓은 구간 (기본 이번 달+다음 달 구간이 닿지 않는 먼 미래 예약을 따라잡는 개발 전용 기능).
  // 두 경계 모두 올바른 YYYY-MM-DD 여야 하고 from < to 여야 한다.
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;
  const fromParam = request.nextUrl.searchParams.get("from");
  const toParam = request.nextUrl.searchParams.get("to");
  if ((fromParam && !isoDate.test(fromParam)) || (toParam && !isoDate.test(toParam))) {
    return NextResponse.json({ error: "invalid_date" }, { status: 400 });
  }
  if (fromParam && toParam && fromParam >= toParam) {
    return NextResponse.json({ error: "invalid_window" }, { status: 400 });
  }
  const windowOverride =
    fromParam && toParam ? { from: fromParam, toExclusive: toParam } : {};

  try {
    const supabase = getSupabaseServiceClient();
    // 회사 하나씩, 그 회사 연결(또는 기본 회사 env) 범위로만 — 지정이 없으면 기본 회사(마지막 수정 1a).
    const organizationId = organizationIdParam ?? getPlatformHomeOrganizationId();
    if (!organizationId) return NextResponse.json({ error: "organization_required" }, { status: 400 });
    const scoped = await withBeds24OrganizationCredential(supabase, organizationId, () =>
      backfillBeds24Reservations(supabase, { organizationId, dryRun, ...windowOverride }),
    );
    if (!scoped.ok) return NextResponse.json({ ok: false, error: "no_beds24_scope", reason: scoped.reason }, { status: 409 });
    const result = scoped.value;

    const mode = result.partial
      ? "partial_failure"
      : result.fetchedRows > 0
        ? "success"
        : "no_data";

    return NextResponse.json({
      ok: !result.partial,
      mode,
      dryRun,
      ...result,
    });
  } catch (error) {
    console.error("[dev/beds24-reservations] failed", error);
    return NextResponse.json({ ok: false, error: "backfill_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
