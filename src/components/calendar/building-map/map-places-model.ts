// 건물 지도 자리 — 순수 계산(서버 · 클라이언트 공용, 훅 없음). 클라이언트 훅은 `map-places.ts`.
// 서버 컴포넌트(대시보드 홈)는 여기서 가져온다 — 훅 모듈을 서버에서 부르면 `useBuildingCatalog() from the server` 오류(0-D ② 회귀).
import type { BuildingCatalog, BuildingRecord } from "@/lib/buildings/catalog-model";

import type { MapBuilding } from "./building-map";
import { isInShinjukuMap } from "./shinjuku-geo";

/**
 * 건물 지도에 세울 자리 — 회사 건물 카탈로그(`buildings.lat/lng/map_style`, 0-D ②)에서 만든다. 전엔 `property-locations.ts` 상수.
 *
 * - 좌표가 있는 **활성** 건물만 지도에 선다(좌표 없는 건물은 목록에만).
 * - 지도 판은 신주쿠구 한 장뿐이라, 좌표 있는 건물이 **하나라도 판 밖이면 지도를 통째로 숨긴다**(`places` 빈 표) — 반쯤 그려진
 *   지도보다 목록이 낫다(결정 2026-12-07, 문구는 그대로).
 */
export type MapPlace = Pick<MapBuilding, "lat" | "lng" | "floors" | "size" | "area" | "adjoin"> & {
  mapLabel?: string;
  labelNudge?: [number, number];
};

export function buildingMapPlaces(buildings: readonly BuildingRecord[]): Map<string, MapPlace> {
  const located = buildings.filter((b) => b.status === "active" && b.location !== null);
  if (located.some((b) => !isInShinjukuMap(b.location!.lng, b.location!.lat))) return new Map();
  return new Map(
    located.map((b) => [
      b.canonicalName,
      {
        lat: b.location!.lat,
        lng: b.location!.lng,
        floors: b.mapStyle.floors ?? 3,
        size: b.mapStyle.size ?? [1, 1],
        area: b.mapStyle.area,
        adjoin: b.mapStyle.adjoin,
        mapLabel: b.mapStyle.mapLabel,
        labelNudge: b.mapStyle.labelNudge,
      },
    ]),
  );
}

/** `<BuildingMap nudge>` 에 넘길 건물별 이름표 보정(px). */
export function mapLabelNudges(places: ReadonlyMap<string, MapPlace>): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const [id, place] of places) if (place.labelNudge) out[id] = place.labelNudge;
  return out;
}

/** 이름(정식 · 다른 이름 모두) → 지도 자리. 지도가 숨겨지면 늘 `null`. */
export function mapPlaceLookup(catalog: Pick<BuildingCatalog, "all" | "lookup">): (property: string) => MapPlace | null {
  const places = buildingMapPlaces(catalog.all);
  return (property: string) => places.get(catalog.lookup(property)?.canonicalName ?? property) ?? null;
}

/** 건물 지도 카드 · 고르기를 그릴지 — 받은 건물 중 하나라도 지도 자리가 있으면. */
export function hasBuildingMapPlaces(catalog: Pick<BuildingCatalog, "all" | "lookup">, properties: readonly string[]): boolean {
  const placeOf = mapPlaceLookup(catalog);
  return properties.some((property) => placeOf(property) !== null);
}
