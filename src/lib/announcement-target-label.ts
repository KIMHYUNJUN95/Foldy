import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import type { AnnouncementWhiteCopy } from "@/lib/announcement-i18n";
import { EMPLOYMENT_TYPES, type AnnouncementTarget } from "@/lib/announcement-target";
import type { EmploymentType } from "@/lib/attendance";
import { resolveTeamName, type TeamNameCopy, type TeamNameInput } from "@/lib/team-name";

/**
 * 공지 대상 글자(J5 ⑤⑥, 2026-12-13) — 목록 · 상세 · 기록 · 작성 창 규칙 문장이 같은 순수 함수를 쓴다.
 * 서버가 만들어 화면으로 보낸다(단계 · 고용 형태 · 팀 이름만 — 멤버 정보는 없음). 세션 · 쿠키 없음.
 *
 * 팀 이름: 지금 있는 팀은 지금 이름(기본 팀은 보는 사람 언어), 지워진 팀은 저장해 둔 스냅숏 이름 앞에 「(삭제됨)」.
 * 스냅숏(`announcements.target_team_snapshot`)은 DB 트리거가 저장 때 채운다 — 여기서 다시 세지 않는다.
 */

export type TargetLabelCopy = Pick<
  AnnouncementWhiteCopy,
  | "everyone"
  | "tgtNobody"
  | "tgtAny"
  | "tgtOr"
  | "tgtAnd"
  | "tgtRule"
  | "tgtRuleTeams"
  | "tgtRuleTeamsOnly"
  | "lTierAdmin"
  | "lTierManager"
  | "lTierStaff"
  | "lEmpHourly"
  | "lEmpSalaried"
  | "tgtListJoin"
  | "tgtGroupJoin"
  | "tgtEmpWrap"
  | "tgtDeletedTeam"
  | "tgtDeletedTeamNoName"
> &
  TeamNameCopy;

export type TargetTeamSnapshotEntry = TeamNameInput & { id: string };

/** 화면에 그릴 팀 한 칸 — `deleted` 면 이미 「(삭제됨) 이름」으로 만든 글자. */
export type TargetTeamLabel = { id: string; label: string; deleted: boolean };

/** DB 의 `target_team_snapshot`(Json) → 항목들. 모양이 다른 값은 버린다. */
export function parseTeamSnapshot(value: unknown): TargetTeamSnapshotEntry[] {
  if (!Array.isArray(value)) return [];
  const out: TargetTeamSnapshotEntry[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.id !== "string" || typeof entry.name !== "string") continue;
    out.push({
      id: entry.id,
      name: entry.name,
      default_kind: typeof entry.default_kind === "string" ? entry.default_kind : null,
      name_is_default: entry.name_is_default === true,
    });
  }
  return out;
}

export function tierListLabel(tier: OrgTier, copy: TargetLabelCopy): string {
  if (tier === "admin") return copy.lTierAdmin;
  if (tier === "manager") return copy.lTierManager;
  return copy.lTierStaff;
}

export function employmentListLabel(type: EmploymentType, copy: TargetLabelCopy): string {
  return type === "hourly" ? copy.lEmpHourly : copy.lEmpSalaried;
}

/**
 * 대상 팀 id 순서대로 팀 글자를 만든다. 지금 있는 팀(`liveTeams`)이면 지금 이름, 없으면 스냅숏 이름 + 「(삭제됨)」.
 * 스냅숏에도 없는 id(옛 줄 · 깨진 값)도 빼지 않는다 — 「(삭제된 팀)」 한 줄로 남겨 작성 창이 몰래 대상을 넓히지 않게(J5 ⑤ 고치기).
 */
