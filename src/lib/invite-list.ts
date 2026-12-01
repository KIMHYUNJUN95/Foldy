import { countText } from "@/lib/count-text";
import { tokyoDateOf } from "@/lib/tokyo-date";

export type InviteState = "live" | "off" | "used" | "expired";

/** 코드 하나의 상태 — 꺼 둠 > 다 씀 > 만료 > 쓰는 중 순. 목록(PC · 모바일)이 같은 판정을 쓴다. */
export function inviteState(
  invite: { is_active: boolean; used_count: number; max_uses: number; expires_at: string | null },
  nowMs: number,
): InviteState {
  const expired = Boolean(invite.expires_at) && new Date(invite.expires_at as string).getTime() <= nowMs;
  if (!invite.is_active) return "off";
  if (invite.used_count >= invite.max_uses) return "used";
  return expired ? "expired" : "live";
}

/** 쓰는 중인 코드 먼저, 끝난 코드(꺼 둠 · 다 씀 · 만료)는 따로 — 각 묶음 안 순서는 그대로. */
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
