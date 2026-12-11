import { tokyoDateOf } from "@/lib/tokyo-date";

/**
 * 근태 운영일(YYYY-MM-DD) 한 곳 — `attendance_sessions.operating_date` 를 쓰고 읽는 모든 곳이 이것만 부른다
 * (출근 기록 · 퇴근 미등록 답하기 · 지난 근무 판정 · 알림 엔진 「근무 중」 · 퇴근 미등록 크론, 2026-12-11 N1 3차).
 *
 * 지금은 회사와 상관없이 **도쿄 달력 날짜**다 — 근태 전체(출근 기록 · 급여 · 마감)가 도쿄 날짜로 쌓여 있어서다.
 * 근태를 회사 시간대로 옮기는 일은 따로 남아 있다(24 「기록」). 그때 이 함수 한 곳만 회사 시간대로 바꾼다 —
 * 그래서 회사 id 를 받고 비동기다. 「언제 안내를 띄울지」(회사 기준 시각)는 이 함수가 아니라 회사 시간대로 판정한다.
 */
export async function attendanceOperatingDate(_organizationId: string, now: Date = new Date()): Promise<string> {
  return tokyoDateOf(now.toISOString()) as string;
}
