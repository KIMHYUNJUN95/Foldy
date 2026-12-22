import "server-only";

import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

/** 방 → 그 방의 건물(회사 것인지 같이 확인). 없으면 null. 지식베이스 · 비밀번호 저장소가 같이 쓴다. */
export async function roomBuildingOf(service: Service, organizationId: string, roomId: string): Promise<{ buildingId: string | null } | null> {
  const room = await service.from("rooms").select("id, property_id").eq("organization_id", organizationId).eq("id", roomId).maybeSingle();
  if (room.error) throw new Error(`room read failed: ${room.error.code ?? "unknown"}`);
  if (!room.data) return null;
  const property = await service
    .from("properties")
    .select("building_id")
    .eq("organization_id", organizationId)
    .eq("id", room.data.property_id)
    .maybeSingle();
  if (property.error) throw new Error(`property read failed: ${property.error.code ?? "unknown"}`);
  return { buildingId: property.data?.building_id ?? null };
}

/** 방 여러 개 → 건물(회사 것만). 건물이 없는 방은 빠진다. */
export async function roomBuildings(service: Service, organizationId: string, roomIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (roomIds.length === 0) return out;
  const properties = await service.from("properties").select("id, building_id").eq("organization_id", organizationId);
  if (properties.error) throw new Error(`properties read failed: ${properties.error.code ?? "unknown"}`);
  const buildingOf = new Map((properties.data ?? []).map((row) => [row.id, row.building_id]));
  for (let at = 0; at < roomIds.length; at += 200) {
    const rooms = await service.from("rooms").select("id, property_id").eq("organization_id", organizationId).in("id", roomIds.slice(at, at + 200));
    if (rooms.error) throw new Error(`rooms read failed: ${rooms.error.code ?? "unknown"}`);
    for (const room of rooms.data ?? []) {
      const buildingId = buildingOf.get(room.property_id);
      if (buildingId) out.set(room.id, buildingId);
    }
  }
  return out;
}
