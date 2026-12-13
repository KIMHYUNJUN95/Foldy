import type { EmploymentType } from "@/lib/attendance";
import { resolveEffective } from "@/lib/attendance-pay-calculation";

/**
 * 고용 형태(정직원 · 아르바이트) 판정 — 0-J J3d(17f §3-3 · §3-0 결정 6). 「시급이냐」는 역할이 아니라 `employment_type_history` 의
 * **그 날짜에 유효한 줄**로 정한다(시작일 · 끝일 포함, 겹치면 가장 최근에 시작한 줄 — 급여 계산과 같은 `resolveEffective`).
 * 순수 모듈 — 쿠키 · 세션 없이 평범한 데이터만 받는다(관리자 · 모바일 서버, 앞으로 RN API 가 같이 쓴다). 읽기는 `employment-type-server.ts`.
 */

export type EmploymentHistoryRow = {
  employment_type: string;
  effective_from: string;
  effective_to: string | null;
};

/**
 * 이력 줄이 없는 날의 기본값 — **이 함수 한 곳만**(결정 6). 역할 아르바이트(`part_time_staff`) → 시급, 그 밖(역할 모름 포함) → 시급 아님.
 * 회사 데이터가 하나도 없는 새 회사도 이 기본값으로 동작한다. 역할을 보는 건 J6 에서 역할이 사라질 때 같이 정리한다.
 */
export function defaultEmploymentTypeForRole(role: string | null | undefined): EmploymentType {
  return role === "part_time_staff" ? "hourly" : "salaried";
}

/** `date`(도쿄 운영일 `YYYY-MM-DD`)의 고용 형태. 그날 유효한 줄이 없으면 역할 기본값. */
export function resolveEmploymentType(
  rows: readonly EmploymentHistoryRow[],
  role: string | null | undefined,
  date: string,
): EmploymentType {
  const row = resolveEffective(rows, date);
  if (!row) return defaultEmploymentTypeForRole(role);
  return row.employment_type === "salaried" ? "salaried" : "hourly";
}

/**
 * 화면용 — 그날의 고용 형태와 그 줄이 시작된 날(J5 사람 화면 「정직원 · 2026.04.01부터」). 이력 줄이 없으면 역할 기본값 · since=null.
 */
export function resolveEmploymentWithSince(
  rows: readonly EmploymentHistoryRow[],
  role: string | null | undefined,
  date: string,
): { type: EmploymentType; since: string | null } {
  const row = resolveEffective(rows, date);
  if (!row) return { type: defaultEmploymentTypeForRole(role), since: null };
  return { type: row.employment_type === "salaried" ? "salaried" : "hourly", since: row.effective_from };
}

export function isHourlyOn(rows: readonly EmploymentHistoryRow[], role: string | null | undefined, date: string): boolean {
  return resolveEmploymentType(rows, role, date) === "hourly";
}

/** 주어진 날짜가 모두 시급인가(청소 비교표 — 그달 일한 날). 날짜가 없으면 false. */
export function isHourlyOnAllDates(
  rows: readonly EmploymentHistoryRow[],
  role: string | null | undefined,
  dates: readonly string[],
): boolean {
  return dates.length > 0 && dates.every((date) => isHourlyOn(rows, role, date));
}

/** 회사 이력을 한 번 읽어 사람별로 묶는다(사람마다 따로 읽지 않는다). */
export function groupEmploymentHistoryByUser<T extends EmploymentHistoryRow & { user_id: string }>(
  rows: readonly T[],
): Map<string, T[]> {
  const byUser = new Map<string, T[]>();
  for (const row of rows) {
    const list = byUser.get(row.user_id);
    if (list) list.push(row);
    else byUser.set(row.user_id, [row]);
  }
  return byUser;
}
