import { redirect } from "next/navigation";
import { AdminShell } from "@/components/shell/admin-shell";
import { DashboardHome } from "@/components/admin/dashboard-home";
import { hasAdminWebAccess } from "@/config/capabilities";
import { sessionHasFeature } from "@/config/features";
import { getDictionary } from "@/lib/i18n";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getAdminDashboard } from "@/lib/admin-dashboard";
import { HomeNoticeBands, loadHomeBands } from "@/components/shared/platform-notice-slot";
import { Beds24LiveRefresh } from "@/components/shared/beds24-live-refresh";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { attendanceQueueLiveSources, requestLiveSources, taskLiveSources } from "@/lib/live-sources";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { getDashboardOpsSummary } from "@/lib/ops-revenue-server";
import { getSessionBuildingCatalog, getSessionBuildingNames } from "@/lib/buildings/catalog";
import { buildingOrderOf } from "@/lib/buildings/catalog-model";
import { hasBuildingMapPlaces } from "@/components/calendar/building-map/map-places-model";

// 홈은 예약에서 나온 숫자만 보인다 — 요금 · 차단 신호마다 홈 전체(36쿼리)를 다시 읽지 않는다(2026-10-19).
const LIVE_KINDS = ["reservations"] as const;

// 관리자 운영 콘솔 — 데스크톱 대시보드 홈. 우선순위가 높은 블록을
// 실제 도메인 데이터(청소 / 요청 / 근태 / 공지 / 할 일 /
// 예약)에 연결했다. 참고: docs/product/05-admin-web-ia.md → "Dashboard Home Screen".
export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<{ ym?: string }> }) {
  const [state, session] = await Promise.all([getOnboardingState(), getCurrentAppSession()]);

  if (state.status === "unauthenticated") {
    redirect("/auth/login?next=/admin");
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasAdminWebAccess(session)) {
    redirect("/admin/no-access");
  }

  const locale = session.user.preferredLanguage;
  const bandsPromise = loadHomeBands(session);
  const dictionary = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const localeTag = locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US";
  // 운영 관리자는 시안대로 숫자 줄 + 매출 · 가동률 · 최근 6개월(화이트 리디자인 2026-10-09). 실패해도 홈은 열린다.
  const hasOrg = hasOrganizationContext(session);
  const isOpsAdmin = hasOrg && canAccessOpsAdmin(session);
  // 제목은 인사말 대신 도쿄 오늘 날짜(2026-11-13) — ko 「11월 13일 목요일」 · en 「Thursday, November 13」 · ja 「11月13日(木)」.
  const todayTitle = new Intl.DateTimeFormat(
    localeTag,
    locale === "en"
      ? { weekday: "long", month: "long", day: "numeric", timeZone: "Asia/Tokyo" }
      : { month: "long", day: "numeric", weekday: locale === "ja" ? "short" : "long", timeZone: "Asia/Tokyo" },
  ).format(new Date());
  const { ym } = await searchParams;
  const [data, opsSummary] = await Promise.all([
    getAdminDashboard(session),
    isOpsAdmin
      ? getDashboardOpsSummary(session, ym).catch((error) => {
          console.warn("[admin-dashboard] ops summary failed", error);
          return null;
        })
      : Promise.resolve(null),
  ]);
  const shared = dictionary.admin.shared;
  const buildingCatalog = await getSessionBuildingCatalog(session);
  // 지도 카드 판정은 서버에서(대시보드 홈은 서버 컴포넌트 — 클라이언트 훅을 못 부른다, 0-D ②).
  const hasMapPlaces = hasBuildingMapPlaces(buildingCatalog, data.buildingMap?.buildings.map((b) => b.property) ?? []);

  return (
    <AdminShell
      activeItem="dashboard"
      title={todayTitle}
    >
      {/* 하루 첫 진입 모션(약 1.8초) — 시안 Motion-PC-Entry-PC */}
      {hasOrg ? <Beds24LiveRefresh kinds={LIVE_KINDS} organizationId={session.organization.id} /> : null}
      {/* 오늘 할 일 · 요청 · 근태 확인 카드 — 2026-10-29 */}
      {hasOrg ? (
        <LiveRefresh
          sources={[
            // 할 일 기능이 꺼진 회사(D11)는 할 일 구독을 열지 않는다.
            ...(sessionHasFeature(session, "tasks") ? taskLiveSources(session.organization.id, session.user.id) : []),
            ...requestLiveSources(session.organization.id),
            ...attendanceQueueLiveSources(session.organization.id),
          ]}
        />
      ) : null}
      {/* Foldy 안내 띠(0-G G4) + 지원 접근 요청 띠(G5, 어드민만) — 서버가 첫 그림부터 그려 자리를 잡는다. */}
      <HomeNoticeBands bands={bandsPromise} locale={locale} supportHref="/admin/settings/support-access" />
      <DashboardHome
        collapseLabel={dictionary.admin.notificationsPage.collapse}
        buildingLabels={buildingNames}
        buildingOrder={buildingOrderOf(buildingCatalog)}
        hasMapPlaces={hasMapPlaces}
        c={dictionary.admin.console}
        data={data}
        locale={localeTag}
        mapCopy={{
          mapAria: dictionary.mobile.calendarW.mapAria,
          emptyN: dictionary.mobile.calendarW.mapEmptyN,
          full: dictionary.mobile.calendarW.mapFull,
          roomsN: dictionary.mobile.calendarW.mapRoomsN,
          open: dictionary.mobile.calendarW.mapOpen,
          more: dictionary.mobile.calendarW.mapMore,
          reset: dictionary.mobile.calendarW.mapReset,
          stationShinjuku: dictionary.mobile.calendarW.stationShinjuku,
          stationYotsuya: dictionary.mobile.calendarW.stationYotsuya,
        }}
        ops={
          opsSummary
            ? {
                monthPickerLabels: {
                  nextMonth: shared.dateNextMonth,
                  nextYear: shared.dateNextYear,
                  open: shared.dateSelect,
                  prevMonth: shared.datePrevMonth,
                  prevYear: shared.datePrevYear,
                  thisMonth: shared.dateThisMonth,
                },
                summary: opsSummary,
              }
            : null
        }
      />
    </AdminShell>
  );
}
