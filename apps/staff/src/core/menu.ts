// `/me` 가 준 목록 → 메뉴 모양. 웹 서랍(src/components/shell/mobile-menu-panel.tsx `menuGroups` · `mobileDrawerItems`)과 같은 묶음 · 순서.
// 앱은 권한을 계산하지 않는다 — 받은 항목만 놓는다. 모르는 id 가 와도 첫 묶음 끝에 보여 준다(새 메뉴가 숨지 않게).
import type { AppMenuItem, AppMeSuccess } from './contract';

export type MenuRow = {
  id: string;
  href: string;
  glyph: string;
  /** 합친 메뉴가 품은 화면 탭 중 이 사람에게 보이는 것(메뉴 찾기용). */
  tabs?: string[];
};

export type MenuGroupId = 'rooms' | 'guests' | 'work' | 'people' | 'ops' | 'settings';

export type MenuModel = {
  top: MenuRow[];
  groups: { id: MenuGroupId; rows: MenuRow[] }[];
  /** 맨 아래 고정 줄(전체 로그 · 버그 신고). */
  bottom: MenuRow[];
};

const TOP = ['home', 'handoffs'];
const GROUPS: { id: Exclude<MenuGroupId, 'ops'>; ids: string[] }[] = [
  { id: 'rooms', ids: ['calendar', 'cleaning', 'my-rooms', 'requests'] },
  { id: 'guests', ids: ['messages', 'complaints'] },
  { id: 'work', ids: ['tasks', 'announcements', 'suggestions', 'directory'] },
  { id: 'people', ids: ['shift', 'attendance', 'payroll'] },
  { id: 'settings', ids: ['users', 'notification-settings', 'integrations', 'ai-settings'] },
];
const OPS_ORDER = ['ops-calendar', 'ops-occupancy', 'ops-revenue', 'ops-countries', 'ops-automation', 'ops-room-links'];

/** 버그 신고는 누구나 쓰는 고정 줄이라 `/me` 목록에 없다(웹 서랍도 따로 그린다). */
export const BUGS_ROW: MenuRow = { id: 'bugs', href: '/mobile/bugs', glyph: 'bugs' };

function usable(item: unknown): item is AppMenuItem {
  const row = item as Partial<AppMenuItem> | null;
  return !!row && typeof row.id === 'string' && !!row.id && typeof row.href === 'string' && row.href.startsWith('/');
}

function toRow(item: AppMenuItem): MenuRow {
  const tabs = cleanItems(item.tabs).map((tab) => tab.id);
  return {
    id: item.id,
    href: item.href,
    glyph: typeof item.glyph === 'string' && item.glyph ? item.glyph : item.id,
    ...(tabs.length > 0 ? { tabs } : {}),
  };
}

export function cleanItems(items: unknown): AppMenuItem[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: AppMenuItem[] = [];
  for (const item of items) {
    if (!usable(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function orderBy(rows: MenuRow[], order: readonly string[]): MenuRow[] {
  const rank = (id: string) => {
    const index = order.indexOf(id);
    return index === -1 ? order.length : index;
  };
  return [...rows].sort((a, b) => rank(a.id) - rank(b.id));
}

/** 서랍만 메시지와 피드백을 나눈다. 메시지를 못 보는 사람에겐 서버가 피드백 주소 하나만 준다(glyph `complaints`). */
function drawerRows(main: AppMenuItem[]): MenuRow[] {
  return main.flatMap((item) => {
    if (item.id !== 'messages') return [toRow(item)];
    const complaints = item.tabs?.find((tab) => tab.id === 'complaints');
    if (item.glyph === 'complaints') return [{ id: 'complaints', href: item.href, glyph: 'complaints' }];
    const rows = [toRow(item)];
    if (complaints && usable(complaints)) rows.push({ id: 'complaints', href: complaints.href, glyph: 'complaints' });
    return rows;
  });
}

export function buildMenu(menu: AppMeSuccess['menu'] | null | undefined): MenuModel {
  const rows = drawerRows(cleanItems(menu?.main));
  const ops = cleanItems(menu?.ops).map(toRow);
  const pinned = cleanItems(menu?.pinned).map(toRow);
  const grouped = new Set([...TOP, ...GROUPS.flatMap((group) => group.ids)]);
  const groups = GROUPS.map((group) => ({
    id: group.id as MenuGroupId,
    rows: orderBy(
      rows.filter((row) => group.ids.includes(row.id)),
      group.ids,
    ),
  }));
  groups[0].rows.push(...rows.filter((row) => !grouped.has(row.id)));
  const settings = groups.filter((group) => group.id === 'settings');
  return {
    top: orderBy(
      rows.filter((row) => TOP.includes(row.id)),
      TOP,
    ),
    groups: [
      ...groups.filter((group) => group.id !== 'settings'),
      { id: 'ops' as MenuGroupId, rows: orderBy(ops, OPS_ORDER) },
      ...settings,
    ].filter((group) => group.rows.length > 0),
    bottom: [...pinned, BUGS_ROW],
  };
}

/** 메뉴 전체(불 켜기 · 주소 찾기용). */
export function allRows(model: MenuModel): MenuRow[] {
  return [...model.top, ...model.groups.flatMap((group) => group.rows), ...model.bottom];
}

/** 하단 탭 — 서버가 정한 순서 그대로, 최대 4개. */
export function bottomTabs(tabs: unknown): MenuRow[] {
  return cleanItems(tabs).slice(0, 4).map(toRow);
}

/** 하단 탭에 넣을 수 있는 것 — 서버가 준 후보 순서 그대로(편집 시트). */
export function tabCandidates(menu: AppMeSuccess['menu'] | null | undefined): MenuRow[] {
  return cleanItems(menu?.tabCandidates).map(toRow);
}

/**
 * 합친 메뉴의 화면 탭 줄(예: 메시지 | 피드백) — 서버가 이 사람에게 보이는 탭을 준다(앱은 권한을 계산하지 않는다).
 * 웹과 같이 둘 이상일 때만 그린다. 자기 화면 탭이 목록에 없으면(못 보는 화면) 탭 줄도 없다.
 */
export function sectionTabsOf(menu: AppMeSuccess['menu'] | null | undefined, id: string): { id: string; href: string }[] {
  const item = [...cleanItems(menu?.main), ...cleanItems(menu?.ops), ...cleanItems(menu?.pinned)].find((row) => row.id === id);
  const tabs = cleanItems(item?.tabs).map((tab) => ({ id: tab.id, href: tab.href }));
  return tabs.length > 1 && tabs.some((tab) => tab.id === id) ? tabs : [];
}
