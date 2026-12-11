import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";
import { runNotificationDispatch } from "@/lib/notifications/dispatch";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 알림 보내기 크론(단계 N1, 문서 24 §8) — 푸시 대기열 보내기 + ★ 급한 알림 넘기기.
 *
 * pg_cron 이 매분 `notification_dispatch_tick()` 을 돌리고, **할 일이 있을 때만** pg_net 으로 여기를 부른다
 * (`supabase/migrations/202612200101_n1_notification_engine.sql`). 인증은 `Authorization: Bearer` 만 —
 * `CRON_SECRET` 또는 Vault 토큰(`notification_dispatch_cron_token_ok`). 둘 다 아니면 404/403.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const auth = await authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "notification_dispatch_cron_token_ok",
    "notifications/dispatch",
  );
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });
  }
  try {
    const summary = await runNotificationDispatch(getSupabaseServiceClient());
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    console.error("[notifications/dispatch] failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "dispatch_failed" }, { status: 500 });
  }
}