export function targetTeamLabels(
  teamIds: readonly string[],
  snapshot: readonly TargetTeamSnapshotEntry[],
  liveTeams: ReadonlyMap<string, TeamNameInput>,
  copy: TargetLabelCopy,
): TargetTeamLabel[] {
  const snapById = new Map(snapshot.map((entry) => [entry.id, entry]));
  const out: TargetTeamLabel[] = [];
  for (const id of teamIds) {
    const live = liveTeams.get(id);
    if (live) {
      out.push({ id, label: resolveTeamName(live, copy), deleted: false });
      continue;
    }
    const snap = snapById.get(id);
    out.push({
      id,
      label: snap ? fill(copy.tgtDeletedTeam, { name: resolveTeamName(snap, copy) }) : copy.tgtDeletedTeamNoName,
      deleted: true,
    });
  }
  return out;
}

/** 자리표시 채우기 — 팀 이름에 `$&` 같은 글자가 있어도 그대로 들어가게 함수로 바꾼다. */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? values[key] : match));
}

function capitalizeFirst(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * 목록 · 상세에 쓰는 짧은 대상 글자. 예) ko 「매니저, 스태프 (아르바이트) · 하우스키핑」,
 * ja 「マネージャー、スタッフ（アルバイト）」, en 「Managers, staff (part-time)」.
 * 전체면 「전체」, 고른 것이 하나도 없으면 「대상 없음」.
 */
export function announcementTargetText(
  target: AnnouncementTarget,
  teams: readonly TargetTeamLabel[],
  copy: TargetLabelCopy,
): string {
  if (target.scope === "everyone") return copy.everyone;
  const tiers = ORG_TIERS.filter((tier) => target.tiers.includes(tier)).map((tier) => tierListLabel(tier, copy));
  const emp = EMPLOYMENT_TYPES.filter((type) => target.employmentTypes.includes(type)).map((type) =>
    employmentListLabel(type, copy),
  );
  const groups: string[] = [];
  const tierText = tiers.join(copy.tgtListJoin);
  const empText = emp.join(copy.tgtListJoin);
  if (tierText && empText) groups.push(capitalizeFirst(fill(copy.tgtEmpWrap, { tiers: tierText, emp: empText })));
  else if (tierText || empText) groups.push(capitalizeFirst(tierText || empText));
  if (teams.length > 0) groups.push(teams.map((team) => team.label).join(copy.tgtListJoin));
  return groups.length > 0 ? groups.join(copy.tgtGroupJoin) : copy.tgtNobody;
}

/**
 * 작성 창의 규칙 문장 — 칸 안은 「또는」, 칸끼리는 「이면서」. 예) 「매니저 또는 스태프이면서 아르바이트인 사람」.
 * 고른 칸이 없으면 빈 글자(작성 창이 「모두에게 보내요」 · 「한 칸 이상 골라 주세요」를 따로 보여 준다).
 */
export function announcementTargetRule(
  target: Pick<AnnouncementTarget, "tiers" | "employmentTypes">,
  teams: readonly TargetTeamLabel[],
  copy: TargetLabelCopy,
): string {
  const groups: string[] = [];
  const tiers = ORG_TIERS.filter((tier) => target.tiers.includes(tier)).map((tier) => tierListLabel(tier, copy));
  if (tiers.length > 0) groups.push(tiers.join(copy.tgtOr));
  const emp = EMPLOYMENT_TYPES.filter((type) => target.employmentTypes.includes(type)).map((type) =>
    employmentListLabel(type, copy),
  );
  if (emp.length > 0) groups.push(emp.join(copy.tgtOr));
  const teamText = teams.map((team) => team.label).join(copy.tgtOr);
  // 팀 칸만이면 따로 된 문장(en 「People in …」) — 「People who are in …」로 감싸지 않게.
  if (groups.length === 0) return teams.length > 0 ? fill(copy.tgtRuleTeamsOnly, { x: teamText }) : "";
  if (teams.length > 0) groups.push(fill(copy.tgtRuleTeams, { x: teamText }));
  const joined = groups.reduce((acc, group) => fill(copy.tgtAnd, { a: acc, b: group }));
  return fill(copy.tgtRule, { x: joined });
}
