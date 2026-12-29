import "server-only";

import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 「아직 근무 중인가요」 안내 답의 본체 — 웹 액션(`respondOpenSessionReminder`)과 앱 API(`PUT /api/app/v1/attendance/reminder`)가
 * 같이 부른다. 회사 · 사람은 부르는 쪽이 서버 세션에서만 넘긴다.
 */

export type ReminderResponse = "still_working" | "left_work";
export type ReminderResult =
  | { ok: true; sessionId: string }
  | { ok: false; reason: "no_session" | "error" };

export async function answerOpenSessionReminder(
  { organizationId, userId }: { organizationId: string; userId: string },
  response: ReminderResponse,
): Promise<ReminderResult> {
  if (response !== "still_working" && response !== "left_work") return { ok: false, reason: "error" };
  const service = getSupabaseServiceClient();

  // 근태 운영일(출근 기록이 operating_date 를 쓸 때와 같은 함수) — 안내 화면 · 크론과 같은 날짜.
  const today = await attendanceOperatingDate(organizationId);
  // 오늘 운영일의 열린 근무에만 답한다 — 지난 날 퇴근 미기록은 정정 요청 대상이다.
  const openRes = await service
    .from("attendance_sessions")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "open")
    .eq("operating_date", today)
    .maybeSingle();
  if (openRes.error) {
    console.error("[attendance] reminder session read failed:", openRes.error.message);
    return { ok: false, reason: "error" };
  }
  const open = openRes.data as { id: string } | null;
  if (!open) return { ok: false, reason: "no_session" };

  const up = await service
    .from("attendance_open_session_reminders")
    .upsert(
      {
        organization_id: organizationId,
        user_id: userId,
        operating_date: today,
        response,
        responded_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,user_id,operating_date" },
    );
  if (up.error) return { ok: false, reason: "error" };

  return { ok: true, sessionId: open.id };
}
