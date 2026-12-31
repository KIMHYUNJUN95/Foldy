// 「오늘 내 방」 · 「청소 현황」의 자리 규칙 — 어느 주소를 네이티브가 맡는가, 스위치가 바뀌면 언제 바꾸는가. 순수 함수.

export const MY_ROOMS_HREF = '/mobile/shift/today';
/** 자리 id — 메뉴의 「오늘 내 방」과 같은 id 다. 홈 「청소」(id `cleaning`)가 이 주소를 줄 때도 같은 자리로 온다. */
export const MY_ROOMS_SCREEN_ID = 'my-rooms';

/** 화면 안의 링크가 여는 주소. 「오늘 내 방」 화면은 이 주소들을 맡지 않는다(`__tests__/cleaning.test.ts`). */
export const SHIFT_HREF = '/mobile/shift';
/** 청소 현황 — 쿼리가 없을 때만 네이티브 「청소 현황」(`matchCleaningBoard`)이 맡는다. */
export const CLEANING_BOARD_HREF = '/mobile/cleaning';
/** 자리 id — 메뉴의 「청소」와 같은 id 다. 이 메뉴 줄은 배정 권한(`cleaning.assign`)이 있는 사람에게만 온다. */
export const CLEANING_BOARD_SCREEN_ID = 'cleaning';
export const OLD_WORK_LIST_HREF = '/mobile/cleaning?work=1';
export const CLEANING_RECORDS_HREF = '/mobile/cleaning/records';
export const ATTENDANCE_HOME_HREF = '/mobile/attendance';
export const lostFoundHref = (sessionId: string) => `/mobile/lost-found/new?sessionId=${encodeURIComponent(sessionId)}`;
export const maintenanceHref = (sessionId: string) => `/mobile/maintenance/new?sessionId=${encodeURIComponent(sessionId)}`;

/**
 * 배정이 바뀌면 서버가 보내는 신호 — 웹 `/mobile/shift/today` 가 듣는 것과 같다(`src/lib/beds24-live.ts` · `cleaning-assign/live.ts`).
 * `my-rooms` 응답은 주제를 실어 주지 않아(홈만 준다) 앱이 같은 이름을 만든다. 글자가 어긋나면 `__tests__/cleaning.test.ts` 가 깨진다.
 */
export const CLEANING_LIVE_EVENT = 'changed';
export const CLEANING_LIVE_KIND = 'cleaning_assign';
export const cleaningLiveTopic = (organizationId: string) => `beds24-live:${organizationId}`;
/** 이 화면이 다시 읽어야 하는 신호인가 — 종류가 없는 신호는 받는다(홈과 같다). */
export function isCleaningSignal(payload: unknown): boolean {
  const kind = typeof payload === 'object' && payload !== null ? (payload as { kind?: unknown }).kind : undefined;
  return typeof kind !== 'string' || !kind || kind === CLEANING_LIVE_KIND;
}

/**
 * 서버가 응답에 실어 준 실시간 정보(`live.kinds`)로 고른다 — 그 종류이거나 종류가 없는 신호만 다시 읽는다.
 * 현황판은 배정(`cleaning_assign`)과 예약(`reservations`)을 함께 듣는다.
 */
export function isLiveSignal(payload: unknown, kinds: readonly string[]): boolean {
  const kind = typeof payload === 'object' && payload !== null ? (payload as { kind?: unknown }).kind : undefined;
  return typeof kind !== 'string' || !kind || kinds.includes(kind);
}

/**
 * 네이티브 「오늘 내 방」이 여는 주소 — `/mobile/shift/today` 하나뿐이다.
 * `/mobile/shift`(시프트 신청) · `/mobile/cleaning`(현황판 · `?work=1` 예전 목록 · 날짜 쿼리) · 기록 · 분실물 · 고장 신고는 웹이다.
 * 쿼리로 갈리는 `/mobile/cleaning` 은 이 화면이 받지 않는다(쿼리가 없을 때만 「청소 현황」이 받는다).
 */
export function matchMyRooms(path: string): { target: null } | null {
  return path === MY_ROOMS_HREF ? { target: null } : null;
}

/**
 * 네이티브 「청소 현황」이 여는 주소 — 쿼리가 하나도 없는 `/mobile/cleaning` 뿐이다.
 * 웹은 `?work=1` · `?date=` · `?started=` · `?error=` 등 쿼리가 있으면 예전 작업 목록을 그린다(`src/app/mobile/cleaning/page.tsx`).
 * 그래서 쿼리가 있으면(아는 것 · 모르는 것 모두) 웹으로 보낸다 — `?date=` 가 오늘이어도 웹은 작업 목록이다. 기록(`/records`)도 웹이다.
 */
export function matchCleaningBoard(path: string, search = ''): { target: null } | null {
  return path === CLEANING_BOARD_HREF && (search === '' || search === '?') ? { target: null } : null;
}

const pathOf = (href: string | undefined) => (href ?? '').split(/[?#]/)[0].replace(/\/+$/, '');

type SwapState = { toNative: boolean; active: string; activePath: string | undefined; path: string | undefined; sheet: boolean; writing: boolean; opened: readonly string[] };

/**
 * 서버 스위치가 바뀌었다 — 지금 바꿔도 되면 남는 자리들, 아직이면 null(근태와 같은 규칙).
 * 보고 있는 동안(네이티브 자리 · 그 주소를 보는 웹 자리)과 쓰기를 보내는 중 · 시트가 열린 동안은 미룬다.
 */
export function myRoomsSwap(state: SwapState): string[] | null {
  return swap(MY_ROOMS_SCREEN_ID, MY_ROOMS_HREF, state);
}

/** 「청소 현황」도 같은 규칙이다 — 그 주소(쿼리가 달라도)를 보는 웹 자리가 있으면 미룬다. */
export function cleaningBoardSwap(state: SwapState): string[] | null {
  return swap(CLEANING_BOARD_SCREEN_ID, CLEANING_BOARD_HREF, state);
}

function swap(screen: string, href: string, { toNative, active, activePath, path, sheet, writing, opened }: SwapState): string[] | null {
  const watching = active === screen || pathOf(activePath) === href;
  if (watching || writing || sheet) return null;
  if (toNative && path !== undefined && pathOf(path) !== href) return null;
  return opened.filter((id) => id !== screen);
}
