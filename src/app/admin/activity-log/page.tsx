import { navTerms } from "@/lib/navigation-terms";
import { ActivityLogConsole } from "@/components/admin/activity-log/activity-log-console";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { AdminShell } from "@/components/shell/admin-shell";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { listActivityLogs, loadActivityPeople } from "@/lib/activity-log-query";
import { filtersFromSearchParams } from "@/lib/activity-log-ui";
import { getDictionary, getLocalizedText } from "@/lib/i18n";
import { canViewOpsCalendar } from "@/lib/ops-admin";
import { getOrgLocale } from "@/lib/org-locale";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

// Admin · 로그(활동 기록) — 누가 · 언제 · 무엇을 바꿨는지(직원 + 시스템). 보기 권한 `activity_log.view` 는 서버가 확인한다.
// 거르기는 주소에서 읽어 첫 페이지를 서버가 그리고, 다음 페이지는 키셋 「더 보기」로 받는다. docs/product/57-activity-log.md §9.
export default async function AdminActivityLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([
    requireAdminPageSession({ nextPath: "/admin/activity-log" }),
    searchParams,
  ]);
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const title = getLocalizedText(navTerms.admin.activityLog, locale);

  if (!session.capabilities.includes("activity_log.view")) {
    return (
      <AdminShell activeItem="activity-log" title={title}>
        <AdminNoAccess body={dictionary.admin.shared.noAccessBody} title={dictionary.admin.shared.noAccessTitle} />
      </AdminShell>
    );
  }

  const filters = filtersFromSearchParams(params);
  const [list, people, orgLocale] = await Promise.all([
    listActivityLogs(session, filters).catch(() => ({ ok: false as const, reason: "error" as const })),
    loadActivityPeople(session).catch(() => []),
    getOrgLocale(session.organization.id).catch(() => null),
  ]);

  return (
    <AdminShell activeItem="activity-log" title={title}>
      <ActivityLogConsole
        buildingLabels={buildingNames}
        currencyCode={orgLocale?.currencyCode ?? null}
        filters={filters}
        initialCursor={list.ok ? list.nextCursor : null}
        initialRows={list.ok ? list.rows : []}
        loadFailed={!list.ok || !orgLocale}
        locale={locale}
        people={people}
        salesCalendar={canViewOpsCalendar(session)}
        statusLabels={dictionary.admin.reservationStatusLabels}
        // 회사 시간대를 못 읽으면 목록을 그리지 않는다(조용히 도쿄로 떨어지지 않음 — org-locale 원칙 1). "UTC" 는 빈 화면용 자리값.
        timeZone={orgLocale?.timezone ?? "UTC"}
        userId={session.user.id}
      />
    </AdminShell>
  );
}
