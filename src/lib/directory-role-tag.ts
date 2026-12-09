/**
 * 직원 목록 줄의 이름 옆 역할 글자(2026-11-27 unslop). 묶음 이름(관리 · 사무실 / 현장 / 아르바이트)과 겹치는 말은 빼고
 * 역할 코드 기준으로 남은 말만 — 문자열 자르기는 en(「Part-timer」 ↔ 「Part-time」)에서 깨진다.
 * (0-G G1 — 예전 「개발자」 표시 덮어쓰기(`isOverride`)는 없앴다. 역할은 늘 멤버십 역할.)
 */
export function directoryRoleTag(
  role: string,
  roleLabel: string,
  short: { fieldManager: string; partLeader: string },
): string {
  if (role === "part_time_staff") return "";
  if (role === "field_manager") return short.fieldManager;
  if (role === "staff") return short.partLeader;
  return roleLabel;
}
