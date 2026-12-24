// 건물 이름은 데이터다 — 화면에 그릴 때만 `/me` 의 `buildingNames`(보는 사람 언어)로 바꾼다.
// 거르기 · 검색으로 서버에 보내는 값, 목록 키는 받은 이름(기준 이름) 그대로 둔다. 표가 없으면 받은 이름을 그린다.
import { localizeAppBuildingName, type AppBuildingNames } from '../core/contract';
import type { SessionState } from '../core/session';

export type PlaceNamer = {
  /** 건물 이름 하나. */
  building: (raw: string) => string;
  /** 「건물 · 방」 — 웹 `usePlaceLabel()` 과 같은 모양. */
  place: (propertyName: string | null, roomLabel: string | null) => string;
};

/** 지금 회사의 건물 이름 표 — 회사를 바꾸면 `/me` 를 다시 읽으므로 새 회사의 표가 된다. */
export function sessionBuildingNames(state: Pick<SessionState, 'phase'>): AppBuildingNames | null {
  return state.phase.kind === 'ready' ? (state.phase.me.buildingNames ?? null) : null;
}

/** 방 라벨(「건물 방번호」)의 건물 부분만 바꾼다 — 웹 `localizeRoomPlaceLabel()` 과 같은 순서(통째 → 긴 이름부터 앞머리 → 첫 낱말). */
function roomPlace(label: string, table: AppBuildingNames | null | undefined): string {
  const trimmed = label.trim();
  if (!trimmed || !table) return trimmed;
  const whole = localizeAppBuildingName(trimmed, { names: table.names });
  if (whole !== trimmed) return whole;
  const names = table.names && typeof table.names === 'object' ? table.names : {};
  const lower = trimmed.toLowerCase();
  const keys = Object.keys(names).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const name = names[key];
    if (typeof name === 'string' && lower.startsWith(`${key.toLowerCase()} `)) return `${name} ${trimmed.slice(key.length + 1)}`;
  }
  const space = trimmed.indexOf(' ');
  if (space === -1) return localizeAppBuildingName(trimmed, table);
  const head = trimmed.slice(0, space);
  const localized = localizeAppBuildingName(head, table);
  return localized === head ? trimmed : `${localized} ${trimmed.slice(space + 1)}`;
}

export function placeNamerOf(table: AppBuildingNames | null | undefined): PlaceNamer {
  const building = (raw: string) => localizeAppBuildingName(raw, table);
  return {
    building,
    place(propertyName, roomLabel) {
      const room = roomLabel?.trim() ?? '';
      const prop = propertyName?.trim() ?? '';
      // 겹침 판정은 받은 이름으로 한다(바꾼 이름으로 하면 방 라벨과 어긋난다).
      if (room && prop && room.startsWith(prop)) {
        const rest = room.slice(prop.length).trim();
        return rest && rest !== prop ? `${building(prop)} · ${rest}` : building(prop);
      }
      if (room && prop) return `${building(prop)} · ${roomPlace(room, table)}`;
      if (room) return roomPlace(room, table);
      return prop ? building(prop) : '';
    },
  };
}
