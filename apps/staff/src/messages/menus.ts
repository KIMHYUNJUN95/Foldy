// 메시지 화면의 메뉴에 무엇을 어떤 차례로 보여 주나. 순수 함수(글자와 하는 일은 화면이 붙인다).
import type { InboxFilter } from './model';

export type MoreRow = 'snooze' | 'unsnooze' | 'info' | 'task';

/** 대화 「더 보기」. */
export const moreRows = (state: 'awaiting' | 'snoozed' | 'done'): MoreRow[] => [state === 'snoozed' ? 'unsnooze' : 'snooze', 'info', 'task'];

export const STATUS_ROWS: readonly InboxFilter['status'][] = ['awaiting', 'snoozed', 'done', 'all'];

export type HeldBuildings = { organizationId: string; buildings: readonly string[] };

/** 거르기를 바꾸면 목록을 비우고 다시 읽는다 — 그동안에도 건물을 고를 수 있게 앞서 받은 이름을 든다. 회사가 바뀌면 버린다. */
export function keepBuildings(held: HeldBuildings | null, organizationId: string | null, buildings: readonly string[] | null): HeldBuildings | null {
  if (organizationId === null) return null;
  const mine = held?.organizationId === organizationId ? held : null;
  if (buildings === null || mine?.buildings === buildings) return mine;
  return { organizationId, buildings };
}

export type BuildingNote = 'loading' | 'offline' | 'failed';

/** `values` 의 null 은 전체. `note` 는 건물 이름이 아직 없는 까닭(못 누르는 줄). */
export function buildingRows(at: { buildings: readonly string[] | null; selected: string | null; phase: string }): { values: (string | null)[]; note: BuildingNote | null } {
  const values = [...new Set([null, ...(at.buildings ?? []), at.selected])];
  if (at.buildings !== null) return { values, note: null };
  return { values, note: at.phase === 'offline' ? 'offline' : at.phase === 'error' ? 'failed' : 'loading' };
}
