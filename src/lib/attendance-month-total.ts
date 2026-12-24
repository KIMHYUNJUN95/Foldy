/**
 * 근태 기록 화면의 「달 합계」 규칙 — 화면(`attendance-history.tsx`)과 유라(「내 근무」 묶음)가 같은 함수를 부른다.
 * 순수하다(서버 전용 import 없음 · 타입만).
 *
 * - **시간 합계**: 정상 기록만 더한다. 진행 중 · 무효 · 「표시된」 줄(확인 필요 · 정정 관련 · 퇴근 없음)은 뺀다 — 급여 화면의 인정 시간과 같은 기준.
 * - **날 수**: 기록이 있는 날 전부(합계에서 빠진 줄의 날도 센다 — 달력에 점이 찍히는 날 수).
 */
import type { AttendanceReviewState, AttendanceSessionStatus } from "@/lib/attendance";

/** 합계를 내는 데 필요한 칸 — 화면의 `AttendanceSessionView` 를 그대로 넘길 수 있다. */
export type AttendanceMonthTotalRow = {
  operatingDate: string;
  status: AttendanceSessionStatus;
  reviewState: AttendanceReviewState;
  /** `reviewState !== "normal"` 이거나 무효(화면 본체의 계산). */
  isAbnormal: boolean;
  /** 퇴근 시각 글 — 없으면 퇴근을 안 찍은 줄. */
  clockOutLabel: string | null;
  workedSec: number | null;
};

/** 화면에서 빨갛게 표시되는 줄: 확인 필요 · 정정 관련(대기 · 승인 · 거절) · 무효 · 퇴근 없음(진행 중 제외). */
export function isFlaggedAttendanceSession(row: Pick<AttendanceMonthTotalRow, "status" | "reviewState" | "isAbnormal" | "clockOutLabel">): boolean {
  return row.reviewState === "review_required" || row.isAbnormal || (!row.clockOutLabel && row.status !== "open" && row.status !== "invalid");
}

export const ATTENDANCE_EXCLUSION_REASONS = ["in_progress", "invalid", "missing_clock_out", "needs_review", "correction"] as const;
export type AttendanceExclusionReason = (typeof ATTENDANCE_EXCLUSION_REASONS)[number];

/**
 * 이 줄이 달 합계(시간)에서 빠지는 이유 — 들어가면 null. 「빠진다」 = 진행 중 · 무효 · 표시된 줄, 화면의 조건과 정확히 같다.
 * 이유가 겹치면 앞의 것 하나만: 진행 중 → 무효 → 퇴근 없음 → 확인 필요 → 정정 관련.
 */
export function attendanceExclusionReason(row: Pick<AttendanceMonthTotalRow, "status" | "reviewState" | "isAbnormal" | "clockOutLabel">): AttendanceExclusionReason | null {
  if (row.status === "open") return "in_progress";
  if (row.status === "invalid") return "invalid";
  if (!isFlaggedAttendanceSession(row)) return null;
  if (!row.clockOutLabel) return "missing_clock_out";
  if (row.reviewState === "review_required") return "needs_review";
  return "correction";
}

export type AttendanceMonthTotal = {
  /** 합계에 든 줄의 근무 초. */
  workedSec: number;
  /** 기록이 있는 날 수(빠진 줄의 날도 센다). */
  daysWithRecords: number;
  countedRecords: number;
  /** 합계에서 빠진 줄 — 이유별 줄 수와, 그 줄에 본체가 계산해 둔 근무 초(없으면 0). */
  excluded: Record<AttendanceExclusionReason, { count: number; sec: number }>;
};

export function attendanceMonthTotal(rows: readonly AttendanceMonthTotalRow[]): AttendanceMonthTotal {
  const excluded = Object.fromEntries(ATTENDANCE_EXCLUSION_REASONS.map((reason) => [reason, { count: 0, sec: 0 }])) as AttendanceMonthTotal["excluded"];
  const days = new Set<string>();
  let workedSec = 0;
  let countedRecords = 0;
  for (const row of rows) {
    days.add(row.operatingDate);
    const reason = attendanceExclusionReason(row);
    if (reason) {
      excluded[reason].count += 1;
      excluded[reason].sec += row.workedSec ?? 0;
    } else {
      countedRecords += 1;
      workedSec += row.workedSec ?? 0;
    }
  }
  return { countedRecords, daysWithRecords: days.size, excluded, workedSec };
}
