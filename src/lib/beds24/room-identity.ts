/**
 * 이미 있는 방에 덮어쓸 값. **가격 소스를 모르면(`undefined`) 그 칸을 아예 빼서** 저장된 링크를
 * 지키고, 아는 경우(`null` 포함)에만 갱신한다 — `room-sync.ts` 의 `upsertRoom` · `priceSourceRoomId` 참고.
 */
export function buildRoomIdentityUpdate(
  shared: {
    organization_id: string;
    property_id: string;
    external_provider: "beds24";
    external_room_id: string | null;
  },
  priceSourceRoomId: string | null | undefined,
) {
  return {
    organization_id: shared.organization_id,
    property_id: shared.property_id,
    external_provider: shared.external_provider,
    external_room_id: shared.external_room_id,
    ...(priceSourceRoomId === undefined ? {} : { external_price_source_room_id: priceSourceRoomId }),
  };
}

/**
 * **새 방**을 넣을 때의 값. 최소숙박은 비우고(`null`) 상태는 `active` 로 둔다 (2026-12-01).
 *
 * `/properties` 의 minStay 는 방의 기본값(보통 1)이라 활성/비활성을 가를 수 없다 — 그 값으로 넣으면 은퇴 유닛이
 * 1박 · active 로 생긴다. 최소숙박 · 상태의 주인은 캘린더(`inventory-sync.ts`)이고, 방 마스터 동기화는 새 방을
 * 넣은 뒤 그 건물의 캘린더 동기화를 한 번 돌려 채운다(`room-sync.ts`). 값을 모르는 방은 숨기지 않는다(active).
 */
export function buildNewRoomInsert(
  shared: {
    organization_id: string;
    property_id: string;
    external_provider: "beds24";
    external_room_id: string | null;
  },
  roomLabel: string,
  priceSourceRoomId: string | null | undefined,
) {
  return {
    organization_id: shared.organization_id,
    property_id: shared.property_id,
    external_provider: shared.external_provider,
    external_room_id: shared.external_room_id,
    external_price_source_room_id: priceSourceRoomId ?? null,
    external_minimum_stay: null,
    status: "active" as const,
    name: roomLabel,
    room_label: roomLabel,
  };
}
