import { NextResponse, type NextRequest } from "next/server";
import { runMorningSummary } from "@/lib/notifications/morning-summary";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";

// 아침 요약(N3, 2026-12-13) — pg_cron `morning-summary`(15분마다, `202612230101_n3_…`)가 Vault 토큰으로 부른다(알림 보내기와 같은
// `notification_dispatch_cron_token_ok`). 사람 · 외부 크론은 `CRON_SECRET`. 둘 다 `Authorization: Bearer` 헤더만.
// 회사마다 그 회사 시간대의 기준 시각(없으면 08:00)부터 1시간 안일 때만 보낸다. 규칙은 `src/lib/notifications/morning-summary.ts`.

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
    "notifications/morning-summary",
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
    const result = await runMorningSummary(getSupabaseServiceClient(), {
      organizationId: organizationIdParam ?? undefined,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("[notifications/morning-summary] failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    return NextResponse.json({ ok: false, error: "morning_summary_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
