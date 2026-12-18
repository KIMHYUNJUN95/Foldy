import { navTerms } from "@/lib/navigation-terms";
import { redirect } from "next/navigation";

import { ActivityLogMobile } from "@/components/mobile/activity-log/activity-log-mobile";
import { MobileShell } from "@/components/shell/mobile-shell";
import { listActivityLogs, loadActivityPeople } from "@/lib/activity-log-query";
import { filtersFromSearchParams } from "@/lib/activity-log-ui";
import { getDictionary, getLocalizedText } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { canViewOpsCalendar } from "@/lib/ops-admin";
import { getOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

// 모바일 · 로그(활동 기록) — 폰 목록 · 폴드 표 · 태블릿 목록|자세히. 보기 권한 `activity_log.view` 는 서버가 확인한다
// (조회 함수도 다시 확인). 거르기는 주소에서 읽는다(PC 와 같은 키). docs/product/57-activity-log.md §9.
export default async function MobileActivityLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session, params] = await Promise.all([getOnboardingState(), getCurrentAppSession(), searchParams]);

  if (state.status === "unauthenticated") {
    redirect("/auth/login?next=/mobile/activity-log");
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const title = getLocalizedText(navTerms.mobile.activityLog, locale);

  if (!session.capabilities.includes("activity_log.view")) {
    const navBadges = await navBadgesPromise;
    return (
      <MobileShell activeItem="activity-log" badges={navBadges} title={title}>
        <p className="px-4 py-16 text-center text-[15px] text-muted-foreground" role="alert">
          {dictionary.activityLog.forbidden}
        </p>
      </MobileShell>
    );
  }

  const filters = filtersFromSearchParams(params);
  const [list, people, orgLocale, navBadges] = await Promise.all([
    listActivityLogs(session, filters).catch(() => ({ ok: false as const, reason: "error" as const })),
    loadActivityPeople(session).catch(() => []),
    getOrgLocale(session.organization.id).catch(() => null),
    navBadgesPromise,
  ]);
  // 회사 시간대를 못 읽으면 목록을 그리지 않는다(조용히 도쿄로 떨어지지 않음). "UTC" 는 빈 화면용 자리값.
  const timeZone = orgLocale?.timezone ?? "UTC";

  return (
    <MobileShell activeItem="activity-log" badges={navBadges} title={title} wide>
      <ActivityLogMobile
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
        timeZone={timeZone}
        today={zonedToday(timeZone)}
        userId={session.user.id}
      />
    </MobileShell>
  );
}
