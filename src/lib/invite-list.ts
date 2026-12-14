import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import { countText } from "@/lib/count-text";
import { tokyoDateOf } from "@/lib/tokyo-date";
import { rankOutranksTier, type ActorRank } from "@/lib/user-management-gate";

/** `stopped` = 켜져 있지만 책임자(issued_by)가 더는 이 단계 · 고용 형태를 줄 수 없어 가입이 막힌 코드(0-J J5 ⑦ i35 ②). */
export type InviteState = "live" | "off" | "stopped" | "used" | "expired";

/**
 * 초대에서 고를 수 있는 단계 — DB `tier_change_allowed(rank, 'staff', tier)` 와 같은 규칙: 어드민 단계(그 회사 활성 멤버인 운영자 포함)는
 * 세 단계 모두, 매니저 단계는 스태프만(J-D3 · E3), 그 밖은 없음. 서버(`selectableInviteTiers`)와 책임자 판정이 같이 쓴다.
 */
export function inviteTiersFor(rank: ActorRank | null): OrgTier[] {
  if (rank === "admin") return [...ORG_TIERS];
  return ORG_TIERS.filter((tier) => rankOutranksTier(rank, tier));
}

/**
 * 책임자가 지금도 이 코드를 내줄 수 있나 — 가입 RPC ②(202612220103)와 같은 규칙: 그 회사 활성 멤버(순위 있음)이고, 코드 단계를 고를 수 있고,
 * 고용 형태가 든 코드면 어드민 단계(`can_change_employment_type`). 책임자 없음(삭제 · 예전 데이터) = 못 냄.
 * 표시 전용 — 실제 허용/거절은 DB(가입 RPC `invite_inactive`). 목록 상태 · 가입 미리보기에만 쓴다. 표: j6-ts-sql-parity-table.test.ts
 */
export function issuerCanStillIssue(rank: ActorRank | null, tier: OrgTier, employmentType: string | null): boolean {
  if (rank === null) return false;
  if (!inviteTiersFor(rank).includes(tier)) return false;
  return employmentType === null || rank === "admin";
}

/** 코드 하나의 상태 — 꺼 둠 > 멈춤(책임자 권한 없음) > 다 씀 > 만료 > 쓰는 중 순. 목록(PC · 모바일)이 같은 판정을 쓴다. */
export function inviteState(
  invite: { is_active: boolean; used_count: number; max_uses: number; expires_at: string | null },
  nowMs: number,
  issuerOk = true,
): InviteState {
  const expired = Boolean(invite.expires_at) && new Date(invite.expires_at as string).getTime() <= nowMs;
  if (!invite.is_active) return "off";
  if (!issuerOk) return "stopped";
  if (invite.used_count >= invite.max_uses) return "used";
  return expired ? "expired" : "live";
}

/** 쓰는 중인 코드 먼저, 끝난 코드(꺼 둠 · 멈춤 · 다 씀 · 만료)는 따로 — 각 묶음 안 순서는 그대로. */
export function splitInvitesByState<T extends { state: InviteState }>(rows: T[]): { live: T[]; ended: T[] } {
  return {
    live: rows.filter((row) => row.state === "live"),
    ended: rows.filter((row) => row.state !== "live"),
  };
}

/** 도쿄 달력 기준 남은 날 수(오늘 = 0). 기한이 없으면 null. 지났어도 음수가 아니라 0 으로 막는다. */
export function inviteDaysLeft(expiresAtIso: string | null, today: string): number | null {
  const end = tokyoDateOf(expiresAtIso);
  if (!end) return null;
  const toUtc = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.max(0, Math.round((toUtc(end) - toUtc(today)) / 86_400_000));
}

/** 「N일 남음」 — 0 이면 「오늘까지」. `daysLeft` 템플릿은 `{n} day left|{n} days left` 꼴. */
export function inviteDaysLeftText(daysLeft: number, copy: { daysLeft: string; today: string }): string {
  return daysLeft === 0 ? copy.today : countText(copy.daysLeft, daysLeft);
}
