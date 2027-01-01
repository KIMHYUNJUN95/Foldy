// 「업무 요청」 목록의 판정 — 거르기 · 묶기 · 탭 숫자 · 날짜 고르기. 순수 규칙(글자 · 차례는 서버 값 그대로).
import type { AppHomeSection, AppRequestKind, AppRequestRow, AppRequestRows, AppRequestTabGroup } from '../core/contract';
import type { RequestFilter, RequestRange, RequestTab } from '../core/requests';
import type { RequestsData } from './parse';

export type RequestGroup = { key: AppRequestTabGroup; label: string; rows: AppRequestRow[] };
export type RequestsView = {
  /** 탭 숫자 — 거른 뒤의 줄 수. 못 읽은 구역의 줄은 세지 못한다. */
  counts: Record<RequestTab, number>;
  groups: RequestGroup[];
  /** 이 탭에서 못 읽은 구역 — 「없음」으로 그리지 않고 다시 시도를 보인다. */
  failed: AppRequestKind[];
  /** 서버가 줄을 잘랐다 — 기간을 좁히라고 알린다. */
  truncated: boolean;
};

const KIND_OF_TAB: Record<Exclude<RequestTab, 'all'>, AppRequestKind> = { maintenance: 'maintenance', lost: 'lost', orders: 'order' };
const SECTION_OF: Record<AppRequestKind, 'maintenance' | 'lost' | 'orders'> = { maintenance: 'maintenance', lost: 'lost', order: 'orders' };
const KINDS: readonly AppRequestKind[] = ['maintenance', 'lost', 'order'];

const sectionOf = (data: RequestsData, kind: AppRequestKind): AppHomeSection<AppRequestRows> => data[SECTION_OF[kind]];

/** 범위 · 상태 · 건물로 거른다(종류 탭은 따로). 기간은 서버가 이미 걸렀다. */
export function keeps(row: AppRequestRow, filter: Pick<RequestFilter, 'scope' | 'status' | 'building'>): boolean {
  if (filter.scope === 'mine' && !row.mine) return false;
  if (filter.status === 'active' && !row.active) return false;
  if (filter.status === 'closed' && row.active) return false;
  if (filter.building !== null && row.buildingKey !== filter.building) return false;
  return true;
}

const by = (key: 'allOrder' | 'tabOrder') => (a: AppRequestRow, b: AppRequestRow) => a[key] - b[key];

export function requestsView(data: RequestsData, filter: RequestFilter): RequestsView {
  const kept: Record<AppRequestKind, AppRequestRow[]> = { maintenance: [], lost: [], order: [] };
  for (const kind of KINDS) {
    const part = sectionOf(data, kind);
    if (part.status === 'ok') kept[kind] = part.data.rows.filter((row) => keeps(row, filter));
  }
  const counts: Record<RequestTab, number> = {
    all: kept.maintenance.length + kept.lost.length + kept.order.length,
    maintenance: kept.maintenance.length,
    lost: kept.lost.length,
    orders: kept.order.length,
  };
  const shownKinds = filter.tab === 'all' ? KINDS : [KIND_OF_TAB[filter.tab]];
  const failed = shownKinds.filter((kind) => sectionOf(data, kind).status === 'error');
  const truncated = shownKinds.some((kind) => {
    const part = sectionOf(data, kind);
    return part.status === 'ok' && part.data.truncated;
  });
  const labels = data.labels.groups;
  let groups: RequestGroup[];
  if (filter.tab === 'lost' || filter.tab === 'orders') {
    const names: Partial<Record<AppRequestTabGroup, string>> = filter.tab === 'lost' ? labels.lost : labels.orders;
    const rows = [...kept[KIND_OF_TAB[filter.tab]]].sort(by('tabOrder'));
    // 묶음 차례는 서버가 준 이름표의 차례다.
    groups = (Object.keys(names) as AppRequestTabGroup[]).map((key) => ({ key, label: names[key] ?? '', rows: rows.filter((row) => row.tabGroup === key) }));
  } else {
    const rows = shownKinds.flatMap((kind) => kept[kind]).sort(by('allOrder'));
    groups = [
      { key: 'open', label: labels.all.open, rows: rows.filter((row) => !row.done) },
      { key: 'done', label: labels.all.done, rows: rows.filter((row) => row.done) },
    ];
  }
  return { counts, groups: groups.filter((group) => group.rows.length > 0), failed, truncated };
}

