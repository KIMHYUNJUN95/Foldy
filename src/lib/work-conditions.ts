/**
 * 근무 조건 — 청소 「처음 출근 시각」 기본값을 고르는 **한 곳**(0-J J3e, 17f §3-5). 순수 모듈: 쿠키 · 세션 없이 평범한 데이터만 받는다
 * (앞으로 RN API 가 그대로 쓴다).
 *
 * 순서: ① 사람별 값(`cleaning_staff_profiles.default_start_time`, 배정 담당마다)
 *   → ② 그 사람 **소속 지점**(`memberships.home_site_id`) × **팀 종류**(`memberships.team_id → teams.kind`) 줄
 *   → ③ 회사 기본(`site_id` 없음) × 팀 종류 줄 → ④ 09:00.
 * 배정 담당이 없는 화면(내 근무 · 오늘의 배정 없는 날 · 하루 화면의 「목록 밖 사람」)은 ① 없이 ② 부터 같은 함수를 쓴다(`personMinutes: null`).
 * 팀이 없는 사람은 팀 종류가 없어 ② · ③ 을 건너뛴다(09:00). 역할 · 고용 형태에서 시각을 읽지 않는다(§3-3).
 * 마이그레이션은 아무 값도 채우지 않는다 — 회사가 넣기 전까지 모두 09:00(사용자 결정 2026-12-10).
 */

import { timeToMinutes } from "@/lib/cleaning-assign/day-state";

export type TeamKind = "field" | "office";

export const TEAM_KINDS: readonly TeamKind[] = ["field", "office"];

export function isTeamKind(value: unknown): value is TeamKind {
  return value === "field" || value === "office";
}

/** 회사에 근무 조건이 없을 때 — 빈 새 회사도 이 값으로 동작한다. */
export const FALLBACK_FIRST_START_MINUTES = 9 * 60;

export type WorkConditionRow = { site_id: string | null; team_kind: string; first_start_time: string };

/** 팀 종류 → 처음 출근 시각(분). 줄이 없는 종류는 빠진다. */
export type KindMinutes = Partial<Record<TeamKind, number>>;

/** 회사 근무 조건 전체 — 회사 기본 줄 + 지점별 줄. 평범한 객체라 클라이언트로 그대로 넘긴다. */
export type WorkConditions = { company: KindMinutes; sites: Record<string, KindMinutes> };

export function buildWorkConditions(rows: readonly WorkConditionRow[]): WorkConditions {
  const out: WorkConditions = { company: {}, sites: {} };
  for (const row of rows) {
    if (!isTeamKind(row.team_kind)) continue;
    const minutes = timeToMinutes(row.first_start_time);
    if (minutes === null) continue;
    if (row.site_id === null) out.company[row.team_kind] = minutes;
    else (out.sites[row.site_id] ??= {})[row.team_kind] = minutes;
  }
  return out;
}

/** 어디서 온 값인지 — 설정 화면의 「사람별 · 지점 · 회사 · 기본 9:00」 표시. */
export type FirstStartSource = "person" | "site" | "company" | "default";

export type FirstStartInput = {
  /** ① 사람별 값(분). 배정 담당이 없는 화면은 null. */
  personMinutes: number | null | undefined;
  teamKind: TeamKind | null;
  homeSiteId: string | null;
  conditions: WorkConditions;
};

export function resolveFirstStart(input: FirstStartInput): { minutes: number; source: FirstStartSource } {
  if (input.personMinutes !== null && input.personMinutes !== undefined) return { minutes: input.personMinutes, source: "person" };
  if (input.teamKind) {
    const site = input.homeSiteId ? input.conditions.sites[input.homeSiteId]?.[input.teamKind] : undefined;
    if (site !== undefined) return { minutes: site, source: "site" };
    const company = input.conditions.company[input.teamKind];
    if (company !== undefined) return { minutes: company, source: "company" };
  }
  return { minutes: FALLBACK_FIRST_START_MINUTES, source: "default" };
}

export function resolveFirstStartMinutes(input: FirstStartInput): number {
  return resolveFirstStart(input).minutes;
}

/** 한 사람의 근무 맥락 — 팀 종류 · 소속 지점(멤버가 아니면 둘 다 null). */
export type MemberWorkContext = { teamKind: TeamKind | null; homeSiteId: string | null };

export const NO_MEMBER_CONTEXT: MemberWorkContext = { homeSiteId: null, teamKind: null };
