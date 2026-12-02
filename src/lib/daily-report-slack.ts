import "server-only";

import { memberCapabilities } from "@/lib/capabilities-server";
import { sendSlackMessage } from "@/lib/slack/destination";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Json } from "@/types/database";

/**
 * 업무일지 → Slack 보내기의 서버 공용 본체(2026-10-20 — 예약 보내기를 더하며 액션에서 뺐다).
 *
 * - `postDailyReportToSlack` — 회사별 받는 곳 고르기 + 보내기. 지금 보내기(`sendDailyReportToSlack`)와 예약 틱(`/api/tasks/report-tick`)이
 *   같은 것을 쓴다. 주소 · 토큰은 서버에만 있고 로그에 절대 남기지 않는다.
 * - `canSendDailyReport` — 그 사람이 **지금도** 업무일지를 만들 수 있나(세션 없이, 예약 틱이 보낼 때 다시 본다).
 * - `logDailyReportSent` — 감사 기록(본문 · 주소는 남기지 않는다).
 * docs/product/18-todo-task-workflow.md 「Daily Report」 · 「업무일지 예약 보내기」
 */

export type SlackPostFailure = "not_configured" | "error";

/**
 * 회사별 받는 곳(자리 `daily_report`)으로 보낸다(0-A-2, 2026-12-02): 봇 채널 → 회사 웹훅 비밀 →
 * **기본 회사(Haru)만** env `SLACK_DAILY_REPORT_WEBHOOK_URL`. Haru 는 지금과 같은 주소 · 같은 본문(글만).
 * 받는 곳이 없거나 주소 모양이 틀리면 `not_configured`(화면 문구 그대로), 보내기 실패는 `error` + `code`(예: timeout). 주소 · 토큰은 로그에 남기지 않는다.
 */
export async function postDailyReportToSlack(
  organizationId: string,
  text: string,
): Promise<{ ok: true } | { ok: false; reason: SlackPostFailure; code?: string }> {
  const sent = await sendSlackMessage(organizationId, "daily_report", { text });
  if (sent.ok) return { ok: true };
  // 주소 모양이 틀린 것(bad_host · invalid_url)은 「설정 안 됨」— 0-A-2 전 env 주소 동작 그대로.
  if (NOT_CONFIGURED_REASONS.has(sent.reason)) {
    console.warn(`[report] slack destination not configured: ${sent.reason}`);
    return { ok: false, reason: "not_configured" };
  }
  // 그 밖(timeout · http_N · Slack 오류)은 던지지 않고 error + 짧은 코드로 돌려준다. 다시 시도하지 않는다.
  console.warn(`[report] slack send failed: ${sent.reason}`);
  return { ok: false, reason: "error", code: sent.reason };
}

const NOT_CONFIGURED_REASONS = new Set(["not_configured", "bad_host", "invalid_url"]);

/** 세션 없이 — 그 조직에서 활성 멤버이고, 역할이나 개인 지정으로 업무일지를 만들 수 있나. */
export async function canSendDailyReport(organizationId: string, userId: string): Promise<boolean> {
  // 권한 키 하나로(역할 기본 + 개인 부여 · 차단, 2026-10-21). 비활성 · 멤버 아님이면 빈 목록이라 false.
  return (await memberCapabilities(organizationId, userId)).includes("can_generate_report");
}

/**
 * 감사 기록 — 본문은 넣지 않는다(운영 정보가 섞일 수 있다). 실패가 이미 전달된 Slack 메시지를 실패로 보이게 해서는 안 되므로 삼키지 않고 로그만.
 * `target_id` 는 uuid 칼럼 — 일지는 표 행이 아니라 비운다(2026-08-05 사고). 예약으로 보냈으면 `scheduled: true`.
 */
export async function logDailyReportSent(input: {
  organizationId: string;
  userId: string;
  date: string;
  characterCount: number;
  scheduled?: boolean;
}): Promise<void> {
  try {
    const audit = await getSupabaseServiceClient()
      .from("audit_logs")
      .insert({
        organization_id: input.organizationId,
        actor_user_id: input.userId,
        action: "task_daily_report_slack_sent",
        target_type: "daily_report",
        target_id: null,
        metadata: { date: input.date, character_count: input.characterCount, scheduled: Boolean(input.scheduled) } as Json,
      });
    if (audit.error) console.warn("[report] audit write failed:", audit.error.message);
  } catch (error) {
    console.warn("[report] audit write threw:", error instanceof Error ? error.message : error);
  }
}
