// 방 이름 맞추기(DB 없음 — 테스트로 덮는다). 예약의 `room_label` 과 출입 번호표의 `roomLabel` 은 표기가 다르다.
// 모든 회사가 같은 규칙 하나를 쓰고, 건물마다 다른 것은 건물 데이터로 받는다 — 독채(`whole_unit`) · 방 이름 예외(`room_label_aliases`).
// 저장된 stay_rooms 이름은 그대로 두고, 맞출 때와 이 응답에서만 접는다.
import type { CheckinBuilding } from "../buildings/model";

export type RoomRules = Pick<CheckinBuilding, "canonicalName" | "wholeUnit" | "roomLabelAliases">;

export type RoomForm = {
  /** 손님에게 보일 방 이름(`K202` → `202`). 독채는 건물 기준 이름. */
  display: string;
  /** 번호표와 맞출 때 쓰는 키 */
  matchKey: string;
  /** 독채(건물 하나가 방 하나) — 태블릿이 건물 이름을 자기 언어로 그린다. */
  unitName: boolean;
};

function aliasOf(aliases: Readonly<Record<string, string>>, raw: string): string | null {
  const key = raw.toLowerCase();
  for (const [from, to] of Object.entries(aliases)) {
    if (from.toLowerCase() === key) return to;
  }
  return null;
}

/**
 * 공용 규칙: 공백과 양 끝 기호를 뗀다(`202#` → `202`) → 숫자 뒤 `_숫자` 꼬리를 뗀다(같은 방의 다른 판매 줄 `201_2` · `401_2_2`) →
 * 알파벳 + 숫자뿐이면 숫자만(`K202` · `Ab101` → 숫자). 하이픈 번호(`3-201`)는 방 번호일 수 있어 건드리지 않는다.
 */
function foldRoomLabel(raw: string): string {
  const compact = raw.replace(/\s+/g, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (!compact) return raw;
  const base = compact.replace(/(?<=\d)(?:_\d+)+$/, "");
  const coded = base.match(/^[A-Za-z]+(\d+)$/);
  return coded ? coded[1] : base;
}

/** `building` 이 null(건물 줄을 못 찾음)이면 공용 규칙만 쓴다. 예외 표가 공용 규칙보다 먼저다. */
export function roomForm(building: RoomRules | null, rawLabel: string): RoomForm {
  const raw = rawLabel.trim();
  const unitName = building?.wholeUnit === true;
  const display = unitName ? building.canonicalName : ((building && aliasOf(building.roomLabelAliases, raw)) ?? foldRoomLabel(raw));
  // 예약에는 층 숫자만(`2`), 번호표에는 층 표기(`2f`)로 적힌 방을 같은 키로 본다.
  const matchKey = display.normalize("NFKC").replace(/\s+/g, "").toUpperCase().replace(/(?<=\d)F$/, "");
  return { display, matchKey, unitName };
}
