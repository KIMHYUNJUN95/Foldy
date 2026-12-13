/**
 * 팀 이름 그리기(J5, 2026-12-11) — 회사가 처음 받은 기본 팀(「현장」 · 「사무실」)은 보는 사람 언어로,
 * 회사가 이름을 바꾼 팀은 저장된 이름 그대로 보여 준다.
 *
 * 판정은 DB 가 한다: `teams.default_kind`(기본 팀이면 종류) + `teams.name_is_default`(이름이 기본값 그대로인지, 생성 열).
 * 기본 이름 그대로일 때만 번역하고, 그 밖(이름을 바꾼 팀 · 회사가 직접 만든 팀)은 `name` 을 그대로 쓴다.
 * 종류(`kind`)만 보고 번역하지 않는다 — 이름을 「도쿄 현장팀」으로 바꾼 회사의 이름이 사라지기 때문.
 */
export type TeamNameInput = {
  name: string;
  default_kind?: "field" | "office" | string | null;
  name_is_default?: boolean | null;
};

export type TeamNameCopy = { teamFieldOption: string; teamOfficeOption: string };

export function resolveTeamName(team: TeamNameInput, copy: TeamNameCopy): string {
  if (team.default_kind && team.name_is_default) {
    if (team.default_kind === "field") return copy.teamFieldOption;
    if (team.default_kind === "office") return copy.teamOfficeOption;
  }
  return team.name;
}
