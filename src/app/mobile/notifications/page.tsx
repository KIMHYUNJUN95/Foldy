import { redirect } from "next/navigation";
import { NotificationList } from "@/components/notifications/notification-list";
import { hiddenNotificationSourceTypes } from "@/config/features";
import { SplitList } from "@/components/shell/split-list";
import { MobileShell } from "@/components/shell/mobile-shell";
import { getDictionary } from "@/lib/i18n";
import { buildNotificationViews, loadNotificationActorNames } from "@/lib/notifications/brief";
import { listNotificationsPage } from "@/lib/notifications/queries";
import { getOnboardingState } from "@/lib/onboarding";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { loadFollowViews } from "@/lib/notifications/follow-views";
import { incidentIdsOf, loadIncidentSnapshots } from "@/lib/notifications/incident-state";
import { getOrgLocale } from "@/lib/org-locale";

export default async function MobileNotificationsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session] = await Promise.all([
    getOnboardingState(),
    getCurrentAppSession(),
  ]);

  if (state.status === "unauthenticated") {
    redirect("/auth/login?next=/mobile/notifications");
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const copy = dictionary.mobile.notifications;
  const supabase = await getSupabaseServerClient();

  const scope = { organizationId: session.organization.id, userId: session.user.id };
  // 건물과 회사 시간대는 알림 목록을 기다리지 않는다. 목록과 건물별 후속 읽기도 따로 시작한다.
  const [feed, following, orgLocale, navBadges] = await Promise.all([
    listNotificationsPage(supabase, {
      ...scope,
      excludeSourceTypes: hiddenNotificationSourceTypes(session),
    }).then(async ({ items, schemaUnavailable, nextCursor }) => {
      const [actorNames, incidents] = await Promise.all([
        loadNotificationActorNames(supabase, items),
        loadIncidentSnapshots({ ...scope, incidentIds: incidentIdsOf(items) }),
      ]);
      return { items, schemaUnavailable, nextCursor, actorNames, incidents };
    }),
    notificationBuildingsFor(session.organization.id, locale).then(async (buildings) => ({
      buildings,
      follows: await loadFollowViews({ ...scope, locale, catalog: buildings.catalog, surface: "mobile" }),
    })),
    getOrgLocale(session.organization.id),
    navBadgesPromise,
  ]);
  const { items, schemaUnavailable, nextCursor, actorNames, incidents } = feed;
  const { buildings, follows } = following;
  const { views, todayKey } = buildNotificationViews(items, {
    locale,
    // 줄 시각 · 오늘/어제 묶음도 회사 시간대(2026-12-14 — 예전엔 도쿄 고정).
    timeZone: orgLocale.timezone,
    actorNames,
    buildings,
    checkin: { surface: "mobile", canViewCheckin: session.capabilities.includes("checkin.view") },
  });

  return (
    // 넓은 화면(2026-10-05 · 화이트 리디자인 2026-10-15): 폴드는 가운데 540px 한 줄, 태블릿 가로는 왼쪽 알림 목록 · 오른쪽 그 알림의 상세 칸(`SplitList`).
    <MobileShell badges={navBadges} split title={copy.title}>
      <div>
        {schemaUnavailable ? (
          <>
            <div className="space-y-1 mb-4">
              <h1 className="text-[24px] font-bold tracking-[-0.02em] text-foreground">
                {copy.title}
              </h1>
              <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
            </div>
            <section className="rounded-[20px] bg-muted/30 px-5 py-6">
              <h2 className="text-sm font-semibold text-foreground">{copy.unavailableTitle}</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {copy.unavailableBody}
              </p>
            </section>
          </>
        ) : (
          <SplitList detail="notifications">
          <NotificationList
            copy={{ ...copy.w, title: copy.title }}
            follows={follows}
            incidents={incidents}
            items={views}
            nextCursor={nextCursor}
            settingsHref="/mobile/settings/notifications"
            todayKey={todayKey}
            viewerName={session.user.name}
            timeZone={orgLocale.timezone}
          />
          </SplitList>
        )}
      </div>
    </MobileShell>
  );
}
