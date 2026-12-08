"use client";

import { useMemo } from "react";

import { useBuildingCatalog } from "@/components/shared/building-names";

import { buildingMapPlaces, mapLabelNudges, mapPlaceLookup, type MapPlace } from "./map-places-model";

export { buildingMapPlaces, hasBuildingMapPlaces, mapLabelNudges, mapPlaceLookup, type MapPlace } from "./map-places-model";

/** 클라이언트 전용 — 회사 카탈로그(공급자)로 만든 지도 자리. 서버 컴포넌트는 `map-places-model.ts` 를 쓴다. */
export function useBuildingMapPlaces(): {
  placeOf: (property: string) => MapPlace | null;
  nudges: Record<string, [number, number]>;
} {
  const catalog = useBuildingCatalog();
  return useMemo(() => {
    const placeOf = mapPlaceLookup(catalog);
    const nudges = mapLabelNudges(buildingMapPlaces(catalog.all));
    return { placeOf, nudges };
  }, [catalog]);
}
