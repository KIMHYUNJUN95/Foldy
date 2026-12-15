import { NextResponse, type NextRequest } from "next/server";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";
import { DISPATCH_BUDGET_MS, runNotificationDispatch } from "@/lib/notifications/dispatch";
import { runSlackQueue } from "@/lib/notifications/slack-sender";
import { runDeviceOfflineCheck } from "@/lib/notifications/sources/checkin-devices";
import { runCheckinPushNowRetry } from "@/lib/notifications/sources/checkin-push-now";
import { runGuestStalledCheck } from "@/lib/notifications/sources/guest-messages";
import { createWebPushSender } from "@/lib/notifications/web-push-sender";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 알림 보내기 크론(단계 N1, 문서 24 §8) — 푸시 대기열 보내기 + ★ 급한 알림 넘기기.
 *
 * pg_cron 이 매분 `notification_dispatch_tick()` 을 돌리고, **할 일이 있을 때만** pg_net 으로 여기를 부른다
 * (`supabase/migrations/202612200101_n1_notification_engine.sql`). 인증은 `Authorization: Bearer` 만 —
 * `CRON_SECRET` 또는 Vault 토큰(`notification_dispatch_cron_token_ok`). 둘 다 아니면 404/403.
 * 웹 푸시(N2)는 VAPID 값이 다 있을 때만 꽂힌다 — 없으면 push 줄은 지금처럼 not_configured 영구 실패.
 * Slack 은 따로인 회사 단위 대기열(`notification_slack_queue`) — 푸시 다음 단계로 같은 시간 예산 안에서 돈다(`runSlackQueue`).
 * 푸시가 예산을 다 써도 Slack 몫(`SLACK_RESERVE_MS`)은 남긴다. 두 단계는 따로 감싸 한쪽이 던져도 다른 쪽은 돌고, 그 틱은 500.
 * 가장 앞: 셀프 체크인 즉시 푸시 다시 집기(E7 — `/api/notifications/push-now` 가 실패해 입양 안 된 5분 안의 호출 · 확인 줄).
 * 그다음: 손님 「답 없음」(24a `guest_message.stalled`, E4) 후보를 찾아 ★ 사건을 연다 — 매분 도는 크론이 여기뿐이라서.
 * 틱 함수도 후보가 있을 때 부른다. 이 단계는 시간 몫(`STALLED_BUDGET_MS`)만 쓰고, 실패해도 보내기는 그대로 돈다.
 * 그다음: 셀프 체크인 기기 끊김(24a `checkin.device_offline`, 연결 묶음 2) — 되살아난 기기 닫기 + 새 끊김 알림. 같은 방식(시간 몫 · 실패 무시).
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SLACK_RESERVE_MS = 10_000;
const STALLED_BUDGET_MS = 10_000;
const DEVICE_BUDGET_MS = 5_000;
const PUSH_NOW_RETRY_BUDGET_MS = 5_000;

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
  const service = getSupabaseServiceClient();
  const deadline = Date.now() + DISPATCH_BUDGET_MS;
  let summary: Awaited<ReturnType<typeof runNotificationDispatch>> | null = null;
  let slack: Awaited<ReturnType<typeof runSlackQueue>> | null = null;
  let stalled: Awaited<ReturnType<typeof runGuestStalledCheck>> | null = null;
  let devices: Awaited<ReturnType<typeof runDeviceOfflineCheck>> | null = null;
  let pushNow: Awaited<ReturnType<typeof runCheckinPushNowRetry>> | null = null;
  try {
    pushNow = await runCheckinPushNowRetry(service, { deadlineMs: Date.now() + PUSH_NOW_RETRY_BUDGET_MS });
  } catch (error) {
    console.error("[notifications/dispatch] push-now retry stage failed", error instanceof Error ? error.message : "unknown");
  }
  try {
    stalled = await runGuestStalledCheck(service, { deadlineMs: Date.now() + STALLED_BUDGET_MS });
  } catch (error) {
    console.error("[notifications/dispatch] guest stalled stage failed", error instanceof Error ? error.message : "unknown");
  }
  try {
    devices = await runDeviceOfflineCheck(service, { deadlineMs: Date.now() + DEVICE_BUDGET_MS });
  } catch (error) {
    console.error("[notifications/dispatch] device offline stage failed", error instanceof Error ? error.message : "unknown");
  }
  try {
    const push = createWebPushSender();
    summary = await runNotificationDispatch(service, {
      senders: push ? { push } : undefined,
      budgetMs: Math.max(0, deadline - Date.now() - SLACK_RESERVE_MS),
    });
  } catch (error) {
    console.error("[notifications/dispatch] push stage failed", error instanceof Error ? error.message : "unknown");
  }
  try {
    slack = await runSlackQueue(service, { deadline });
  } catch (error) {
    console.error("[notifications/dispatch] slack stage failed", error instanceof Error ? error.message : "unknown");
  }
  if (!summary || !slack) {
    return NextResponse.json({ ok: false, error: "dispatch_failed", push: summary ? "ok" : "failed", slack: slack ? "ok" : "failed" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, ...summary, slack, stalled, devices, pushNow });
}
