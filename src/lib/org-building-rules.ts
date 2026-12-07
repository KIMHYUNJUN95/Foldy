import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { opsUnitRoomKey, toRoomAxisKey } from "@/lib/ops-room-key";
import { compareRoomLabel, getCanonicalPropertyName } from "@/lib/room-label-normalization";
import { buildActiveRoomCatalog, type RoomCatalogRow } from "@/lib/rooms";
import type { Database } from "@/types/database";

/**
 * 회사마다 건물 · 방 규칙(2026-12-07 — 판매 캘린더 코드에 박혀 있던 우리 회사 규칙을 데이터로 옮김).
 *
 * 도메인 계약: `docs/product/33-calendar-write-features.md` → 「회사별 건물 · 방 규칙」
 *
 * - `properties.exclude_from_urgent_vacant` — 「임박 빈방」 기본 선택에서 뺄 건물
 * - `properties.exclude_from_sales_total` — 매출 합계에서 기본으로 뺄 건물
 * - `rooms.is_large` — 큰방 위쪽 정렬 대상
 *
 * 새 회사는 셋 다 비어 있다(규칙 없음). 읽기에 실패하면(마이그레이션 전 등) **규칙 없음**으로 계속한다 — 화면을
 * 깨뜨리는 것보다 낫다. 건물 이름은 격자 행 키와 같은 정규 이름(`getCanonicalPropertyName`)으로 돌려준다.
 * 보관한(archived) 건물의 표시는 읽지 않는다 — 화면에서 안 보이는 건물의 규칙이 몰래 남지 않게.
 * 0-D 에서 두 건물 칸은 `buildings` 로 옮기고, 규칙 맞추기도 이름이 아니라 건물 id 로 바꾼다(지금은 정규 이름이
 * 고정 별칭 목록으로 접혀 다른 회사에서 두 건물이 한 이름으로 합쳐질 수 있다 — 17c §2-2).
 */
export type OrgBuildingRules = {
  /** 「임박 빈방」에서 뺄 건물(정규 이름). */
  urgentVacantExcluded: string[];
  /** 매출 합계에서 기본으로 뺄 건물(정규 이름). */
  salesTotalExcluded: string[];
  /** 큰방인 `rooms.id`. */
  largeRoomIds: Set<string>;
};

export const EMPTY_ORG_BUILDING_RULES: OrgBuildingRules = {
  largeRoomIds: new Set(),
  salesTotalExcluded: [],
  urgentVacantExcluded: [],
};

export async function readOrgBuildingRules(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<OrgBuildingRules> {
  const [propertiesResult, roomsResult] = await Promise.all([
    supabase
      .from("properties")
      .select("name, exclude_from_urgent_vacant, exclude_from_sales_total")
      .eq("organization_id", organizationId)
      .neq("status", "archived")
      .or("exclude_from_urgent_vacant.eq.true,exclude_from_sales_total.eq.true"),
    supabase.from("rooms").select("id").eq("organization_id", organizationId).eq("is_large", true),
  ]);
  const rules: OrgBuildingRules = { largeRoomIds: new Set(), salesTotalExcluded: [], urgentVacantExcluded: [] };
  if (propertiesResult.error) {
    console.error("[org-building-rules] property rules read failed; using none", propertiesResult.error);
  } else {
    for (const row of propertiesResult.data ?? []) {
      const name = getCanonicalPropertyName(row.name.trim());
      if (row.exclude_from_urgent_vacant) rules.urgentVacantExcluded.push(name);
      if (row.exclude_from_sales_total) rules.salesTotalExcluded.push(name);
    }
  }
  if (roomsResult.error) {
    console.error("[org-building-rules] large room read failed; using none", roomsResult.error);
  } else {
    for (const row of roomsResult.data ?? []) rules.largeRoomIds.add(row.id);
  }
  return rules;
}

/** 설정 화면 「큰방」 한 줄 = 판매 캘린더 한 행. 켜고 끄면 그 행 뒤의 유닛 전부(`roomIds`)를 같이 바꾼다. */
export type LargeRoomRow = { key: string; label: string; roomIds: string[]; isLarge: boolean };

/**
 * `rooms` 행 → 건물(`property_id`)마다 판매 캘린더와 같은 행 목록.
 *
 * - 줄은 캘린더 격자와 같은 기준으로 고른다 — 운영 중 유닛만(`buildActiveRoomCatalog`: 운영 종료 · Beds24 최소숙박 50 이상 ·
 *   객실 단위 제외 빼고, 건물 단위 제외(사노)는 캘린더처럼 보인다).
 * - 줄 키는 격자 행 키(`opsUnitRoomKey`), 그 행에 붙는 유닛은 캘린더처럼 운영 종료 유닛까지 전부(`mapRoomUnits` 와 같음).
 * - 큰방 = 그 행 유닛 중 하나라도 `is_large`(캘린더의 `isLarge` 와 같음).
 */
export function buildLargeRoomRows(
  rows: readonly RoomCatalogRow[],
  largeRoomIds: ReadonlySet<string>,
): Map<string, LargeRoomRow[]> {
  const catalog = buildActiveRoomCatalog([...rows], { includeNonOperationalProperties: true }) ?? [];
  const byKey = new Map<string, LargeRoomRow & { propertyId: string }>();
  for (const item of catalog) {
    const key = toRoomAxisKey(item.propertyName, item.displayRoomLabel);
    if (!byKey.has(key)) {
      byKey.set(key, { isLarge: false, key, label: item.displayRoomLabel, propertyId: item.propertyId, roomIds: [] });
    }
  }
  for (const row of rows) {
    const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
    const key = opsUnitRoomKey({ propertyName: property?.name, roomLabel: row.room_label });
    const entry = key ? byKey.get(key) : undefined;
    if (!entry) continue;
    if (!entry.roomIds.includes(row.id)) entry.roomIds.push(row.id);
    if (largeRoomIds.has(row.id)) entry.isLarge = true;
  }
  const byProperty = new Map<string, LargeRoomRow[]>();
  for (const { propertyId, ...entry } of byKey.values()) {
    const list = byProperty.get(propertyId) ?? [];
    list.push(entry);
    byProperty.set(propertyId, list);
  }
  for (const list of byProperty.values()) list.sort((a, b) => compareRoomLabel(a.label, b.label));
  return byProperty;
}
