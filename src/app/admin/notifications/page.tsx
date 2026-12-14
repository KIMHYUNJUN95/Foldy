import { AdminNotificationsConsole, type AdminNotificationsCopy } from "@/components/admin/notifications/admin-notifications-console";
import { AdminShell } from "@/components/shell/admin-shell";
import { hiddenNotificationSourceTypes } from "@/config/features";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { getDictionary } from "@/lib/i18n";
import { adminFeatureCounts, toAdminNotificationViews, type AdminNotificationView } from "@/lib/notifications/admin-views";
import { loadFollowViews, type FollowView } from "@/lib/notifications/follow-views";
import { incidentIdsOf, loadIncidentSnapshots } from "@/lib/notifications/incident-state";
import { isUrgentView, parseListTab, type IncidentSnapshot, type ListTab } from "@/lib/notifications/urgent";
import { getOrgLocale } from "@/lib/org-locale";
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
// 주소: `?tab=all|urgent|following`(N4, 기본 전체) · `?type=work|notice|board|attendance` · `?id=<알림 id>`(그 줄을 펼쳐 둔다 — 종에서 넘어올 때).
// N4(2026-12-14): 「안 읽음 / 전체」 거르기 대신 탭 「전체 N · 긴급 N · 따라가는 것」(N = 안 읽음) · 오른쪽 칸 「기능별」.
// 문서: docs/product/05-admin-web-ia.md 「알림 화면」 · docs/product/14-notification-design.md 「대시보드 알림 주소」.

const LIST_LIMIT = 100;
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

type SearchParams = { tab?: string; type?: string; id?: string };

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

  const tab: ListTab = parseListTab(params.tab);
  const type = pickType(params.type);
  const focusId = params.id && SAFE_ID.test(params.id) ? params.id : null;

  const scope = {
    userId: session.user.id,
    organizationId: session.organization.id,
    excludeSourceTypes: hiddenNotificationSourceTypes(session),
  };

  let items: AdminNotificationView[] = [];
  let incidents: Record<string, IncidentSnapshot> = {};
  let follows: FollowView[] = [];
  let unread = 0;
  let loadError = false;
  let focusMissing = false;
  let reachedLimit = false;
  let focusPrepended = false;
  // 회사 시간대(`organizations.timezone`) — 줄 시각 · 펼친 전체 시각 · 긴급 시트의 맡은 시각(도쿄 고정 없음, 0-E · 2026-12-14).
  // 목록과 같이 읽는다 — 읽기 실패면 목록 읽기 실패와 같게 오류 화면.
  let timeZone = "";
  try {
    const supabase = await getSupabaseServerClient();
    const [list, unreadCount, buildings, orgLocale] = await Promise.all([
      listNotificationsForUser(supabase, scope, { limit: LIST_LIMIT }),
      countUnreadNotifications(supabase, scope),
      notificationBuildingsFor(session.organization.id, locale),
      getOrgLocale(session.organization.id),
    ]);
    timeZone = orgLocale.timezone;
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
    const [actorNames, snapshots, followRows] = await Promise.all([
      loadNotificationActorNames(supabase, rows),
      loadIncidentSnapshots({ organizationId: session.organization.id, userId: session.user.id, incidentIds: incidentIdsOf(rows) }),
      loadFollowViews({
        organizationId: session.organization.id,
        userId: session.user.id,
        locale,
        catalog: buildings.catalog,
        surface: "admin",
      }),
    ]);
    incidents = snapshots;
    follows = followRows;
    const { views } = buildNotificationViews(rows, {
      locale,
      timeZone,
      actorNames,
      buildings,
      checkin: { surface: "admin", canViewCheckin: session.capabilities.includes("checkin.view") },
    });
    items = toAdminNotificationViews(rows, views, { locale, timeZone, buildings });
    unread = unreadCount;
  } catch (error) {
    console.error("[admin/notifications] load failed", error instanceof Error ? error.message : error);
    loadError = true;
  }

  // 탭 개수(안 읽음) · 기능별 칸은 종류 거르기 전 전체 목록에서 센다. `?id=` 때문에 목록 밖에서 붙인 한 줄은 세지 않는다.
  const counted = focusPrepended && focusId ? items.filter((item) => item.id !== focusId) : items;
  const tabCounts = {
    all: counted.filter((item) => item.unread).length,
    urgent: counted.filter((item) => item.unread && isUrgentView(item)).length,
  };
  const features = adminFeatureCounts(counted);
  // 종류 거르기는 화면 줄 종류(`category`)로 — 펼쳐 둘 줄은 종류가 달라도 남긴다. 긴급 탭은 급한 알림 줄만.
  const visible = items.filter(
    (item) =>
      item.id === focusId ||
      ((!type || item.category === type) && (tab !== "urgent" || isUrgentView(item))),
  );

  const copy: AdminNotificationsCopy = {
    ...page,
    typeLabels: { work: w.tabWork, notice: w.tabNotice, board: w.tabBoard, attendance: w.tabAttendance },
    unreadDot: w.unread,
  };

  return (
    <AdminShell title={page.title}>
      <AdminNotificationsConsole
        copy={copy}
        features={features}
        follows={follows}
        incidents={incidents}
        n4={w.n4}
        tab={tab}
        tabCounts={tabCounts}
        timeZone={timeZone}
        viewerName={session.user.name ?? ""}
        focusId={focusId}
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
