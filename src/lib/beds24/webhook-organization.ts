import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/**
 * Beds24 예약 한 건이 **어느 조직의 것인지**는 우리 DB 매핑(건물·객실 → 조직)이 정한다.
 *
 * 외부 페이로드의 조직 id 는 쓰지 않는다 — 웹훅 본문은 밖에서 오는 값이라, 그걸 믿으면 다른
 * 조직 표에 예약을 써 넣을 수 있다. 매핑이 없을 때(처음 보는 건물)만 서버가 정한 기본값
 * (세션 조직 · 기본 회사 `PLATFORM_HOME_ORGANIZATION_ID` · 연결 회사)으로 떨어진다.
 *
 * - 매핑에 기본값 조직이 있으면 기본값(세션 조직이 그 건물을 가진 경우 그대로).
 * - 매핑이 정확히 한 조직이면 그 조직.
 * - 매핑이 없거나 여러 조직으로 갈리면 기본값.
 *
 * `pinned`(연결 주소 `/api/beds24/webhook/[integrationId]`, PMS 0-C-2a): 기본값 = 연결 줄의 회사이고 **그 회사만** 고른다.
 * (ii) 매핑에 그 회사가 있거나 (i) 매핑이 없고 숙소 번호가 연결이 본 숙소(`metadata.property_ids`)일 때만. 그 밖은 null(쓰지 않음) —
 * 다른 회사 표에 쓰지도, 아직 매핑 없는 다른 회사 숙소 번호를 자동 생성으로 선점하지도 못하게.
 * 방 번호도 본다(`roomOrganizationIds`): 그 방 번호가 다른 회사 방으로 이미 있으면 null — 같은 방 번호를 다른 회사에 복제하지 못하게.
 */
export type WebhookOrganizationPin = { propertyIds: readonly string[] };

export function pickWebhookOrganizationId(args: {
  mappedOrganizationIds: readonly string[];
  fallbackOrganizationId: string | null;
  pinned?: { propertyIds: readonly string[]; externalPropertyId: string | null; roomOrganizationIds?: readonly string[] };
}): string | null {
  const mapped = [...new Set(args.mappedOrganizationIds.filter(Boolean))];
  const fallback = args.fallbackOrganizationId?.trim() || null;
  if (!args.pinned && fallback && mapped.includes(fallback)) return fallback;
  if (args.pinned) {
    if (fallback && args.pinned.roomOrganizationIds?.some((id) => id && id !== fallback)) return null;
    if (fallback && mapped.includes(fallback)) return fallback;
    if (mapped.length > 0) return null;
    const propertyId = args.pinned.externalPropertyId?.trim();
    return propertyId && args.pinned.propertyIds.includes(propertyId) ? fallback : null;
  }
  if (mapped.length === 1) return mapped[0];
  return fallback;
}

/** Beds24 객실 id → 그 방을 가진 조직들(연결 주소 전용). 읽기 실패는 던진다 — 모르면 받지 않게(부르는 쪽이 null 처리). */
export async function readRoomOrganizationIds(
  supabase: SupabaseClient<Database>,
  externalRoomId: string | null,
): Promise<string[]> {
  if (!externalRoomId) return [];
  const result = await supabase
    .from("rooms")
    .select("organization_id")
    .eq("external_provider", "beds24")
    .eq("external_room_id", externalRoomId);
  if (result.error) throw new Error("room_mapping_read_failed");
  return ((result.data ?? []) as Array<{ organization_id: string }>).map((row) => row.organization_id);
}

/**
 * Beds24 건물 id → 조직, 없으면 Beds24 객실 id → 조직.
 * 기본: 읽기 실패는 「매핑 없음」과 같다(예약 처리 — 기본값으로 떨어진다).
 * `strict`: 읽기 실패를 던진다 — 손님 메시지 받기 · 보정 조회는 「매핑 없음」(넣지 않음)과 「못 읽음」(다음에 다시)을 나눠야 한다.
 */
export async function readMappedOrganizationIds(
  supabase: SupabaseClient<Database>,
  ids: { externalPropertyId: string | null; externalRoomId: string | null },
  options: { strict?: boolean } = {},
): Promise<string[]> {
  if (ids.externalPropertyId) {
    const result = await supabase
      .from("properties")
      .select("organization_id")
      .eq("external_provider", "beds24")
      .eq("external_property_id", ids.externalPropertyId);
    if (result.error && options.strict) throw new Error(`property mapping read failed: ${result.error.message}`);
    const orgIds = ((result.data ?? []) as Array<{ organization_id: string }>).map((row) => row.organization_id);
    if (!result.error && orgIds.length > 0) return orgIds;
  }
  if (ids.externalRoomId) {
    const result = await supabase
      .from("rooms")
      .select("organization_id")
      .eq("external_provider", "beds24")
      .eq("external_room_id", ids.externalRoomId);
    if (result.error && options.strict) throw new Error(`room mapping read failed: ${result.error.message}`);
    if (!result.error) {
      return ((result.data ?? []) as Array<{ organization_id: string }>).map((row) => row.organization_id);
    }
  }
  return [];
}
