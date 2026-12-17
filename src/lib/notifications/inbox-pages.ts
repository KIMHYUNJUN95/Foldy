/**
 * 모바일 알림함 「더 보기」 — 서버가 새로 고치는 첫 쪽과 이어 붙인 옛 쪽을 한 목록으로 맞춘다(2026-12-17). 순수 함수만.
 *
 * - 첫 쪽이 기준: 같은 줄은 새 첫 쪽 값이 이기고, 첫 쪽 범위 안에서 없어진 줄은 지워진 것으로 본다.
 * - 새 알림이 와서 첫 쪽에서 밀려난 줄은, 이미 이어 붙인 뒤라면 목록에 남는다(밀려나며 사라지지 않게).
 * - 새 첫 쪽이 예전 맨 윗줄까지 내려오지 못했으면 사이에 못 읽은 줄이 있을 수 있어 첫 쪽부터 다시 시작한다.
 *
 * 문서: docs/product/14-notification-design.md 「더 보기」
 */
import type { NotificationView } from "@/lib/notifications/grouping";
import type { NotificationCursor } from "@/lib/notifications/queries";
import type { IncidentSnapshot } from "@/lib/notifications/urgent";

export type InboxPage = {
  items: NotificationView[];
  incidents: Record<string, IncidentSnapshot>;
  /** 더 오래된 줄이 있으면 그 시작점, 없으면 null(「더 보기」를 숨긴다). */
  nextCursor: NotificationCursor | null;
};

/** `extended` = 「더 보기」를 눌렀다 — 첫 쪽에서 밀려난 줄을 붙들어 둔다. */
export type InboxPages = InboxPage & { extended: boolean };

export function firstInboxPage(page: InboxPage): InboxPages {
  return { items: page.items, incidents: page.incidents, nextCursor: page.nextCursor, extended: false };
}

/** 「더 보기」를 누른 순간 — 답을 기다리는 동안 첫 쪽이 새로 와도 커서와 밀려난 줄을 잃지 않게 한다. */
export function beginOlderPage(state: InboxPages): InboxPages {
  return { ...state, extended: true };
}

/** `a` 가 `b` 보다 오래됐나 — 서버 정렬(created_at, id)과 같은 순서. PostgREST 시각 글자는 그대로 비교해도 순서가 맞다. */
function isOlderCursor(a: NotificationCursor, b: NotificationCursor): boolean {
  return a.createdAt === b.createdAt ? a.id < b.id : a.createdAt < b.createdAt;
}

/**
 * 받은 옛 쪽을 뒤에 붙인다. 기다리는 동안 첫 쪽이 새로 와서 커서가 바뀌었어도, 목록이 요청한 자리까지 이어져 있으면
 * (커서가 그 자리거나 더 오래됨) 사이가 비지 않으므로 붙인다 — 기준 줄이 지워졌어도 된다. 커서보다 오래된 줄만 더한다.
 * 목록이 다시 시작돼 커서가 요청한 자리보다 새것이거나, 새 목록이 이미 끝까지 · 더 멀리 갔으면 버린다.
 */
export function appendOlderPage(state: InboxPages, requested: NotificationCursor, page: InboxPage): InboxPages {
  const current = state.nextCursor;
  if (!current || isOlderCursor(requested, current)) return state;
  if (page.nextCursor && !isOlderCursor(page.nextCursor, current)) return state;
  return {
    items: [...state.items, ...page.items.filter((item) => isOlderCursor(item, current))],
    incidents: { ...page.incidents, ...state.incidents },
    nextCursor: page.nextCursor,
    extended: true,
  };
}

/** 서버가 첫 쪽을 새로 줬을 때 — 새 첫 쪽의 커서보다 오래된 줄만 남기고, 그보다 새 줄은 첫 쪽에 있는 것만 믿는다. */
export function refreshInboxPages(state: InboxPages, fresh: InboxPage): InboxPages {
  const edge = fresh.nextCursor;
  const top = state.items[0];
  // 새 첫 쪽이 예전 맨 윗줄까지 내려오지 못했으면 사이에 못 읽은 줄이 있을 수 있다 — 첫 쪽부터 다시.
  if (!state.extended || !edge || !top || isOlderCursor(top, edge)) return firstInboxPage(fresh);
  const tail = state.items.filter((item) => isOlderCursor(item, edge));
  // 이어지지만 남길 줄은 없다 — 「더 보기」를 기다리는 중일 수 있어 `extended` 는 지킨다.
  if (tail.length === 0) return { ...firstInboxPage(fresh), extended: true };
  return {
    items: [...fresh.items, ...tail],
    incidents: { ...state.incidents, ...fresh.incidents },
    nextCursor: state.nextCursor,
    extended: true,
  };
}
