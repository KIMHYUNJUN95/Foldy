// 테스트용 건물 카탈로그(0-D ②) — 시드에 얼린 고객 1번 건물(scripts/dev/buildings-seed-data.ts)로 만든다.
// 지운 코드 상수(CALENDAR_BUILDING_ORDER · CANONICAL_TO_BUILDING_KEY · 사전 buildingLabels)를 쓰던 테스트가 이걸 쓴다.
import { buildLegacyBuildingSeedRows, type BuildingSeedRow } from "../../../../scripts/dev/buildings-seed-data";
import {
  buildingNameSetsOf,
  buildingNamesFor,
  buildingOrderOf,
  buildingRowToRecord,
  indexBuildingCatalog,
  toClientBuildingCatalog,
  type BuildingCatalog,
  type BuildingNames,
  type BuildingRecord,
  type BuildingRow,
} from "@/lib/buildings/catalog-model";
import type { Locale } from "@/lib/i18n";

export function seedRowToBuildingRow(seed: BuildingSeedRow, organizationId = "org-test"): BuildingRow {
  return {
    ...seed,
    id: `seed-${organizationId}-${seed.building_key}`,
    organization_id: organizationId,
    guest_link_id: seed.building_key,
    whole_unit: false,
    room_label_aliases: {},
    extra_names: {},
    timezone: null,
    country_code: null,
    property_client_id: null,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };
}

export const TEST_BUILDING_RECORDS: readonly BuildingRecord[] = buildLegacyBuildingSeedRows()
  .map((row) => seedRowToBuildingRow(row))
  .map(buildingRowToRecord);

export const TEST_BUILDING_CATALOG: BuildingCatalog = indexBuildingCatalog(TEST_BUILDING_RECORDS);

export const TEST_CLIENT_BUILDING_CATALOG = toClientBuildingCatalog(TEST_BUILDING_CATALOG);

/** 캘린더 순서(활성 건물 기준 이름) — 예전 `CALENDAR_BUILDING_ORDER`. */
export const TEST_BUILDING_ORDER: readonly string[] = buildingOrderOf(TEST_BUILDING_CATALOG);

/** 기준 이름 → 건물 키 — 예전 `CANONICAL_TO_BUILDING_KEY`. */
export const TEST_CANONICAL_TO_KEY: Readonly<Record<string, string>> = Object.fromEntries(
  TEST_BUILDING_CATALOG.all.map((b) => [b.canonicalName, b.key]),
);

export const TEST_BUILDING_NAME_SETS = buildingNameSetsOf(TEST_BUILDING_CATALOG);

export function testBuildingNames(locale: Locale): BuildingNames {
  return buildingNamesFor(TEST_BUILDING_CATALOG.all, locale);
}

/**
 * `vi.mock("@/lib/buildings/catalog", …)` 용 가짜 모듈 — 실제 로더는 서비스 클라이언트 + `unstable_cache` 라 테스트에서 못 돈다.
 * `catalogs` 에 조직 id → 카탈로그를 주면 그 회사만 그 건물을 본다(회사 섞임 시험). 주지 않으면 모든 회사가 시드 카탈로그.
 */
export function buildingCatalogModuleMock(catalogs?: Readonly<Record<string, BuildingCatalog>>) {
  const empty = indexBuildingCatalog([]);
  const of = (organizationId: string | null | undefined): BuildingCatalog => {
    if (!organizationId) return empty;
    if (!catalogs) return TEST_BUILDING_CATALOG;
    return catalogs[organizationId] ?? empty;
  };
  const sessionOrg = (session: { organization: { id: string } }) => session.organization.id;
  return {
    buildingCatalogTag: (organizationId: string) => `buildings:${organizationId}`,
    getBuildingCatalog: async (organizationId: string) => of(organizationId),
    getOrgBuildingCatalog: async (organizationId: string | null | undefined) => of(organizationId),
    getOrgBuildingNames: async (organizationId: string | null | undefined, locale: Locale) => buildingNamesFor(of(organizationId).all, locale),
    getOrgBuildingNameSets: async (organizationId: string | null | undefined) => buildingNameSetsOf(of(organizationId)),
    getClientBuildingCatalog: async (organizationId: string) => toClientBuildingCatalog(of(organizationId)),
    getSessionBuildingCatalog: async (session: { organization: { id: string } }) => of(sessionOrg(session)),
    getBuildingNames: async (organizationId: string, locale: Locale) => buildingNamesFor(of(organizationId).all, locale),
    getSessionBuildingNames: async (session: { organization: { id: string } }, locale: Locale) =>
      buildingNamesFor(of(sessionOrg(session)).all, locale),
    notificationBuildingsFor: async (organizationId: string | null | undefined, locale: Locale) => {
      const catalog = of(organizationId);
      return { catalog, names: buildingNamesFor(catalog.all, locale) };
    },
    revalidateBuildingCatalog: () => undefined,
    toClientBuildingCatalog,
  };
}
