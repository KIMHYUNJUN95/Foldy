// 메뉴 찾기 · 접힌 묶음의 새 소식 — 웹 메뉴(src/components/shell/mobile-menu-panel.tsx 의 `matches` · `groupBadgeSummary`)와 같은 규칙.
// 찾는 말은 세 언어 이름 모두에서(화면 언어와 상관없이) 본다. 이름 표는 `npm run gen:copy` 가 웹에서 뽑는다.
import type { MenuRow } from './menu';

export type SearchNames = {
  /** 메뉴 id → 세 언어의 이름 · 짧은 이름 · 예전 이름(소문자). */
  names: Readonly<Record<string, readonly string[]>>;
  /** 합친 메뉴 id → 화면 탭 id → 세 언어의 탭 이름 · 다른 말(소문자). */
  tabs: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
};

export const normalizeQuery = (query: string) => query.trim().toLowerCase();

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

/** `query` 는 `normalizeQuery` 를 거친 값. 탭 이름은 서버가 이 사람에게 준 탭만 본다. */
export function matchesRow(row: MenuRow, query: string, search: SearchNames): boolean {
  if (own(search.names, row.id)?.some((name) => name.includes(query))) return true;
  // 메뉴에서는 메시지와 피드백이 따로 한 줄씩이라 서로의 이름으로 찾지 않는다.
  const tabs = row.id === 'messages' ? undefined : own(search.tabs, row.id);
  return !!tabs && (row.tabs ?? []).some((id) => own(tabs, id)?.some((name) => name.includes(query)));
}

export function searchRows(rows: readonly MenuRow[], query: string, search: SearchNames): MenuRow[] {
  const q = normalizeQuery(query);
  return q ? rows.filter((row) => matchesRow(row, q, search)) : [];
}

/** 「손님 메시지 3, 게스트 피드백 1」 — 비어 있으면 새 소식이 없다(점도 없다). */
export function badgeSummary(rows: readonly { id: string }[], badges: Readonly<Record<string, number>>, label: (id: string) => string): string {
  return rows
    .filter((row) => (badges[row.id] ?? 0) > 0)
    .map((row) => `${label(row.id)} ${badges[row.id]}`)
    .join(', ');
}

/**
 * 하단 탭 · 폴드 레일의 숫자. 웹이 앱에 보내는 숫자는 메뉴용이라 메시지와 피드백이 나뉘어 있다 —
 * 탭에서는 한 항목이므로 더한다(웹 `mergeSectionBadges`).
 */
export function tabBadge(id: string, badges: Readonly<Record<string, number>>): number {
  const own = badges[id] ?? 0;
  return id === 'messages' ? own + (badges.complaints ?? 0) : own;
}

export const countText = (count: number) => (count > 99 ? '99+' : String(count));
