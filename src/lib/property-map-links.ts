import type { BuildingRecord } from "@/lib/buildings/catalog-model";
import type { Locale } from "@/lib/i18n";

export type PropertyAccessInfo = {
  labelKey:
    | "doorPassword"
    | "keyBox"
    | "keyBoxPassword"
    | "linenStorageEntrancePassword"
    | "roomPassword"
    | "storage"
    | "storagePassword";
  code: string;
  prefixKey?: "floor1";
  noteKey?: "allRoomsSame";
};

export type PropertyRoomCode = {
  roomLabel: string;
  code: string;
};

export type PropertyMapMeta = {
  canonicalName: string;
  kind: "hotel" | "house";
  address: {
    ko: string;
    ja: string;
    en: string;
  };
  googleMapsUrl: string;
  note?: string;
  sharedAccess: PropertyAccessInfo[];
  roomAccess?: PropertyRoomCode[];
  /**
   * 저장된 줄의 `updated_at` — 저장할 때 「내가 본 버전」으로 다시 보낸다(2026-11-12, 두 사람이 동시에 고칠 때 덮어쓰기 방지).
   * `null` · 없음 = 아직 저장된 줄이 없고 코드 기본값을 보고 있다.
   */
  updatedAt?: string | null;
};

/**
 * 건물 운영 정보의 바탕 — 회사 건물 카탈로그 한 줄(0-D ②, 2026-12-07).
 *
 * 전엔 이 파일에 우리 회사 건물 9개의 주소 · 지도 링크 · **출입 번호**가 코드 기본값으로 박혀 있었다. 제품(여러 회사)에선
 * 코드에 회사 값을 둘 수 없어 지웠다 — 주소 · 링크는 `buildings`, 출입 번호는 `property_operation_infos` 저장 값에서만 온다.
 * 빈 회사 · 저장 전 건물은 출입 번호가 비어 있다.
 */
export function propertyMapMetaBase(
  building: Pick<BuildingRecord, "canonicalName" | "kind" | "address" | "mapUrl">,
): PropertyMapMeta {
  const address = {
    ko: building.address.ko ?? building.address.ja ?? building.address.en ?? "",
    ja: building.address.ja ?? building.address.ko ?? building.address.en ?? "",
    en: building.address.en ?? building.address.ko ?? building.address.ja ?? "",
  };
  const query = building.address.en ?? building.address.ja ?? building.address.ko;
  return {
    address,
    canonicalName: building.canonicalName,
    googleMapsUrl:
      building.mapUrl ?? (query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : ""),
    kind: building.kind,
    roomAccess: [],
    sharedAccess: [],
  };
}

export function getPropertyAddress(meta: PropertyMapMeta, locale: Locale) {
  return meta.address[locale] ?? meta.address.ko;
}
