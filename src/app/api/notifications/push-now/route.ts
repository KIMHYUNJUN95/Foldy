import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";
import { runNotificationDispatch } from "@/lib/notifications/dispatch";
import { parsePushNowRequest, runCheckinPushNow } from "@/lib/notifications/sources/checkin-push-now";
import { createWebPushSender } from "@/lib/notifications/web-push-sender";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 셀프 체크인 직원 호출 · 직원 확인 즉시 푸시(연결 묶음 2 E7). DB 의 `checkin.notify_staff` 가 앱 안 줄을 넣은 뒤
 * `public.notification_push_now` 로 pg_net 호출 — 매분 크론을 기다리지 않는다. 인증은 보내기 크론과 같은 Vault 토큰
 * (`notification_dispatch_cron_token_ok`) 또는 `CRON_SECRET`. 본문은 회사 id · 사건 키(허용 2개) · 원본 id 만.
 * 넣은 뒤 푸시 대기열을 짧게 한 번 보낸다(남은 줄 · 실패는 매분 보내기 크론이 다시).
 */

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const PUSH_BUDGET_MS = 15_000;

export async function POST(request: NextRequest) {
  const auth = await authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "notification_dispatch_cron_token_ok",
    "notifications/push-now",
  );
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });
  }
  const parsed = parsePushNowRequest(await request.json().catch(() => null));
  if (!parsed) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const service = getSupabaseServiceClient();
  let outcome: Awaited<ReturnType<typeof runCheckinPushNow>>;
  try {
    outcome = await runCheckinPushNow(service, parsed);
  } catch (error) {
    console.error("[notifications/push-now] enqueue failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "enqueue_failed" }, { status: 500 });
  }
  if (outcome.status !== "enqueued") return NextResponse.json({ ok: true, status: outcome.status });

  try {
    const push = createWebPushSender();
    const summary = await runNotificationDispatch(service, { senders: push ? { push } : undefined, budgetMs: PUSH_BUDGET_MS });
    return NextResponse.json({ ok: true, status: outcome.result.status, closedAfter: outcome.closedAfter, sent: summary.sent });
  } catch (error) {
    // 대기열에는 들어갔다 — 매분 보내기 크론이 보낸다.
    console.error("[notifications/push-now] push stage failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: true, status: outcome.result.status, closedAfter: outcome.closedAfter, sent: 0 });
  }
}
