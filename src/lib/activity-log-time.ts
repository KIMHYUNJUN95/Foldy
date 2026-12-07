import "server-only";

import type { ActivityChange } from "@/lib/activity-log-model";
import { getOrgLocale } from "@/lib/org-locale";

/**
 * 활동 로그 「바뀐 값」에 넣을 시각 글자 — 순간(ISO)을 회사 시간대 벽시계 「YYYY-MM-DD HH:mm」으로.
 * 화면은 이 글자의 날짜만 언어에 맞게 바꾼다(ISO 를 그대로 넣으면 그대로 찍힌다). docs/product/57-activity-log.md §5.
 */

export function wallClockText(iso: string | null | undefined, timezone: string): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** 회사 시간대로 바꾸는 함수. 회사 설정을 못 읽으면 기록이 본 작업을 막지 않게 ISO 그대로 둔다. */
export async function orgWallClock(organizationId: string): Promise<(iso: string | null | undefined) => string | null> {
  try {
    const { timezone } = await getOrgLocale(organizationId);
    return (iso) => wallClockText(iso, timezone);
  } catch {
    return (iso) => iso ?? null;
  }
}

/** 출퇴근 시각 바뀐 칸 — 같으면 넣지 않는다. */
export function clockChanges(
  wall: (iso: string | null | undefined) => string | null,
  before: { in: string | null | undefined; out: string | null | undefined },
  after: { in: string | null | undefined; out: string | null | undefined },
): ActivityChange[] {
  const out: ActivityChange[] = [];
  const inBefore = wall(before.in);
  const inAfter = wall(after.in);
  if (inBefore !== inAfter) out.push({ field: "clock_in", before: inBefore, after: inAfter });
  const outBefore = wall(before.out);
  const outAfter = wall(after.out);
  if (outBefore !== outAfter) out.push({ field: "clock_out", before: outBefore, after: outAfter });
  return out;
}
