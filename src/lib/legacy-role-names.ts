import type { OrgTier } from "@/config/capabilities";
import type { Locale } from "@/lib/i18n";

/**
 * 옛 역할 이름(0-J J6c) — 사람은 이제 단계(admin · manager · staff) · 팀 종류 · 고용 형태로만 정해진다. 옛 역할 키는
 * **과거 기록**(`audit_logs` 의 `member.role` 바뀜 줄)을 읽을 때만 쓴다 — 새 판정 · 새 쓰기에는 쓰지 않는다.
 * 앱에서 옛 역할 키가 살 수 있는 곳은 이 파일과 `src/types/database.ts` 뿐이다(`j6c-2-role-guard` 테스트).
 * 이름은 J6c 2단계 직전 `dictionary.roles` 그대로(ko · ja · en).
 */
export type LegacyRoleKey =
  | "owner"
  | "senior_managing_director"
  | "office_admin"
  | "cs_staff"
  | "field_manager"
  | "staff"
  | "part_time_staff"
  | "developer_super_admin";

export const LEGACY_ROLE_NAMES: Record<Locale, Record<LegacyRoleKey, string>> = {
  ko: {
    cs_staff: "CS 관리자",
    developer_super_admin: "개발자",
    field_manager: "현장 관리자",
    office_admin: "오피스 관리자",
    owner: "어드민",
    part_time_staff: "아르바이트",
    senior_managing_director: "어드민",
    staff: "아르바이트 리더",
  },
  ja: {
    cs_staff: "CS管理者",
    developer_super_admin: "開発者",
    field_manager: "現場管理者",
    office_admin: "オフィス管理者",
    owner: "アドミン",
    part_time_staff: "アルバイト",
    senior_managing_director: "アドミン",
    staff: "アルバイトリーダー",
  },
  en: {
    cs_staff: "CS Manager",
    developer_super_admin: "Developer",
    field_manager: "Field Manager",
    office_admin: "Office Admin",
    owner: "Admin",
    part_time_staff: "Part-timer",
    senior_managing_director: "Admin",
    staff: "Part-time Leader",
  },
};

/** 기록에 남은 옛 역할 키 → 보는 사람 언어 이름. 모르는 값은 그대로, 비었으면 「—」. */
export function legacyRoleName(role: unknown, locale: Locale): string {
  if (role === null || role === undefined || role === "") return "—";
  return (LEGACY_ROLE_NAMES[locale] as Record<string, string>)[String(role)] ?? String(role);
}

/**
 * @deprecated J6c-3 — 세션 · 회사 바꾸기 목록의 옛 `role` 칸을 아직 읽는 화면(셸 · 계정 · 설정 액션)이 단계 표시로 옮겨질 때까지만
 * 채우는 값. DB `default_role_for_tier` 와 같은 표(고용 형태를 모르는 자리라 스태프는 `staff`). 판정에 쓰지 않는다.
 */
export function legacyRoleForTier(tier: OrgTier | null): LegacyRoleKey {
  if (tier === "admin") return "office_admin";
  if (tier === "manager") return "field_manager";
  return "staff";
}
