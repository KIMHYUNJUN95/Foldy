// 하단 탭 편집 — 빼기 · 넣기 · 끌어서 순서(웹 src/components/shell/tab-editor.tsx 와 같은 규칙). 순수 함수.
import { APP_BOTTOM_TABS_MAX, type AppMenuItem } from './contract';
import { cleanItems } from './menu';

export const MAX_TABS = APP_BOTTOM_TABS_MAX;
export const DRAG_SLOP = 6;

/** 마지막 하나는 뺄 수 없다. */
export function removeTab(ids: readonly string[], id: string): string[] {
  const next = ids.filter((item) => item !== id);
  return next.length > 0 ? next : [...ids];
}

export function addTab(ids: readonly string[], id: string): string[] {
  return ids.includes(id) || ids.length >= MAX_TABS ? [...ids] : [...ids, id];
}

export function moveTab(ids: readonly string[], id: string, target: number): string[] {
  if (!ids.includes(id)) return [...ids];
  const next = ids.filter((item) => item !== id);
  next.splice(target, 0, id);
  return next;
}

/** 처음 자리에서 `dx` 만큼 끈 탭이 들어갈 자리. */
export function dragTarget(startIndex: number, dx: number, columnWidth: number, count: number): number {
  if (!(columnWidth > 0)) return startIndex;
  return Math.max(0, Math.min(count - 1, startIndex + Math.round(dx / columnWidth)));
}

export function sameTabs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** 고른 id 를 서버가 준 후보(지금 탭 포함)의 줄로 — 후보에 없는 id 는 빠진다. 앱은 권한을 계산하지 않는다. */
export function pickTabs(ids: readonly string[], candidates: readonly AppMenuItem[], current: readonly AppMenuItem[]): AppMenuItem[] {
  const pool = new Map(cleanItems([...current, ...candidates]).map((item) => [item.id, item]));
  return [...new Set(ids)].flatMap((id) => pool.get(id) ?? []).slice(0, MAX_TABS);
}

const QUICK_IDS = ['cleaning', 'maintenance', 'lostItem', 'order'] as const;
export type QuickActionId = (typeof QUICK_IDS)[number];

/** 빠른 실행 — 서버가 준 것 중 앱이 이름 · 그림을 아는 것만, 받은 순서로. 옛 서버에는 없다. */
export function quickActionsOf(value: unknown): { id: QuickActionId; href: string }[] {
  return cleanItems(value).flatMap(({ id, href }) => {
    const known = QUICK_IDS.find((item) => item === id);
    return known ? [{ id: known, href }] : [];
  });
}

/** `openedIds` — 시트를 열 때의 탭. */
export type TabSheet = { kind: 'quick' | 'edit'; ids: string[]; openedIds: string[] };

/** 시트를 닫을 때 저장할 탭 — 열 때와 견줘 사람이 고쳤을 때만(그 사이 서버가 바꾼 탭을 옛 값으로 덮지 않게). */
export function tabsToSave({ kind, ids, openedIds }: TabSheet): string[] | null {
  return kind === 'edit' && !sameTabs(ids, openedIds) ? ids : null;
}
