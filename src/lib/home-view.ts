// 홈이 그리는 이름 · 묶음 — 웹 모바일 홈(`/mobile`)과 앱 홈 API(`/api/app/v1/home`)가 같은 함수를 쓴다(두 벌이면 갈라진다).
import type { HomeReservationGroup } from "@/components/mobile/home-checkinout";
import type { HomeReservationRow } from "@/lib/home";
import { cleanActivityPlace } from "@/lib/home-activity";
import { groupByBuilding } from "@/lib/home-reservation-groups";
import { getCanonicalPropertyName, getDisplayRoomLabel } from "@/lib/room-label-normalization";

/** 건물별로 묶는다(2026-10-22) — 시트에서 건물 머리줄 아래 객실 · 손님이 이어진다. */
export function toHomeReservationGroups(
  rows: HomeReservationRow[],
  buildingLabels: Record<string, string>,
  buildingOrder: readonly string[],
): HomeReservationGroup[] {
  return groupByBuilding(rows, (row) => row.propertyName, (row) => row.roomLabel, buildingLabels, buildingOrder).map((group) => ({
    items: group.items.map((row) => ({
      guestName: row.guestName,
      id: row.id,
      place: row.roomLabel,
      source: row.source,
    })),
    key: group.key,
    label: group.label,
  }));
}

/** 저장된 「건물 객실」 글자 → 보는 사람 언어. */
export function localizeHomeRoomLabel(rawRoom: string, buildingLabels: Record<string, string>): string {
  const canonicalProperty = getCanonicalPropertyName(rawRoom);
  // 회사 건물 이름 표(0-D ②)에 없는 건물이면 그대로.
  if (!Object.hasOwn(buildingLabels, canonicalProperty)) return rawRoom;
  const localizedBuilding = buildingLabels[canonicalProperty];
  const roomPart = rawRoom.slice(canonicalProperty.length).trim().replace(/^-$/, "");
  // Arakicho 하위 호실(201_2 → 201)을 합쳐서 다른 방 화면들과 라벨이 같게 한다.
  const displayRoom = roomPart ? getDisplayRoomLabel(canonicalProperty, roomPart) : "";
  return displayRoom ? `${localizedBuilding} ${displayRoom}` : localizedBuilding;
}

/** 오늘 기록의 장소 줄 — 비면 빈 글자(줄을 그리지 않는다). */
export function homeActivityPlace(rawRoom: string, buildingLabels: Record<string, string>): string {
  return cleanActivityPlace(localizeHomeRoomLabel(rawRoom, buildingLabels));
}
