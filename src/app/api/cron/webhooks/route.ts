import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";
import { runWebhookPauseNotices, runWebhookQueue } from "@/lib/notification-channels/webhook-delivery";
import { saveWebhookPauseNotice } from "@/lib/notification-channels/webhook-pause-notice";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 웹훅 보내기 크론(0-I D · 56b §4).
 *
 * pg_cron 이 매분 `notification_webhook_tick()` 을 돌리고, **할 일이 있을 때만** pg_net 으로 여기를 부른다
 * (`supabase/migrations/202702060101_notification_webhooks.sql`). 인증은 알림 보내기 크론과 같다 —
 * `Authorization: Bearer` 의 `CRON_SECRET` 또는 Vault 토큰(`notification_dispatch_cron_token_ok`). 둘 다 아니면 404/403.
 * 60초 안에서 시간이 남는 동안만 집는다. 끝에 자동 중지된 웹훅을 관리자 앱 알림으로 남긴다(저장된 뒤에만 표시).
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WEBHOOK_CRON_BUDGET_MS = 50_000;

export async function POST(request: NextRequest) {
  const auth = await authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "notification_dispatch_cron_token_ok",
    "cron/webhooks",
  );
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });
  }
  const service = getSupabaseServiceClient();
  let queue: Awaited<ReturnType<typeof runWebhookQueue>> | null = null;
  let notices: Awaited<ReturnType<typeof runWebhookPauseNotices>> | null = null;
  try {
    queue = await runWebhookQueue(service, { deadline: Date.now() + WEBHOOK_CRON_BUDGET_MS });
  } catch (error) {
    console.error("[cron/webhooks] queue stage failed", error instanceof Error ? error.name : "unknown");
  }
  try {
    notices = await runWebhookPauseNotices(service, (notice) => saveWebhookPauseNotice(service, notice));
  } catch (error) {
    console.error("[cron/webhooks] pause notice stage failed", error instanceof Error ? error.name : "unknown");
  }
  if (!queue || !notices) return NextResponse.json({ ok: false, queue, notices }, { status: 500 });
  return NextResponse.json({ ok: true, queue, notices });
}
