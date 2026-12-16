import "server-only";

/**
 * 3순위 「업무일지 Slack 실패」 알림 원본(연결 묶음 3-b, 24a §3-3 `daily_report.slack_result`) — 실패일 때만(성공은 알리지 않음).
 *
 * - 부르는 곳: 직접 보내기(`sendDailyReportToSlack`) · 예약 보내기(`/api/tasks/report-tick`)의 Slack 올리기 실패 분기. 둘 다 회사의
 *   업무일지 기능(`work_report`, D11)이 켜진 경우에만 그 분기에 닿는다.
 * - 받는 사람은 엔진: 보낸 사람을 따라가기한 사람(`automation.manage` 다시 판정) · 개인 설정에서 켠 사람. 직접 보낸 사람 본인은 화면에서
 *   실패를 이미 봐서 빠진다(예약 보내기는 보낸 사람이 없다).
 * - 일지 본문은 싣지 않는다 — 날짜와 실패 까닭(받는 곳 없음 · Slack 거절)만. 사람 · 날짜마다 키 하나.
 * - 응답 다음에(`after`) 넣는다 — 실패해도 보내기 결과는 그대로(로그만).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { loadTargetFollowers } from "@/lib/notifications/sources/activity-feed";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

const EVENT = "daily_report.slack_result";

export type DailyReportSlackFailedNotice = {
  organizationId: string;
  /** 일지를 쓴(보내려던) 사람. */
  userId: string;
  reportDate: string;
  reason: "not_configured" | "error";
  /** 직접 보내기 = 보낸 사람, 예약 보내기 = null. */
  actorUserId: string | null;
};

export async function notifyDailyReportSlackFailed(service: Service, notice: DailyReportSlackFailedNotice): Promise<EnqueueResult> {
  const followerUserIds = await loadTargetFollowers(service, notice.organizationId, "person", [notice.userId], EVENT);
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: EVENT,
    actorUserId: notice.actorUserId,
    followerUserIds,
    href: "/mobile/settings/integrations",
    sourceType: "daily_report",
    sourceId: notice.userId,
    dedupeKey: `daily_report_slack_failed:${notice.userId}:${notice.reportDate}`,
    payload: { reportDate: notice.reportDate, reason: notice.reason },
  });
}

export function scheduleDailyReportSlackFailed(notice: DailyReportSlackFailedNotice): void {
  scheduleNotificationSource(EVENT, () => notifyDailyReportSlackFailed(getSupabaseServiceClient(), notice));
}
