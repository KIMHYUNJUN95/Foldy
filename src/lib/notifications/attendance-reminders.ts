// 근태 — 예약 실행되는 리마인더/이상 평가기 (14단계).
//
// 사용자 동작이 트리거하지 않는 시간 기반 알림 두 가지라서 저빈도 예약
// 스캔이 필요하다 (src/lib/notifications/task-reminders.ts 와 같은 방식):
//   1. 작업자 퇴근 미등록 리마인더 — **회사 시간대 · 회사 기준 시각**(`notification_org_settings.reference_time`,
//      없으면 제품 기본 18:30) 이후, 그 회사 날짜 기준 사용자당 하루 한 번(중복 제거). N1(2026-12-10)부터 — 예전엔 도쿄 18:30 고정.
//      "아직 근무 중 / 이미 퇴근" 선택은 홈 프롬프트에 있고, 이것은
//      알림 센터에 뜨는 푸시 채널 넛지다.
//   2. 관리자 "미완료 / 오래된" 알림 — 그 회사의 이전 날짜부터 계속 열려 있는 세션(퇴근
//      기록 없음, 자정을 넘김)에 대해. 대상은 `attendance.manage` 이며, 세션당 두 번만
//      (지난 날수 1~3일 = 처음 · 4~6일 = 두 번째 · 7일부터 없음, `staleSessionStage` — 2026-12-17 전엔 날마다 되풀이). 2026-12-16 부터 당사자 본인도 본인용 글로 받는다(카탈로그 = attendance.manage + 당사자) —
//      당사자가 관리자여도 관리자 글은 빼고 본인용 하나만. 알림함에서 지우면 알림 줄(= dedupe 키)이 없어지므로
//      보냄 표시(`sent-marks.ts`)를 관리자 · 본인 따로 남겨 같은 단계를 다시 보내지 않는다(2026-12-17).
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
import { loadSentMarks, recordSentMark } from "@/lib/notifications/sent-marks";
import { minutesOfDayIn } from "@/lib/notifications/org-time";
import { readOrgLocale } from "@/lib/org-locale";
import { daysBetweenKeys } from "@/lib/payroll-settings-rules";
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

export type StaleSessionStage = "first" | "second";

/**
 * 닫히지 않은 지난 근무 알림을 지금 보낼 단계 — 근무 날짜와 근태 운영일 오늘 사이의 달력 날수로만 정한다.
 * 1~3일 = 처음, 4~6일 = 두 번째(3일 뒤 한 번 더), 그 밖(오늘 · 앞날 · 7일부터 · 못 읽는 날짜) = 없음.
 * 중복 키에 날짜 대신 이 단계가 들어가므로 크론이 며칠 빠져도 단계 안에서 한 번 보내고, 오래된 근무가 배포한 날 한꺼번에 울리지 않는다.
 */
export function staleSessionStage(operatingDate: string, today: string): StaleSessionStage | null {
  const days = daysBetweenKeys(operatingDate, today);
  if (days >= 1 && days <= 3) return "first";
  if (days >= 4 && days <= 6) return "second";
  return null;
}

/** 단계마다 하나인 알림 열쇠 — dedupe 키와 보냄 표시가 같은 값을 쓴다. 관리자 · 본인은 따로. */
const staleKeys = (sessionId: string, stage: StaleSessionStage) => ({
  admin: `attendance_stale:${sessionId}:${stage}`,
  self: `attendance_stale_self:${sessionId}:${stage}`,
});

/**
 * 이 회사의 지난 근무 알림을 보낼 준비 — 이미 보낸 표시 · 받을 관리자. 하나라도 못 읽으면 null: 이번 틱은 쉬고 다음 틱(30분)에
 * 다시 본다(모르는 채 보내면 지운 알림이 되살아난다). 같은 날 퇴근 안내 · 다른 회사는 그대로 간다.
 */
async function readStaleContext(
  service: Service,
  organizationId: string,
  stale: readonly { id: string; stage: StaleSessionStage }[],
): Promise<{ sent: Set<string>; admins: string[] } | null> {
  if (stale.length === 0) return null;
  const keys = stale.map((s) => staleKeys(s.id, s.stage));
  try {
    const sent = await loadSentMarks(service, organizationId, keys.flatMap((k) => [k.admin, k.self]));
    const needAdmins = keys.some((k) => !sent.has(k.admin));
    return { sent, admins: needAdmins ? await getMemberIdsWithCapability(service, organizationId, "attendance.manage") : [] };
  } catch (error) {
    console.error("[attendance/reminders] stale alerts skipped this tick", {
      organizationId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

type OpenSession = { id: string; organization_id: string; user_id: string; operating_date: string };

export async function runAttendanceReminders(
  service: Service,
  options: { organizationId?: string; now?: Date } = {},
): Promise<{
  remindersCreated: number;
  /** 알림 줄 쓰기 오류(중복 아님) 수 — 「이미 보냄」과 구분해 센다(다음 30분 틱이 같은 dedupe 키로 다시 시도). */
  remindersFailed: number;
  /** 관리자 알림이 새로 들어간 지난 근무 수(이미 보냄 · 받을 관리자 없음 · 실패는 세지 않음). */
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
    const stale = sessions.flatMap((s) => {
      const stage = staleSessionStage(s.operating_date, today);
      return stage ? [{ ...s, stage }] : [];
    });
    const staleUserIds = Array.from(new Set(stale.map((s) => s.user_id)));
    const names = new Map<string, string>();
    if (staleUserIds.length > 0) {
      const pr = await service.from("profiles").select("id, name").in("id", staleUserIds);
      for (const r of (pr.data ?? []) as { id: string; name: string }[]) names.set(r.id, r.name);
    }
    const staleContext = await readStaleContext(service, organizationId, stale);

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

      // 2) 오래된(이전 날짜) 열린 세션 → 관리자 · 본인 미완료/이상 알림(단계마다 한 번, 모두 두 번까지).
      const stage = staleSessionStage(s.operating_date, today);
      if (!stage || !staleContext) continue;
      const { sent, admins } = staleContext;
      const keys = staleKeys(s.id, stage);
      if (!sent.has(keys.admin)) {
        const admin = await notifyAttendanceAdmins(service, {
          organizationId,
          recipientUserIds: admins.filter((id) => id !== s.user_id),
          actorUserId: null,
          dedupeBase: keys.admin,
          href: "/mobile/attendance",
          sourceId: s.id,
          payload: {
            event: "abnormal_session",
            subjectUserId: s.user_id,
            subjectName: names.get(s.user_id) ?? null,
            sessionId: s.id,
          },
        });
        if (admin.created > 0) abnormalAlerts += 1;
        if (admin.delivered) await recordSentMark(service, organizationId, keys.admin);
      }
      if (!sent.has(keys.self)) {
        const self = await createAttendanceStaleSessionSelfNotice(service, {
          organizationId,
          userId: s.user_id,
          sessionId: s.id,
          dedupeKey: keys.self,
        });
        if (self.created) selfAlerts += 1;
        if (self.delivered) await recordSentMark(service, organizationId, keys.self);
      }
    }
  }

  return { remindersCreated, remindersFailed, abnormalAlerts, selfAlerts, openSessions: openSessions.length, skippedOrgs };
}
