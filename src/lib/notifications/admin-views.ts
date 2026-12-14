import {
  adminNotificationDestination,
  resolveAdminNotificationHref,
  type AdminNotificationDestination,
} from "@/lib/notifications/admin-href";
import { formatNotificationTimestamp, getNotificationDisplay, type NotificationBuildings } from "@/lib/notifications/display";
import type { NotificationView } from "@/lib/notifications/grouping";
import type { NotificationRow } from "@/lib/notifications/types";
import type { Locale } from "@/lib/i18n";

/**
 * N2.5 — 대시보드(종 · 알림 화면)가 그리는 줄. 모바일 줄(`NotificationView`)에 대시보드 주소를 얹는다.
 * - `href` = 대시보드 주소로 바꾼 값. 대시보드에 같은 화면이 없으면 `/admin/notifications?id=<id>`(알림 화면에서 펼침).
 *   직원 호출처럼 이동 없이 버튼으로만 다루는 줄(`staffCallId` + 빈 주소)은 빈 주소 그대로.
 * - `adminHref` = 바꾼 대시보드 주소 그 자체(없으면 null = 줄 안에서 펼침). 알림 화면이 「여는 곳」 · 펼침을 가른다.
 * - `body` · `fullTime` = 펼쳤을 때 보이는 전체 문장 · 날짜 시각.
 * **`/mobile` 주소는 여기서 다 걸러진다** — 대시보드는 모바일 화면으로 넘어가지 않는다.
 */
export type AdminNotificationView = NotificationView & {
  adminHref: string | null;
  destination: AdminNotificationDestination;
  body: string;
  fullTime: string;
};

export const ADMIN_NOTIFICATIONS_PATH = "/admin/notifications";

export function adminNotificationsInlineHref(id: string): string {
  return `${ADMIN_NOTIFICATIONS_PATH}?id=${encodeURIComponent(id)}`;
}

/** `rows` 와 `views` 는 같은 순서 · 같은 길이(`buildNotificationViews` 가 1:1 로 만든다). */
export function toAdminNotificationViews(
  rows: readonly NotificationRow[],
  views: readonly NotificationView[],
  // `timeZone` = 회사 시간대 — 펼친 줄의 전체 시각(기본값 없음, 규칙 11).
  options: { locale: Locale; timeZone: string; buildings?: NotificationBuildings },
): AdminNotificationView[] {
  return views.map((view, index) => {
    const row = rows[index];
    const adminHref = view.href ? resolveAdminNotificationHref(view.href, row ? { type: row.type, payload: row.payload } : undefined) : null;
    const keepButton = !view.href && Boolean(view.staffCallId);
    const display = row ? getNotificationDisplay(row, options.locale, options.buildings) : null;
    return {
      ...view,
      href: adminHref ?? (keepButton ? "" : adminNotificationsInlineHref(view.id)),
      adminHref,
      destination: adminNotificationDestination(adminHref),
      body: display?.body ?? view.object,
      fullTime: row ? formatNotificationTimestamp(row.created_at, options.locale, options.timeZone) : view.time,
    };
  });
}

/**
 * N4 대시보드 오른쪽 칸 「기능별」 — 지금 목록의 줄을 여는 곳별로 센다(급한 알림은 「긴급」 하나로 먼저).
 * 회사에서 끈 기능은 목록에 줄이 없어(목록이 이미 거른다) 여기에도 안 나온다 · 0 개는 빼고 많은 순.
 */
export type AdminFeatureCount = { key: AdminNotificationDestination | "urgent"; count: number };
export function adminFeatureCounts(views: readonly AdminNotificationView[]): AdminFeatureCount[] {
  let urgent = 0;
  const byDest = new Map<AdminNotificationDestination, number>();
  for (const view of views) {
    if (view.incidentId) {
      urgent += 1;
      continue;
    }
    byDest.set(view.destination, (byDest.get(view.destination) ?? 0) + 1);
  }
  const rest = [...byDest.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count);
  return urgent > 0 ? [{ key: "urgent", count: urgent }, ...rest] : rest;
}
