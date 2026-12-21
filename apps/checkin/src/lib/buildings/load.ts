import "server-only";

import type { CheckinServiceClient } from "../supabase/service";

import { BUILDING_COLUMNS, toCheckinBuilding, type CheckinBuilding } from "./model";

// `public.buildings` 읽기 — 항상 회사 id 로 좁힌다(서비스 키는 RLS 를 지나치므로 여기서 직접 건다).
// 읽기에 실패하면 던진다 — 대신 쓸 건물 표는 없다(부르는 쪽의 오류 경로로 닫힌다).

const CACHE_MS = 60_000;
const PAGE = 1000;
const IN_CHUNK = 200;

const cache = new Map<string, { at: number; buildings: CheckinBuilding[] }>();

/** 한 회사의 건물 전부(보관 포함, 순서대로) — 캐시 없이 지금 값. 출입 번호를 내보내는 곳은 이쪽을 쓴다(열쇠 보관함을 끄면 바로 닫히게). */
export async function readOrgBuildings(db: CheckinServiceClient, organizationId: string): Promise<CheckinBuilding[]> {
  const { data, error } = await db
    .schema("public")
    .from("buildings")
    .select(BUILDING_COLUMNS)
    .eq("organization_id", organizationId)
    .order("sort_order");
  if (error) throw new Error(`buildings 읽기 실패: ${error.message}`);
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(toCheckinBuilding);
}

/** 같은 목록을 서버 인스턴스 안에서 60초 동안 다시 읽지 않는다 — 화면의 건물 이름처럼 조금 늦어도 되는 곳만. */
export async function loadOrgBuildings(db: CheckinServiceClient, organizationId: string, now: number = Date.now()): Promise<CheckinBuilding[]> {
  const hit = cache.get(organizationId);
  if (hit && now - hit.at < CACHE_MS) return hit.buildings;
  const buildings = await readOrgBuildings(db, organizationId);
  cache.set(organizationId, { at: now, buildings });
  return buildings;
}

/** 여러 회사의 건물을 회사별로(동기화용 — 캐시 없이 매번 읽는다). 건물이 없는 회사는 빈 목록. */
export async function readBuildingsByOrg(db: CheckinServiceClient, organizationIds: readonly string[]): Promise<Map<string, CheckinBuilding[]>> {
  const byOrg = new Map<string, CheckinBuilding[]>(organizationIds.map((id) => [id, []]));
  const ids = [...byOrg.keys()];
  for (let start = 0; start < ids.length; start += IN_CHUNK) {
    const part = ids.slice(start, start + IN_CHUNK);
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await db
        .schema("public")
        .from("buildings")
        .select(BUILDING_COLUMNS)
        .in("organization_id", part)
        .order("id")
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(`buildings 읽기 실패: ${error.message}`);
      for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
        const building = toCheckinBuilding(row);
        byOrg.get(building.organizationId)?.push(building);
      }
      if (!data || data.length < PAGE) break;
    }
  }
  return byOrg;
}

export function clearBuildingCache() {
  cache.clear();
}
