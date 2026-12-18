import { isLocale, type getDictionary } from "@/lib/i18n";
import { legacyRoleName } from "@/lib/legacy-role-names";
import type { MemberHistoryItem } from "@/lib/user-audit";
import { dotDateOfIso } from "@/lib/users-display";
import { resolveTeamName, type TeamNameInput } from "@/lib/team-name";

/**
 * 멤버 「최근 변경」 한 줄 글 — 대시보드 패널과 모바일 상세가 같이 쓴다(2026-10-20 권한 정리 ④).
 * 기록(`audit_logs`)에는 코드값만 있고(역할 · 키 · 날짜) 글은 보는 사람 언어로 여기서 만든다.
 */
type Dict = ReturnType<typeof getDictionary>;

export type MemberHistoryLine = { id: string; text: string; meta: string };

export function formatMemberHistory(
  items: MemberHistoryItem[],
  {
    dict,
    locale,
    teams,
    memberName,
  }: { dict: Dict; locale: string; teams: (TeamNameInput & { id: string })[]; memberName?: string },
): MemberHistoryLine[] {
  const c = dict.admin.users.console;
  // 옛 「역할 바꿈」 기록(0-J J6c 전) — 역할 이름은 이 표에서만(legacy-role-names).
  const roleLabel = (role: unknown) => legacyRoleName(role, isLocale(locale) ? locale : "ko");
  const statusLabel = (status: unknown) => (status === "active" ? c.statusActive : c.statusInactive);
  const teamLabel = (id: unknown) => {
    const team = teams.find((t) => t.id === id);
    if (!team) return c.teamUnassigned;
    // 기본 이름 그대로인 기본 팀만 번역, 이름을 바꾼 팀은 그 이름(J5 — src/lib/team-name.ts).
    return resolveTeamName(team, c);
  };
  const tierName = (tier: unknown) => (tier === "admin" ? c.wTierAdmin : tier === "manager" ? c.wTierManager : tier === "staff" ? c.wTierStaff : "—");
  // 「~로」 조사는 단계마다 따로 둔 글(ko 어드민으로 · 매니저로 · 스태프로) — 조사를 코드로 붙이지 않는다.
  // 모르는 단계 값이면 조사 없는 이름을 끼우지 않고 「—」(문장이 깨지지 않게).
  const tierTo = (tier: unknown) => (c.histTierTo as Record<string, string>)[String(tier)] ?? "—";
  const keyLabel = (key: unknown) => (c.keys as Record<string, { label: string } | undefined>)[String(key)]?.label ?? String(key ?? "—");
  const flagLabel: Record<string, string> = {
    "member.report_access": c.wReportFlag,
    "member.payroll_admin": c.payrollAdmin,
    "member.leave_approver": c.leaveApprover,
    "member.developer": c.devAssignLabel,
  };
  const day = (iso: string) =>
    new Intl.DateTimeFormat(locale, { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(
      new Date(iso),
    );
  // 기한 날짜도 사용자 관리 전체와 같은 「2026.11.19」.
  const shortDay = (iso: string) => dotDateOfIso(iso);

  const lines: MemberHistoryLine[] = [];
  for (const item of items) {
    const m = item.meta;
    let text: string | null = null;
    switch (item.action) {
      case "member.role":
        text = c.histRole.replace("{from}", roleLabel(m.from)).replace("{to}", roleLabel(m.to));
        break;
      case "member.status":
        text = c.histStatus.replace("{from}", statusLabel(m.from)).replace("{to}", statusLabel(m.to));
        break;
      case "member.team":
        text = c.histTeam.replace("{from}", teamLabel(m.from)).replace("{to}", teamLabel(m.to));
        break;
      case "member.report_access":
      case "member.payroll_admin":
      case "member.leave_approver":
      case "member.developer":
        text = (m.to ? c.histOn : c.histOff).replace("{name}", flagLabel[item.action]);
        break;
      case "member.permission_grant": {
        const deny = m.effect === "deny";
        const expires = typeof m.expires === "string" && m.expires ? m.expires : null;
        text = (expires ? (deny ? c.histDeny : c.histGrant) : deny ? c.histDenyForever : c.histGrantForever)
          .replace("{name}", keyLabel(m.key))
          .replace("{date}", expires ? shortDay(expires) : "");
        break;
      }
      case "member.permission_revoke":
        text = c.histRevoke.replace("{name}", keyLabel(m.key));
        break;
      case "member.permissions_auto_revoke":
        text = c.histAutoRevoke.replace("{n}", String(Array.isArray(m.keys) ? m.keys.length : 0));
        break;
      case "member.login_unlock":
        text = c.histLoginUnlock;
        break;
      // 단계 바꿈(J5 — `change_member_tier` 가 남긴 줄, metadata { tier_from, tier_to }).
      case "member.tier":
        text = c.histTier
          .replace("{actor}", item.actorName || "—")
          .replace("{name}", memberName || "—")
          .replace("{from}", tierName(m.tier_from))
          .replace("{to}", tierTo(m.tier_to));
        break;
      default:
        text = null;
    }
    if (!text) continue;
    // 단계 줄은 글에 바꾼 사람이 이미 있어 아래 줄엔 날짜만.
    const meta = item.action === "member.tier" ? day(item.at) : c.histMeta.replace("{date}", day(item.at)).replace("{actor}", item.actorName);
    lines.push({ id: item.id, text, meta });
  }
  return lines;
}
