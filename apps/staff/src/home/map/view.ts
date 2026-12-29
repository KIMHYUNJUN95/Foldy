// 건물 지도가 그리는 글과 배치 — 웹 dashboard-building-map.tsx · .css 와 같은 규칙. 순수 함수. `__tests__/view.test.ts` 가 웹 원본과 견준다.
import type { AppHomeMapBuilding, AppHomeMapFeedItem } from '../../core/contract';
import { fill, type HomeCopy } from '../../i18n/copy';
import type { BuildingMap } from './parse';
import type { VillageProps } from './village';

export const MAP_FILTERS = ['status', 'cleaning', 'inout'] as const;
export type MapFilter = (typeof MAP_FILTERS)[number];

export function filterText(t: HomeCopy, filter: MapFilter): string {
  return filter === 'status' ? t['mapTerm.today'] : filter === 'cleaning' ? t['mapTerm.cleaning'] : t['map.inout'];
}

export type MapTotals = Record<'buildings' | 'rooms' | 'empty' | 'cleanDone' | 'cleanTotal' | 'checkIns' | 'checkOuts', number>;

export function mapTotals(buildings: readonly AppHomeMapBuilding[]): MapTotals {
  const sum = (of: (building: AppHomeMapBuilding) => number) => buildings.reduce((total, building) => total + of(building), 0);
  return {
    buildings: buildings.length,
    rooms: sum((b) => b.rooms.length),
    empty: sum((b) => b.empty),
    cleanDone: sum((b) => b.cleanDone),
    cleanTotal: sum((b) => b.cleanTotal),
    checkIns: sum((b) => b.checkIns),
    checkOuts: sum((b) => b.checkOuts),
  };
}

/** 가동률 — 소수 한 자리까지(세 언어 모두 `87.5%`). 정수로 세어 반올림이 기기마다 다르지 않다. */
export function occupancyText(rooms: number, empty: number): string {
  if (rooms === 0) return '—';
  return `${Math.floor(((rooms - empty) * 2000 + rooms) / (rooms * 2)) / 10}%`;
}

/** 건물이 놓이는 순서와 모형 — 집은 뒤로, 높은 건물부터. 같으면 서버가 준 순서. */
export function lotsOf(buildings: readonly AppHomeMapBuilding[]): { building: AppHomeMapBuilding; model: VillageProps }[] {
  const sorted = [...buildings].sort((a, b) => Number(a.house) - Number(b.house) || (b.floors ?? 0) - (a.floors ?? 0));
  const firstHouse = sorted.findIndex(({ house }) => house);
  return sorted.map((building, index) => {
    const { house, floors, wide } = building;
    return { building, model: { house, wide, floors: floors ?? (house ? 2 : 3), variant: (house ? index - firstHouse : index) % 3 } };
  });
}

export type BadgeTone = 'clean' | 'in' | 'out' | 'v' | 'quiet';

/** 이름표 옆 배지. 보일 것이 없으면 null(줄표). */
export function badgeOf(t: HomeCopy, b: AppHomeMapBuilding, filter: MapFilter): { text: string; tone: BadgeTone } | null {
  const left = b.cleanTotal - b.cleanDone;
  const clean = b.cleanTotal
    ? { text: left ? fill(t['mapTerm.cleanN'], { done: b.cleanDone, total: b.cleanTotal }) : t['mapTerm.cleanDone'], tone: 'clean' as const }
    : null;
  if (filter === 'cleaning') return clean;
  if (filter === 'inout') return b.checkIns || b.checkOuts ? { text: fill(t['map.inOutN'], { in: b.checkIns, out: b.checkOuts }), tone: 'in' } : null;
  if (b.empty > 0) return { text: fill(t['mapTerm.emptyN'], { n: b.empty }), tone: 'v' };
  if (b.checkIns > 0) return { text: fill(t['map.inN'], { n: b.checkIns }), tone: 'in' };
  if (left > 0) return clean;
  if (b.checkOuts > 0) return { text: fill(t['map.outN'], { n: b.checkOuts }), tone: 'out' };
  return { text: t['map.full'], tone: 'quiet' };
}

/** 아래 요약 줄의 세 칸 — 정비 · 체크인/아웃 · 「실시간 활동」. */
export function summaryText(t: HomeCopy, totals: MapTotals): [string, string, string] {
  return [
    `${t['mapTerm.cleaning']} ${totals.cleanDone} / ${totals.cleanTotal}`,
    fill(t['map.inOutN'], { in: totals.checkIns, out: totals.checkOuts }),
    t['mapTerm.activity'],
  ];
}

/** 예약이 들어온 곳 — 웹과 같은 이름 규칙. */
function sourceName(source: string): string {
  const lower = source.toLowerCase();
  if (lower.includes('booking')) return 'Booking.com';
  if (lower.includes('airbnb')) return 'Airbnb';
  if (lower.includes('expedia')) return 'Expedia';
  return source;
}

const JUST_NOW_MS = 120_000;
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 소식 한 줄. `now` 는 서버가 자료를 만든 때 — 기기 시계를 쓰지 않는다. */
export function feedRow(t: HomeCopy, item: AppHomeMapFeedItem, now: number): { kind: string; place: string; sub: string; time: string } {
  let sub = item.who;
  if (item.kind === 'booking' && item.checkIn && item.checkOut) {
    const nights = Math.max(0, Math.round((Date.parse(item.checkOut) - Date.parse(item.checkIn)) / 86_400_000));
    sub = [`${shortDay(item.checkIn)} → ${shortDay(item.checkOut)}`, fill(t['map.nights'], { n: nights }), item.source ? sourceName(item.source) : ''].filter(Boolean).join(' · ');
  }
  return { kind: t[`mapTerm.${item.kind}`], place: item.place, sub, time: now - Date.parse(item.at) < JUST_NOW_MS ? t['map.now'] : item.timeLabel };
}