/** 「필터」 옆 숫자 — 상태 · 기간 · 건물 가운데 켜진 것. */
/** 탭 줄 오른쪽 끝 흐림 — 넘칠 때만 보이고, 끝까지 밀면 숨는다(웹 `use-tab-row-fade`). */
export const tabFadeShown = (view: number, content: number, x: number): boolean => view > 0 && content - view - x > 1;

/** 고른 탭이 가려졌으면 밀 자리(보이면 null) — 옆에 `pad` 만큼 남긴다. */
export function tabScrollTarget(spot: { x: number; width: number }, view: number, x: number, pad: number): number | null {
  if (view <= 0) return null;
  if (spot.x - pad < x) return Math.max(0, spot.x - pad);
  if (spot.x + spot.width + pad > x + view) return spot.x + spot.width + pad - view;
  return null;
}

export function filterCount(filter: RequestFilter): number {
  return (filter.status !== 'all' ? 1 : 0) + (hasRange(filter.range) ? 1 : 0) + (filter.building !== null ? 1 : 0);
}

export const hasRange = (range: RequestRange) => range.preset !== 'all' || range.startDate !== null || range.endDate !== null;

/**
 * 새 응답의 구역이 실패했고 앞 응답이 같은 기간의 성공이면 앞 값을 둔다(끊김 한 번에 목록이 사라지지 않게).
 * `kept` — 앞 값을 둔 구역이 하나라도 있다(「마지막으로 받은 내용」 표시).
 */
export function keepSections(next: RequestsData, before: RequestsData | null): { data: RequestsData; kept: boolean } {
  if (!before) return { data: next, kept: false };
  let kept = false;
  const data = { ...next };
  for (const key of ['maintenance', 'lost', 'orders'] as const) {
    if (next[key].status === 'error' && before[key].status !== 'error') {
      data[key] = before[key];
      kept = true;
    }
  }
  return { data, kept };
}

// ── 날짜 직접 고르기(한 달 격자) ──────────────────────────────────────────────
// 날짜 키(`YYYY-MM-DD`)만 다룬다 — 시각 · 시간대가 끼지 않게 UTC 로 센다.

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM` 을 `delta` 달 옮긴다. */
export function shiftMonth(month: string, delta: number): string {
  const [year, index] = month.split('-').map(Number);
  const at = new Date(Date.UTC(year, index - 1 + delta, 1));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`;
}

/** 그 달의 주(일요일부터) — 빈칸은 null. */
export function monthGrid(month: string): (string | null)[][] {
  const [year, index] = month.split('-').map(Number);
  const lead = new Date(Date.UTC(year, index - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, index, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= days; day += 1) cells.push(`${month}-${pad(day)}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

export type DayRange = { start: string | null; end: string | null };

/** 날짜를 눌렀다 — 처음 누르면 시작, 다음에 누르면 끝(앞선 날이면 둘을 바꾼다), 둘 다 있으면 새로 시작. */
export function pickDay(range: DayRange, day: string): DayRange {
  if (!range.start || range.end) return { start: day, end: null };
  return day < range.start ? { start: day, end: range.start } : { start: range.start, end: day };
}

export type DayMark = 'none' | 'edge' | 'between';

export function dayMark(range: DayRange, day: string): DayMark {
  if (day === range.start || day === range.end) return 'edge';
  return range.start && range.end && day > range.start && day < range.end ? 'between' : 'none';
}

/** 날짜 키에서 그릴 값(요일 이름 · 달 이름은 `Intl` 에 `timeZone: 'UTC'` 로 넘긴다). */
export const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);
