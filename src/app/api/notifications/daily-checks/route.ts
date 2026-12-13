import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";
import { runNotificationDailyChecks } from "@/lib/notifications/daily-checks";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// 알림 매일 확인(N3) — 분실물 폐기 임박 · 자동 폐기 · 급여 결재 지연. 회사 시간대 · 회사 기준 시각(기본 09:00) 뒤, 회사 날짜당 한 번.
// pg_cron 이 Vault 토큰으로 부른다(알림 보내기와 같은 `notification_dispatch_cron_token_ok`, 매시 권장 — 회사 시간대가 달라서).
// 사람 · 외부 크론은 `CRON_SECRET`. 둘 다 `Authorization: Bearer` 헤더만.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isUuid(value: string | null) {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function handle(request: NextRequest) {
  const auth = await authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "notification_dispatch_cron_token_ok",
    "notifications/daily-checks",
  );
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.status === 404 ? "not_found" : "forbidden" },
      { status: auth.status },
    );
  }

  const organizationIdParam = request.nextUrl.searchParams.get("organizationId");
  if (organizationIdParam && !isUuid(organizationIdParam)) {
    return NextResponse.json({ ok: false, error: "invalid_organization_id" }, { status: 400 });
  }

  try {
    const result = await runNotificationDailyChecks(getSupabaseServiceClient(), {
      organizationId: organizationIdParam ?? undefined,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("[notifications/daily-checks] failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "daily_checks_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
