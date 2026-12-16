// 근태 — 예약 실행되는 리마인더/이상 평가기 (14단계).
//
// 사용자 동작이 트리거하지 않는 시간 기반 알림 두 가지라서 저빈도 예약
// 스캔이 필요하다 (src/lib/notifications/task-reminders.ts 와 같은 방식):
//   1. 작업자 퇴근 미등록 리마인더 — **회사 시간대 · 회사 기준 시각**(`notification_org_settings.reference_time`,
//      없으면 제품 기본 18:30) 이후, 그 회사 날짜 기준 사용자당 하루 한 번(중복 제거). N1(2026-12-10)부터 — 예전엔 도쿄 18:30 고정.
//      "아직 근무 중 / 이미 퇴근" 선택은 홈 프롬프트에 있고, 이것은
//      알림 센터에 뜨는 푸시 채널 넛지다.
//   2. 관리자 "미완료 / 오래된" 알림 — 그 회사의 이전 날짜부터 계속 열려 있는 세션(퇴근
//      기록 없음, 자정을 넘김)에 대해. 대상은 `attendance.manage` 이며, 세션당 하루
//      한 번 중복 제거. 2026-12-16 부터 당사자 본인도 본인용 글로 받는다(카탈로그 = attendance.manage + 당사자) —
//      당사자가 관리자여도 관리자 글은 빼고 본인용 하나만.
//
// pg_cron(`attendance_reminders_tick`, 30분마다) 또는 CRON_SECRET 으로 /api/attendance/reminders 가 호출한다. 인스턴스 생성 엔진이 아니다.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  createAttendanceOpenSessionReminder,
  createAttendanceStaleSessionSelfNotice,
  notifyAttendanceAdmins,
} from "@/lib/notifications/create";
import { getMemberIdsWithCapability } from "@/lib/attendance-review";
import { loadEventReferenceMinutes } from "@/lib/notifications/engine-server";
import { minutesOfDayIn } from "@/lib/notifications/org-time";
import { readOrgLocale } from "@/lib/org-locale";
import { attendanceOperatingDate } from "@/lib/attendance-operating-date";

type Service = SupabaseClient<Database>;

/** 회사 설정이 없을 때 퇴근 미등록 알림 기준 시각(18:30) — 제품 기본값, 회사별로 `notification_org_settings` 에서 바꾼다. */
export const DEFAULT_MISSING_CLOCK_OUT_MINUTES = 18 * 60 + 30;

/**
 * 퇴근 미등록 판정 한 곳 — 크론(`runAttendanceReminders`)과 모바일 근태 화면 안내가 같이 쓴다(A1).
 * `today` = 근태 운영일(`attendanceOperatingDate` — 근태 기록과 같은 날짜, 지금 도쿄).
 * `pastReference` = 회사 시간대의 지금이 회사 기준 시각(`attendance.missing_clock_out` reference_time, 없으면 18:30)을 지났는지.
 * 시간대를 못 읽으면 던진다 — 부르는 쪽이 그 회사를 건너뛰거나 안내를 숨긴다.
 */
export async function readMissingClockOutClock(
  service: Service,
  organizationId: string,
  now: Date = new Date(),
): Promise<{ today: string; pastReference: boolean; referenceTime: string }> {
  const { timezone } = await readOrgLocale(service, organizationId);
  const reference =
    (await loadEventReferenceMinutes(service, organizationId, "attendance.missing_clock_out")) ??
    DEFAULT_MISSING_CLOCK_OUT_MINUTES;
  const today = await attendanceOperatingDate(organizationId, now);
  // 안내 문구의 시각도 판정과 같은 값(회사 설정 · 없으면 18:30) — 문구에 시각을 박지 않는다.
  const referenceTime = `${String(Math.floor(reference / 60)).padStart(2, "0")}:${String(reference % 60).padStart(2, "0")}`;
  return { today, pastReference: minutesOfDayIn(timezone, now) >= reference, referenceTime };
}

type OpenSession = { id: string; organization_id: string; user_id: string; operating_date: string };

