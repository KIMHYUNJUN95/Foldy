"use client";

import { createContext, useCallback, useContext, useMemo } from "react";

import {
  EMPTY_BUILDING_CATALOG,
  EMPTY_BUILDING_NAMES,
  buildingNamesFor,
  buildingOrderOf,
  indexBuildingCatalog,
  type BuildingCatalog,
  type BuildingNames,
  type ClientBuildingCatalog,
} from "@/lib/buildings/catalog-model";
import type { Locale } from "@/lib/i18n";
import { localizeBuildingName, localizeRoomPlaceLabel } from "@/lib/room-label-normalization";

/**
 * 회사 건물 카탈로그 — 클라이언트 컴포넌트용(0-D ②, 2026-12-07. 전엔 사전 `cleaning.buildingLabels`).
 *
 * 예약 · 요금 · 청소 데이터는 건물을 기준 이름(`canonical_name`)으로 들고 다닌다. 키 · 필터 · 주소에는 그 이름을 그대로 쓰고,
 * **화면에 그릴 때만** `useBuildingName()` 으로 바꾼다. `/admin` · `/mobile` 레이아웃이 `getClientBuildingCatalog(orgId)` 를
 * 한 번 내려 준다. 공급자 밖 · 빈 회사에서는 이름을 그대로 돌려준다.
 */
type BuildingCatalogContextValue = { catalog: BuildingCatalog; names: BuildingNames };

const BuildingCatalogContext = createContext<BuildingCatalogContextValue | null>(null);

export function BuildingNamesProvider({
  catalog,
  locale,
  children,
}: {
  catalog: ClientBuildingCatalog;
  locale: Locale;
  children: React.ReactNode;
}) {
  const value = useMemo<BuildingCatalogContextValue>(() => {
    const indexed = indexBuildingCatalog(catalog.buildings);
    return { catalog: indexed, names: buildingNamesFor(indexed.all, locale) };
  }, [catalog, locale]);
  return <BuildingCatalogContext.Provider value={value}>{children}</BuildingCatalogContext.Provider>;
}

/** 회사 건물 카탈로그(찾기 · 목록). 공급자 밖이면 빈 카탈로그. */
export function useBuildingCatalog(): BuildingCatalog {
  return useContext(BuildingCatalogContext)?.catalog ?? EMPTY_BUILDING_CATALOG;
}

/** 보는 사람 언어 건물 이름 표 — `localizeBuildingName(raw, names)` 등 동기 함수에 그대로 넘긴다. */
export function useBuildingLabels(): BuildingNames {
  return useContext(BuildingCatalogContext)?.names ?? EMPTY_BUILDING_NAMES;
}

/** 활성 건물 기준 이름, 캘린더 순서(`sort_order`). 보관 건물은 빠진다. */
export function useBuildingOrder(): string[] {
  const catalog = useBuildingCatalog();
  return useMemo(() => buildingOrderOf(catalog), [catalog]);
}

export function useBuildingName(): (rawPropertyName: string) => string {
  const names = useBuildingLabels();
  return useCallback((rawPropertyName: string) => (rawPropertyName ? localizeBuildingName(rawPropertyName, names) : rawPropertyName), [names]);
}

/** 「건물 객실」 한 덩어리 라벨(`<건물> 201` · 독채는 이름 하나)의 건물 부분만 바꾼다. */
export function useRoomPlaceLabel(): (label: string) => string {
  const names = useBuildingLabels();
  return useCallback((label: string) => (label ? localizeRoomPlaceLabel(label, names) : label), [names]);
}