export const floorsText = (t: HomeCopy, { floors }: AppHomeMapBuilding) => (floors ? fill(t['map.floors'], { n: floors }) : '');

/** 오늘 일정 — 체크아웃 · 정비 대기 · 체크인 가운데 방이 있는 것만. */
export function plansOf(t: HomeCopy, b: AppHomeMapBuilding): { tone: 'o' | 'c' | 'n'; label: string; rooms: string }[] {
  const plans = [
    { tone: 'o' as const, label: t['map.schOut'], rooms: b.outRooms },
    { tone: 'c' as const, label: t['mapTerm.pending'], rooms: b.cleanLeft },
    { tone: 'n' as const, label: t['map.schIn'], rooms: b.inRooms },
  ];
  return plans.filter(({ rooms }) => rooms.length > 0).map((plan) => ({ ...plan, rooms: plan.rooms.join(' · ') }));
}

/** 다시 읽은 뒤 한 번 움직일 것 — 숫자가 바뀌었거나 새 소식이 생긴 건물, 새로 들어온 소식. */
export function mapChanges(before: Pick<BuildingMap, 'buildings' | 'feed'>, after: Pick<BuildingMap, 'buildings' | 'feed'>): { buildings: string[]; feed: string[] } {
  const old = new Map(before.buildings.map((building) => [building.property, building]));
  const seen = new Set(before.feed.map(({ id }) => id));
  const fresh = after.feed.filter(({ id }) => !seen.has(id));
  const told = new Set(fresh.map(({ property }) => property));
  const COUNTS = ['cleanDone', 'cleanTotal', 'empty', 'checkIns', 'checkOuts'] as const;
  const moved = after.buildings.filter((building) => {
    const was = old.get(building.property);
    return was && (told.has(building.property) || COUNTS.some((key) => was[key] !== building[key]));
  });
  return { buildings: moved.map(({ property }) => property), feed: fresh.map(({ id }) => id) };
}

export type MapShape = {
  width: number;
  /** 건물이 한 줄에 몇 개. 넘치면 아래로 줄을 바꾼다(가로로 넘기지 않는다). */
  columns: 2 | 4;
  /** 작은 글 · 좁은 여백. */
  compact: boolean;
  /** 건물 상세가 왼쪽 방 | 오른쪽 일정 두 칸. */
  split: boolean;
  /** 상세의 숫자가 두 칸씩, 방이 네 칸씩. */
  boxed: boolean;
};

/** `width` 는 카드 안쪽 폭(테두리 빼고) — 웹도 창이 아니라 카드 폭으로 정한다. */
export function mapShape(width: number): MapShape {
  return { width, columns: width <= 880 ? 2 : 4, compact: width < 940, split: width > 820, boxed: width <= 520 };
}

/** 건물 칸들의 여백과 칸 사이. */
export function gridOf({ columns }: MapShape): { padding: number; gap: number } {
  return columns === 4 ? { padding: 16, gap: 6 } : { padding: 4, gap: 4 };
}

/**
 * 건물 칸 하나의 폭 — 하나뿐이면 줄 전체. 잰 폭은 화소에 맞춰 반올림돼 줄바꿈에 쓰이는 실제 폭보다 한 화소까지 클 수 있어,
 * 마지막 칸이 다음 줄로 밀리지 않게 1을 남긴다.
 */
export function lotWidth(shape: MapShape, count: number): number {
  const { padding, gap } = gridOf(shape);
  const row = shape.width - padding * 2;
  return count === 1 ? row : Math.floor(((row - 1 - gap * (shape.columns - 1)) / shape.columns) * 10) / 10;
}

/** 고른 건물이 새 자료에도 있나 — 없으면 고른 것을 비운다(다시 와도 저절로 열리지 않는다). */
export function keepSelected(selected: string | null, buildings: readonly AppHomeMapBuilding[]): string | null {
  return buildings.some(({ property }) => property === selected) ? selected : null;
}

const ROOM_MIN = 56;
export const ROOM_GAP = 6;

/** 방 상태 칸이 한 줄에 몇 개. */
export function roomColumns({ width, split, boxed }: MapShape): number {
  if (boxed) return 4;
  const row = split ? (width - 48 - 24) * 0.6 : width - 28;
  return Math.max(1, Math.floor((row + ROOM_GAP) / (ROOM_MIN + ROOM_GAP)));
}

const REVEAL_MARGIN = 20;

/** 펼친 자리가 보이게 할 스크롤 위치 — 이미 다 보이면 null. `top` 은 보이는 영역의 위 끝에서 잰 자리. */
export function revealOffset({ top, height, offset, viewport }: { top: number; height: number; offset: number; viewport: number }): number | null {
  if (top >= 0 && top + height <= viewport) return null;
  const head = top - REVEAL_MARGIN;
  const tail = top + height + REVEAL_MARGIN - viewport;
  return Math.max(0, offset + (top < 0 ? head : Math.min(head, tail)));
}