export async function runAttendanceReminders(
  service: Service,
  options: { organizationId?: string; now?: Date } = {},
): Promise<{
  remindersCreated: number;
  /** 알림 줄 쓰기 오류(중복 아님) 수 — 「이미 보냄」과 구분해 센다(다음 30분 틱이 같은 dedupe 키로 다시 시도). */
  remindersFailed: number;
  abnormalAlerts: number;
  /** 지난 날짜 열린 근무의 당사자 본인 알림(새로 들어간 것). */
  selfAlerts: number;
  openSessions: number;
  skippedOrgs: number;
}> {
  const now = options.now ?? new Date();
  let query = service
    .from("attendance_sessions")
    .select("id, organization_id, user_id, operating_date")
    .eq("status", "open");
  if (options.organizationId) query = query.eq("organization_id", options.organizationId);

  const res = await query;
  const openSessions = (res.error ? [] : (res.data ?? [])) as OpenSession[];

  const byOrg = new Map<string, OpenSession[]>();
  for (const s of openSessions) byOrg.set(s.organization_id, [...(byOrg.get(s.organization_id) ?? []), s]);

  let remindersCreated = 0;
  let abnormalAlerts = 0;
  let selfAlerts = 0;
  let skippedOrgs = 0;
  let remindersFailed = 0;

  for (const [organizationId, sessions] of byOrg) {
    // 회사 시간대 · 기준 시각 — 못 읽으면 그 회사만 건너뛴다(엉뚱한 시각에 보내지 않는다).
    let today: string;
    let pastReference: boolean;
    try {
      ({ today, pastReference } = await readMissingClockOutClock(service, organizationId, now));
    } catch (error) {
      console.error("[attendance/reminders] org time unreadable — skipped", {
        organizationId,
        error: error instanceof Error ? error.message : "unknown",
      });
      skippedOrgs += 1;
      continue;
    }

    // 오래된 세션 관리자 알림용 이름.
    const staleUserIds = Array.from(new Set(sessions.filter((s) => s.operating_date < today).map((s) => s.user_id)));
    const names = new Map<string, string>();
    if (staleUserIds.length > 0) {
      const pr = await service.from("profiles").select("id, name").in("id", staleUserIds);
      for (const r of (pr.data ?? []) as { id: string; name: string }[]) names.set(r.id, r.name);
    }
    let admins: string[] | null = null;

    for (const s of sessions) {
      // 1) 퇴근 미등록 리마인더(하루 한 번, dedupe). 그 회사 오늘 운영일 근무에만 — 지난 날 퇴근 미기록에
      //    「아직 근무 중인가요?」를 묻지 않는다(그건 정정 요청 대상, `isStaleOpenSession`).
      if (pastReference && s.operating_date === today) {
        const { created, failed } = await createAttendanceOpenSessionReminder(service, {
          organizationId,
          userId: s.user_id,
          tokyoDate: today,
          sessionId: s.id,
        });
        if (created) remindersCreated += 1;
        else if (failed) remindersFailed += 1;
      }

      // 2) 오래된(이전 날짜) 열린 세션 → 관리자 미완료/이상 알림.
      if (s.operating_date < today) {
        admins ??= await getMemberIdsWithCapability(service, organizationId, "attendance.manage");
        await notifyAttendanceAdmins(service, {
          organizationId,
          recipientUserIds: admins.filter((id) => id !== s.user_id),
          actorUserId: null,
          dedupeBase: `attendance_stale:${s.id}:${today}`,
          href: "/mobile/attendance",
          sourceId: s.id,
          payload: {
            event: "abnormal_session",
            subjectUserId: s.user_id,
            subjectName: names.get(s.user_id) ?? null,
            sessionId: s.id,
          },
        });
        abnormalAlerts += 1;
        const self = await createAttendanceStaleSessionSelfNotice(service, {
          organizationId,
          userId: s.user_id,
          sessionId: s.id,
          dateKey: today,
        });
        if (self.created) selfAlerts += 1;
      }
    }
  }

  return { remindersCreated, remindersFailed, abnormalAlerts, selfAlerts, openSessions: openSessions.length, skippedOrgs };
}
