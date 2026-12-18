import { hasAdminWebAccess } from "@/config/capabilities";
import { DashboardBuildingMap } from "@/components/admin/dashboard-building-map";
import { buildingMapCopy, pickMapCardCopy } from "@/components/admin/building-map-copy";
import { buildingMapPlaces, hasBuildingMapPlaces } from "@/components/calendar/building-map/map-places-model";
import { buildDashboardBuildingMap, fetchBuildingMapSource } from "@/lib/admin-building-map";
import type { BuildingCatalog } from "@/lib/buildings/catalog-model";
import { getCleaningOperatingDateKey, getCleaningSessionsForDate } from "@/lib/cleaning";
import { getDictionary } from "@/lib/i18n";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";

type Props = {
  session: AppSession;
  catalog: BuildingCatalog;
  buildingLabels: Record<string, string>;
};

// 예약 원본과 정비 배정은 PC 대시보드와 같은 권한을 확인한 뒤에만 읽는다.
export async function HomeBuildingMap({ session, catalog, buildingLabels }: Props) {
  if (!hasOrganizationContext(session) || !hasAdminWebAccess(session)) return null;
  if (!buildingMapPlaces(catalog.all).size) return null;

  const today = getCleaningOperatingDateKey();
  let data;
  try {
    const [source, sessions] = await Promise.all([
      fetchBuildingMapSource(session, today),
      getCleaningSessionsForDate(session, today),
    ]);
    data = buildDashboardBuildingMap(source, sessions, today, buildingLabels, catalog);
  } catch {
    // 지도 조회가 실패해도 출퇴근과 다른 홈 업무는 계속 사용할 수 있어야 한다.
    console.warn("[mobile-home] building map unavailable");
    return null;
  }
  if (!hasBuildingMapPlaces(catalog, data.buildings.map((b) => b.property))) return null;
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const c = dictionary.admin.console;
  return (
    <section className="hm__blk hm__blk--map" aria-label={c.dhMapTitle}>
      <h2 className="hm__sectt">{c.dhMapTitle}</h2>
      <DashboardBuildingMap
        mobile
        data={data}
        locale={locale}
        c={pickMapCardCopy(c)}
        mapCopy={buildingMapCopy(dictionary.mobile.calendarW)}
      />
    </section>
  );
}
