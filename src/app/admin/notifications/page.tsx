import { AdminNotificationsConsole, type AdminNotificationsCopy } from "@/components/admin/notifications/admin-notifications-console";
import { AdminShell } from "@/components/shell/admin-shell";
import { hiddenNotificationSourceTypes } from "@/config/features";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { getDictionary } from "@/lib/i18n";
import { toAdminNotificationViews, type AdminNotificationView } from "@/lib/notifications/admin-views";
import { buildNotificationViews, loadNotificationActorNames } from "@/lib/notifications/brief";
import { NOTIFICATION_TABS, type NotificationCategory } from "@/lib/notifications/grouping";
import {
  countUnreadNotifications,
  getNotificationForUser,
  listNotificationsForUser,
} from "@/lib/notifications/queries";
import type { NotificationRow } from "@/lib/notifications/types";
import { getSupabaseServerClient } from "@/lib/supabase/server";

// N2.5(2026-12-11) — 대시보드 알림 화면. 대시보드는 모바일 화면으로 넘어가지 않는다: 줄마다 대시보드 주소로 바꿔 열고
// (`resolveAdminNotificationHref`), 대시보드에 같은 화면이 없으면 이 화면 줄 안에서 펼친다.
// 주소: `?filter=unread`(기본 전체) · `?type=work|notice|board|attendance` · `?id=<알림 id>`(그 줄을 펼쳐 둔다 — 종에서 넘어올 때).
// 문서: docs/product/05-admin-web-ia.md 「알림 화면」 · docs/product/14-notification-design.md 「대시보드 알림 주소」.

const LIST_LIMIT = 100;
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

type SearchParams = { filter?: string; type?: string; id?: string };

function pickType(value: string | undefined): NotificationCategory | null {
  return NOTIFICATION_TABS.find((tab) => tab !== "all" && tab === value) as NotificationCategory | undefined ?? null;
}

export default async function AdminNotificationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [session, params] = await Promise.all([
    requireAdminPageSession({ nextPath: "/admin/notifications" }),
    searchParams,
  ]);
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const page = dictionary.admin.notificationsPage;
  const w = dictionary.mobile.notifications.w;

  const filter: "unread" | "all" = params.filter === "unread" ? "unread" : "all";
  const type = pickType(params.type);
  const focusId = params.id && SAFE_ID.test(params.id) ? params.id : null;

  const scope = {
    userId: session.user.id,
    organizationId: session.organization.id,
    excludeSourceTypes: hiddenNotificationSourceTypes(session),
  };

  let items: AdminNotificationView[] = [];
  let unread = 0;
  let loadError = false;
  let focusMissing = false;
  let reachedLimit = false;
  let focusPrepended = false;
  try {
    const supabase = await getSupabaseServerClient();
    const [list, unreadCount, buildings] = await Promise.all([
      listNotificationsForUser(supabase, scope, { limit: LIST_LIMIT, unreadOnly: filter === "unread" }),
      countUnreadNotifications(supabase, scope),
      notificationBuildingsFor(session.organization.id, locale),
    ]);
    let rows: NotificationRow[] = list.items;
    reachedLimit = rows.length >= LIST_LIMIT;
    // 종에서 `?id=` 로 넘어왔는데 지금 목록(거르기 · 한도) 밖이면 그 한 건을 맨 위에 붙인다 — 내 알림일 때만.
    if (focusId && !rows.some((row) => row.id === focusId)) {
      const one = await getNotificationForUser(supabase, focusId, scope);
      if (one) {
        rows = [one, ...rows];
        focusPrepended = true;
      }
      else focusMissing = true;
    }
    const actorNames = await loadNotificationActorNames(supabase, rows);
    const { views } = buildNotificationViews(rows, {
      locale,
      actorNames,
      buildings,
      checkin: { surface: "admin", canViewCheckin: session.capabilities.includes("checkin.view") },
    });
    items = toAdminNotificationViews(rows, views, { locale, buildings });
    unread = unreadCount;
  } catch (error) {
    console.error("[admin/notifications] load failed", error instanceof Error ? error.message : error);
    loadError = true;
  }

  // 종류 거르기는 화면 줄 종류(`category`)로 — 펼쳐 둘 줄은 종류가 달라도 남긴다.
  const visible = type ? items.filter((item) => item.category === type || item.id === focusId) : items;
  // 거르기 밖인데 `?id=` 때문에 붙은 줄 — 개수(「전체 N」 · 이 종류 안 읽음 N)에 넣지 않는다.
  const focusRow = focusId ? visible.find((item) => item.id === focusId) : undefined;
  const extraId =
    focusRow &&
    (focusPrepended || (type !== null && focusRow.category !== type) || (filter === "unread" && !focusRow.unread))
      ? focusRow.id
      : null;

  const copy: AdminNotificationsCopy = {
    ...page,
    typeLabels: { work: w.tabWork, notice: w.tabNotice, board: w.tabBoard, attendance: w.tabAttendance },
    unreadDot: w.unread,
  };

  return (
    <AdminShell title={page.title}>
      <AdminNotificationsConsole
        copy={copy}
        filter={filter}
        focusId={focusId}
        extraId={extraId}
        focusMissing={focusMissing}
        items={visible}
        limit={reachedLimit ? LIST_LIMIT : null}
        loadError={loadError}
        type={type}
        unreadTotal={unread}
      />
    </AdminShell>
  );
}
