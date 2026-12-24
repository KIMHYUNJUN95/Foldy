// 목록에 응답 합치기 — 순수 로직. 웹 화면(src/lib/guest-messages/live-merge.ts)의 규칙을 옮겼다.
// 응답이 뒤섞여 와도 새 값이 옛 값에 덮이지 않게 **대화 id 마다** 요청 번호를 들고 있다.
//  - 줄 다시 읽기(`claim` → `rows`): 보낼 때 그 id 들의 번호를 가져가고, 응답은 아직 그 번호를 가진 id 만 합친다.
//  - 통째 읽기(`replace`): 더 나중에 보낸 줄 읽기가 가진 id 는 지금 값을 둔다. 통째 읽기끼리는 마지막 것만.
//  - 처리 끝 더 불러오기(`appendDone`): 보낸 뒤 통째 읽기가 있었거나 커서가 달라졌으면 버린다.
// 웹과 다른 점: 빠지는 줄을 접는 움직임 없이 바로 뺀다.
import type { AppGuestConversationRow } from '../core/contract';

import { compareRows } from './model';
import { keepIfSame } from './same';

export type InboxList = {
  rows: AppGuestConversationRow[];
  awaitingCount: number;
  buildings: string[];
  doneCursor: string | null;
  doneHasMore: boolean;
};

export type InboxState = {
  list: InboxList | null;
  seqs: ReadonlyMap<string, number>;
  countsSeq: number;
  replaceSeq: number;
  /** 처리 끝을 첫 묶음보다 더 펼쳤는가 — 다시 읽을 때 그 범위까지 읽는다. */
  paged: boolean;
};

export type InboxRowsPayload = {
  updates: readonly { row: AppGuestConversationRow; matches: boolean }[];
  missing: readonly string[];
  awaitingCount: number;
};

export type InboxDonePage = { rows: readonly AppGuestConversationRow[]; doneCursor: string | null; doneHasMore: boolean };

export type InboxAction =
  | { type: 'claim'; ids: readonly string[]; seq: number }
  | { type: 'rows'; seq: number; result: InboxRowsPayload }
  | { type: 'replace'; seq: number; list: InboxList; keepPaged?: boolean }
  | { type: 'appendDone'; seq: number; sinceReplace: number; from: string; page: InboxDonePage };

export function initialInbox(list: InboxList | null): InboxState {
  return { list, seqs: new Map(), countsSeq: 0, replaceSeq: 0, paged: false };
}

function sorted(rows: AppGuestConversationRow[]): AppGuestConversationRow[] {
  return rows.sort(compareRows);
}

export function inboxReducer(state: InboxState, action: InboxAction): InboxState {
  switch (action.type) {
    case 'claim': {
      const seqs = new Map(state.seqs);
      for (const id of action.ids) seqs.set(id, action.seq);
      return { ...state, seqs };
    }
    case 'rows': {
      if (!state.list) return state;
      const owns = (id: string) => state.seqs.get(id) === action.seq;
      const byId = new Map(state.list.rows.map((row) => [row.id, row]));
      for (const { row, matches } of action.result.updates) {
        if (!owns(row.id)) continue;
        if (matches) byId.set(row.id, keepIfSame(byId.get(row.id), row));
        else byId.delete(row.id);
      }
      for (const id of action.result.missing) if (owns(id)) byId.delete(id);
      const counts = action.seq > state.countsSeq;
      return {
        ...state,
        list: {
          ...state.list,
          rows: sorted([...byId.values()]),
          awaitingCount: counts ? action.result.awaitingCount : state.list.awaitingCount,
        },
        countsSeq: counts ? action.seq : state.countsSeq,
      };
    }
    case 'replace': {
      if (action.seq < state.replaceSeq) return state;
      const next = action.list;
      const newer = new Set([...state.seqs].filter(([, seq]) => seq > action.seq).map(([id]) => id));
      const current = state.list?.rows ?? [];
      const prevById = new Map(current.map((row) => [row.id, row]));
      const rows = [
        ...next.rows.filter((row) => !newer.has(row.id)).map((row) => keepIfSame(prevById.get(row.id), row)),
        ...current.filter((row) => newer.has(row.id)),
      ];
      const seqs = new Map(state.seqs);
      for (const id of [...next.rows.map((row) => row.id), ...current.map((row) => row.id)]) if (!newer.has(id)) seqs.set(id, action.seq);
      const counts = action.seq > state.countsSeq || !state.list;
      return {
        list: {
          rows: sorted(rows),
          buildings: next.buildings,
          awaitingCount: counts || !state.list ? next.awaitingCount : state.list.awaitingCount,
          doneCursor: next.doneCursor,
          doneHasMore: next.doneHasMore,
        },
        seqs,
        countsSeq: counts ? Math.max(state.countsSeq, action.seq) : state.countsSeq,
        replaceSeq: action.seq,
        paged: !!action.keepPaged && state.paged,
      };
    }
    case 'appendDone': {
      const list = state.list;
      if (!list || state.replaceSeq !== action.sinceReplace || list.doneCursor !== action.from) return state;
      const present = new Set(list.rows.map((row) => row.id));
      const added: AppGuestConversationRow[] = [];
      const seqs = new Map(state.seqs);
      for (const row of action.page.rows) {
        if (present.has(row.id) || (seqs.get(row.id) ?? 0) > action.seq) continue;
        present.add(row.id);
        added.push(row);
        seqs.set(row.id, action.seq);
      }
      return {
        ...state,
        list: {
          ...list,
          rows: added.length > 0 ? sorted([...list.rows, ...added]) : list.rows,
          doneCursor: action.page.doneCursor,
          doneHasMore: action.page.doneHasMore,
        },
        seqs,
        paged: true,
      };
    }
  }
}
