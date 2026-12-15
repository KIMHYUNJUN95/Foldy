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
