// `GET /home/building-map` 응답 읽기. 지도는 한 덩어리다 — 건물 하나라도 모양이 틀리면 전체를 못 읽은 것으로 본다(빠진 건물을
// 화면에서 알 수 없다). 소식은 앱이 모르는 종류의 줄만 뺀다.
import type { AppHomeBuildingMapSuccess, AppHomeMapBuilding, AppHomeMapFeedItem, AppHomeRoomState } from '../../core/contract';
import { all, isCount, record, text, timeOrNull } from '../parse';

export type BuildingMap = Pick<AppHomeBuildingMapSuccess, 'serverNow' | 'buildings' | 'feed'>;

const STATES = new Set<string>(['stay', 'in', 'clean', 'vacant'] satisfies AppHomeRoomState[]);
const KINDS = new Set<string>(['cleanDone', 'cleanStart', 'booking'] satisfies AppHomeMapFeedItem['kind'][]);

const texts = (value: unknown): string[] | null => (Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null);

function buildingOf(row: Record<string, unknown>): AppHomeMapBuilding | null {
  const rooms = all(row.rooms, (room) => (STATES.has(text(room.state)) ? { label: text(room.label), state: room.state as AppHomeRoomState } : null));
  const inRooms = texts(row.inRooms);
  const outRooms = texts(row.outRooms);
  const cleanLeft = texts(row.cleanLeft);
  const { checkIns, checkOuts, empty, cleanDone, cleanTotal } = row;
  if (!text(row.property) || !rooms || !inRooms || !outRooms || !cleanLeft) return null;
  if (!isCount(checkIns) || !isCount(checkOuts) || !isCount(empty) || !isCount(cleanDone) || !isCount(cleanTotal)) return null;
  return {
    property: text(row.property),
    label: text(row.label),
    shortLabel: text(row.shortLabel),
    house: row.house === true,
    floors: typeof row.floors === 'number' && Number.isFinite(row.floors) ? row.floors : null,
    wide: row.wide === true,
    rooms,
    checkIns,
    checkOuts,
    empty,
    cleanDone,
    cleanTotal,
    inRooms,
    outRooms,
    cleanLeft,
  };
}

function feedOf(value: unknown): AppHomeMapFeedItem[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((item): AppHomeMapFeedItem[] => {
    const row = record(item);
    if (!row || !text(row.id) || !KINDS.has(text(row.kind))) return [];
    return [
      {
        id: text(row.id),
        kind: row.kind as AppHomeMapFeedItem['kind'],
        property: text(row.property),
        place: text(row.place),
        at: text(row.at),
        timeLabel: text(row.timeLabel),
        who: text(row.who),
        ...(text(row.checkIn) && { checkIn: text(row.checkIn) }),
        ...(text(row.checkOut) && { checkOut: text(row.checkOut) }),
        ...(typeof row.source === 'string' && { source: row.source }),
      },
    ];
  });
}

export function parseBuildingMap(body: unknown): BuildingMap | null {
  const root = record(body);
  const serverNow = timeOrNull(root?.serverNow);
  const buildings = all(root?.buildings, buildingOf);
  const feed = feedOf(root?.feed);
  return serverNow && buildings && feed ? { serverNow, buildings, feed } : null;
}
