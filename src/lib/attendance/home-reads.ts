import "server-only";

import { readMissingClockOutClock } from "@/lib/notifications/attendance-reminders";
import { daysUntil } from "@/lib/staff-documents/fields";
import { isWeeklyLimitCard, loadWeeklyLimitResults } from "@/lib/staff-documents/weekly-limit-server";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { tokyoDateOf } from "@/lib/tokyo-date";

/**
 * 근태 홈의 작은 안내를 **실패를 가려** 읽는다 — 앱 API 용. 웹 화면이 쓰는 함수(`shouldShowOpenSessionReminder` · `getAbandonedSessions` ·
 * `loadOwnResidenceCardDaysLeft` · `loadOwnWeeklyLimit`)는 실패도 「없음」으로 돌려줘 앱의 `error` 구역을 만들 수 없다.
 * 여기는 못 읽으면 던진다. 값이 같은지는 `app-api-attendance.test.ts` 가 웹 함수와 나란히 불러 본다 — 한쪽 규칙을 바꾸면 같이 바꾼다.
 */

type Service = ReturnType<typeof getSupabaseServiceClient>;

function must<T>(what: string, result: { data: T; error: unknown }): T {
  if (result.error) throw new Error(`${what}_read_failed`);
  return result.data;
}

/** 「퇴근 찍으세요」 안내의 시각 글자, 띄우지 않으면 null. */
export async function readOpenSessionReminder(service: Service, organizationId: string, userId: string, operatingDate: string, now: Date): Promise<string | null> {
  const { pastReference, referenceTime } = await readMissingClockOutClock(service, organizationId, now);
  if (!pastReference) return null;
  const answered = must(
    "reminder",
    await service
      .from("attendance_open_session_reminders")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("operating_date", operatingDate)
      .maybeSingle(),
  );
  return answered ? null : referenceTime;
}

/** 퇴근을 안 찍고 넘어간 근무 — 최신이 먼저, 많아야 10개. */
export async function readAbandonedSessions(service: Service, organizationId: string, userId: string, today: string): Promise<{ sessionId: string; operatingDate: string }[]> {
  const rows = must(
    "abandoned",
    await service
      .from("attendance_sessions")
      .select("id, operating_date")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .or(`status.eq.abandoned,and(status.eq.open,operating_date.lt.${today})`)
      .order("operating_date", { ascending: false })
      .limit(10),
  );
  return (rows ?? []).map((row) => ({ sessionId: row.id, operatingDate: row.operating_date }));
}

export type OwnResidenceCard = {
  /** 만료까지 남은 날 — 안내할 카드가 없으면 null. */
  daysLeft: number | null;
  /** 「주 28시간」 대상인가. */
  weeklyLimited: boolean;
};

/** 내 지금 재류카드 — 만료 안내와 주 28시간 대상 판정에 필요한 것만. */
export async function readOwnResidenceCard(service: Service, organizationId: string, userId: string, now: Date): Promise<OwnResidenceCard> {
  const card = must(
    "residence_card",
    await service
      .from("staff_id_documents")
      .select("expires_on, status, extra_activity")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("is_current", true)
      .eq("kind", "residence_card")
      .maybeSingle(),
  );
  const today = tokyoDateOf(now.toISOString());
  return {
    daysLeft: card?.expires_on && card.status !== "returned" && today ? daysUntil(card.expires_on, today) : null,
    weeklyLimited: card !== null && isWeeklyLimitCard(card),
  };
}

/** 최근 7일 근무가 주 28시간에 가깝거나 넘었을 때만. */
export async function readOwnWeeklyLimit(
  organizationId: string,
  userId: string,
  card: OwnResidenceCard,
  now: Date,
): Promise<{ status: "over" | "near"; minutes: number } | null> {
  const today = tokyoDateOf(now.toISOString());
  if (!card.weeklyLimited || !today) return null;
  const result = (await loadWeeklyLimitResults(organizationId, { from: today, to: today }, [userId])).get(userId);
  // 대상자인데 결과가 없다 = 읽기 함수가 실패를 삼켰다.
  if (!result) throw new Error("weekly_limit_read_failed");
  return result.status === "ok" ? null : { status: result.status, minutes: result.current.minutes };
}
