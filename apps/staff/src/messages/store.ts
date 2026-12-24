// 손님 메시지 화면의 상태 — 목록 · 검색 · 열린 대화 · 실시간을 한곳에서. 순수 로직(호출 · 시계 · 실시간은 밖에서 넣는다).
//
// 지키는 것:
//  - **세대**: 회사 바꾸기 · 로그아웃 · 401 · 403 이면 구독을 먼저 끊고(`live.stop`) 세대를 올린 뒤 메모리를 비운다.
//    세대가 바뀐 뒤 도착한 응답 · 신호 · 타이머는 아무것도 바꾸지 않는다 — 다른 사람 · 다른 회사 화면에 닿지 않는다.
//  - **순서**: 목록은 `inboxReducer` 의 요청 번호로, 검색 · 필터는 「마지막 것만」으로 늦은 옛 응답을 버린다.
//  - **남기지 않기**: 본문 · 손님 정보는 이 메모리에만 있다(기기 저장소 · 로그에 쓰지 않는다). 검색어는 주소가 아니라 몸통으로 보낸다.
//  - 403 은 errorKey 하나에 기대지 않는다(소속 정지는 `needs_profile` 등으로도 온다) — 비우고 앱 틀의 `/me` 확인에 맡긴다.
import type { ApiRequest, ApiResult } from '../core/api';
import {
  APP_API_ERROR_STATUS,
  GUEST_MESSAGES_LIMITS,
  GUEST_ROWS_PATH,
  GUEST_SEARCH_PATH,
  guestConversationListPath,
  guestConversationMorePath,
  guestConversationPath,
  guestLiveEffect,
  newGuestIdempotencyKey,
  parseGuestLiveSignal,
  type AppGuestConversationListSuccess,
  type AppGuestConversationMoreSuccess,
  type AppGuestConversationSuccess,
  type AppGuestLive,
  type AppGuestRowsRequest,
  type AppGuestRowsSuccess,
  type AppGuestSearchRequest,
  type AppGuestSearchSuccess,
  type AppGuestThread,
} from '../core/contract';

import { inboxReducer, initialInbox, type InboxAction, type InboxList, type InboxState } from './inbox';
import { createLiveBatcher } from './live';
import { DEFAULT_FILTER, filterKeyOf, normalizeSearchQuery, statusIncludesDone, type InboxFilter } from './model';
import type { LiveManager } from './realtime';
import { MEDIA_EXPIRY_MARGIN_MS, createKeyedSingleFlight, mediaExpired, mergeThread } from './thread';
import { createWriter } from './write';

export const SEARCH_DEBOUNCE_MS = 300;
export const SEARCH_LIVE_GAP_MS = 5_000;
export const LIVE_FLUSH_MS = 250;
/** 연결이 끊겨 못 읽었을 때 스스로 다시 읽는 간격(2초부터 두 배씩, 30초까지). */
export const HEAL_BASE_MS = 2_000;
export const HEAL_MAX_MS = 30_000;

export type ListPhase = 'idle' | 'loading' | 'ready' | 'error' | 'offline' | 'denied' | 'maintenance';
export type Stale = 'offline' | 'error' | null;
export type SearchResult = AppGuestSearchSuccess['results'][number];

export type MessagesState = {
  organizationId: string | null;
  filter: InboxFilter;
  listPhase: ListPhase;
  list: InboxList | null;
  /** 사용자가 당겨서 다시 읽는 중. */
  refreshing: boolean;
  more: 'idle' | 'loading' | 'failed';
  /** 받은 목록은 있는데 마지막 다시 읽기가 실패했다. */
  stale: Stale;
  search: {
    /** 입력 칸의 글자 그대로. */
    query: string;
    /** 다듬은 검색어 — null 이면 검색이 꺼져 있다. */
    active: string | null;
    phase: 'idle' | 'loading' | 'ready' | 'error' | 'offline';
    results: SearchResult[];
    truncated: boolean;
    bodyRecentOnly: boolean;
  };
  thread: {
    id: string | null;
    phase: 'idle' | 'loading' | 'ready' | 'error' | 'offline' | 'missing';
    data: AppGuestThread | null;
    stale: Stale;
    /** 사진 다시 읽기가 끝날 때마다 오른다 — 사진 칸이 대체 모양으로 바꿀지 다시 본다. */
    mediaEpoch: number;
  };
  /** 메뉴 배지 숫자 — 서버가 못 셌으면 앞의 값을 둔다. */
  navAwaitingCount: number | null;
};

const EMPTY_SEARCH: MessagesState['search'] = { query: '', active: null, phase: 'idle', results: [], truncated: false, bodyRecentOnly: false };
const EMPTY_THREAD: MessagesState['thread'] = { id: null, phase: 'idle', data: null, stale: null, mediaEpoch: 0 };

function initialState(): MessagesState {
  return {
    organizationId: null,
    filter: DEFAULT_FILTER,
    listPhase: 'idle',
    list: null,
    refreshing: false,
    more: 'idle',
    stale: null,
    search: EMPTY_SEARCH,
    thread: EMPTY_THREAD,
    navAwaitingCount: null,
  };
}

export type MessagesStoreDeps = {
  /** `core/api` 의 호출 — `path` 는 `/api/app/v1/` 뒤쪽. */
  call: <T>(request: ApiRequest) => Promise<ApiResult<T>>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  live: LiveManager;
  /** 401 · 403 을 받았다 — 앱 틀이 `/me` 로 로그인 · 정지 · 권한을 다시 확인한다. */
  onSessionDoubt: () => void;
  /** 메모리를 비울 때마다 — 화면 쪽이 받아 둔 손님 사진(메모리 캐시)도 버린다. */
  forgetMedia?: () => void;
  /** 답장의 중복 방지 키 — 없으면 계약의 `newGuestIdempotencyKey`. */
  newKey?: () => string;
  /** 답장에 실려 간 사진 — 그 대화를 떠나 있어도 알린다(사진 쪽이 임시 파일을 치운다). */
  onPhotosSent?: (conversationId: string, photoIds: readonly string[]) => void;
  /** 서버가 사진이 없다고 답장을 거절했다 — 사진 쪽이 그 장들을 다시 올릴 수 있게 돌린다. */
  onPhotosMissing?: (conversationId: string, photoIds: readonly string[]) => void;
};

const API_PREFIX = '/api/app/v1/';
const rel = (path: string) => (path.startsWith(API_PREFIX) ? path.slice(API_PREFIX.length) : path);

type Failure = 'unauthorized' | 'denied' | 'missing' | 'offline' | 'maintenance' | 'error';

function failureOf(result: Exclude<ApiResult<unknown>, { kind: 'ok' } | { kind: 'aborted' }>): Failure {
  if (result.kind === 'network') return 'offline';
  if (result.kind === 'maintenance') return 'maintenance';
  if (result.errorKey === 'unauthorized') return 'unauthorized';
  if (result.errorKey === 'not_found') return 'missing';
  return APP_API_ERROR_STATUS[result.errorKey] === 403 ? 'denied' : 'error';
}

export function createMessagesStore(deps: MessagesStoreDeps) {
  let state = initialState();
  let inbox: InboxState = initialInbox(null);
  let gen = 0;
  let seq = 0;
  let latestList = 0;
  let searchSeq = 0;
  let searchTimer: unknown = null;
  let searchLiveAt = 0;
  let searchLiveTimer: unknown = null;
  let mediaTimer: unknown = null;
  let mediaExpiresAt: string | null = null;
  let freshMedia = false;
  /** 못 불러와서 다시 읽어 본 사진(정본 주소) — 대화마다 한 번만 다시 읽는다. */
  let retriedMedia = new Set<string>();
  let mediaRetrying = false;
  let healTimer: unknown = null;
  let healAttempt = 0;
  let background = false;
  /** 손님 메시지 화면이 안 보인다(다른 탭 · 다른 화면) — 끊김 다시 읽기를 멈춘다. 실시간 신호는 그대로 받는다. */
  let hidden = false;
  let liveTopic: string | null = null;
  /** 401 을 받은 뒤 아직 성공한 응답이 없다 — 한 번은 다시 들어가 보고, 또 401 이면 오류 화면에 선다(되풀이 없음). */
  let doubted = false;
  let controllers = new Set<AbortController>();
  let listControl: AbortController | null = null;
  let searchControl: AbortController | null = null;
  let threadControl: AbortController | null = null;
  const listeners = new Set<() => void>();

  function set(patch: Partial<MessagesState>) {
    state = { ...state, ...patch };
    syncHeal();
    for (const listener of [...listeners]) listener();
  }

  const listOffline = () => state.stale === 'offline' || state.listPhase === 'offline';
  const threadOffline = () => state.thread.stale === 'offline' || state.thread.phase === 'offline';

  /**
   * 연결이 끊겨 못 읽은 것이 있으면 간격을 늘려 가며 스스로 다시 읽는다. 소켓이 살아 있는 짧은 끊김에는 「다시 붙기」가
   * 오지 않고 다음 신호도 언제 올지 모른다 — 그대로 두면 놓친 메시지가 끝내 안 보인다. 서버 오류(5xx)는 여기서 되풀이하지 않는다.
   */
  function syncHeal() {
    if (!listOffline() && !threadOffline()) {
      if (healTimer !== null) deps.clearTimer(healTimer);
      healTimer = null;
      healAttempt = 0;
      return;
    }
    if (healTimer !== null || background || hidden || !state.organizationId) return;
    const mine = gen;
    const ms = Math.min(HEAL_MAX_MS, HEAL_BASE_MS * 2 ** healAttempt);
    healAttempt += 1;
    healTimer = deps.setTimer(() => {
      healTimer = null;
      if (mine !== gen || background || hidden) return;
      if (listOffline()) void loadList(false);
      if (threadOffline()) void refreshThread();
    }, ms);
  }

  function control(): AbortController {
    const controller = new AbortController();
    controllers.add(controller);
    return controller;
  }

  async function call<T>(request: ApiRequest, controller: AbortController): Promise<ApiResult<T>> {
    try {
      const result = await deps.call<T>({ ...request, signal: controller.signal });
      if (result.kind === 'ok') doubted = false;
      return result;
    } finally {
      controllers.delete(controller);
    }
  }

  function dispatch(action: InboxAction, patch: Partial<MessagesState> = {}) {
    inbox = inboxReducer(inbox, action);
    set({ ...patch, list: inbox.list });
  }

  const batcher = createLiveBatcher({
    maxKeys: GUEST_MESSAGES_LIMITS.liveMaxKeys,
    flushMs: LIVE_FLUSH_MS,
    setTimer: deps.setTimer,
    clearTimer: deps.clearTimer,
    onRows: (ids) => void readRows(ids),
    onReload: () => void loadList(false),
    onThread: () => void refreshThread(),
  });

  function clearTimers() {
    for (const timer of [searchTimer, searchLiveTimer, mediaTimer, healTimer]) if (timer !== null) deps.clearTimer(timer);
    healTimer = null;
    healAttempt = 0;
    searchTimer = null;
    searchLiveTimer = null;
    mediaTimer = null;
  }

  /** 구독 끊기 → 세대 올림 → 진행 중인 요청 · 타이머 버림 → 메모리 비움. 순서가 약속이다. */
  function drop(next: MessagesState) {
    deps.live.stop();
    liveTopic = null;
    gen += 1;
    batcher.clear();
    for (const controller of controllers) controller.abort();
    controllers = new Set();
    listControl = null;
    searchControl = null;
    threadControl = null;
    clearTimers();
    inbox = initialInbox(null);
    mediaExpiresAt = null;
    freshMedia = false;
    retriedMedia = new Set();
    mediaRetrying = false;
    searchLiveAt = 0;
    deps.forgetMedia?.();
    writer.drop();
    state = next;
    for (const listener of [...listeners]) listener();
  }

  /** 앱 틀이 부른다(회사 바꾸기 · 로그아웃 · 세션 끝). */
  function leave() {
    doubted = false;
    drop(initialState());
  }

  /** 응답이 실패했을 때 — 로그인 · 권한이 흔들리면 비우고 앱 틀에 맡긴다. 그 밖은 부른 쪽이 화면 상태를 정한다. */
  function sessionFailure(failure: Failure): boolean {
    if (failure === 'unauthorized') {
      // 처음이면 비우기만 한다 — 확인(`/me`) 뒤에도 세션이 준비 상태면 문지기(`gate.ts`)가 다시 들어온다.
      // 그래도 또 401 이면 같은 회사의 오류 화면에 선다(「다시 불러오기」가 있다). 끝없이 되풀이하지 않는다.
      const again = doubted;
      doubted = true;
      drop(again ? { ...initialState(), organizationId: state.organizationId, filter: state.filter, listPhase: 'error' } : initialState());
      deps.onSessionDoubt();
      return true;
    }
    if (failure === 'denied') {
      drop({ ...initialState(), organizationId: state.organizationId, filter: state.filter, listPhase: 'denied' });
      deps.onSessionDoubt();
      return true;
    }
    return false;
  }

  /**
   * 쓰기 — 같은 세대 규칙을 탄다: `drop` 이 세대를 올리고 진행 중인 쓰기를 끊으며 쓰던 글 · 키를 버린다.
   * 쓰기의 403 `forbidden` 은 「답장 권한이 없다」일 수 있어 읽던 화면은 두고 권한만 다시 확인한다.
   */
  const writer = createWriter({
    call: (request, signal) => {
      const controller = control();
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', () => controller.abort());
      return call(request, controller);
    },
    epoch: () => gen,
    ready: () => state.organizationId !== null,
    newKey: deps.newKey ?? newGuestIdempotencyKey,
    sessionFailure: (result) => {
      if (result.kind !== 'error') return false;
      if (result.errorKey === 'forbidden') {
        deps.onSessionDoubt();
        return false;
      }
      const failure = failureOf(result);
      return failure === 'unauthorized' || failure === 'denied' ? sessionFailure(failure) : false;
    },
    reread: (conversationId) => (state.thread.id === conversationId ? refreshThread() : Promise.resolve()),
    thread: () => state.thread.data,
    photosSent: (conversationId, photoIds) => deps.onPhotosSent?.(conversationId, photoIds),
    photosMissing: (conversationId, photoIds) => deps.onPhotosMissing?.(conversationId, photoIds),
  });

  function nav(count: number | undefined): Partial<MessagesState> {
    return typeof count === 'number' ? { navAwaitingCount: count } : {};
  }

  // ── 실시간 ─────────────────────────────────────────────────────────────────────────────────────

  function ensureLive(live: AppGuestLive) {
    if (!state.organizationId || live.organizationId.toLowerCase() !== state.organizationId.toLowerCase()) return;
    if (liveTopic === live.topic) return;
    if (liveTopic) deps.live.stop();
    liveTopic = live.topic;
    const mine = gen;
    deps.live.start(live, {
      onSignal: (payload) => {
        if (mine !== gen) return;
        const parsed = parseGuestLiveSignal(payload, live.organizationId);
        if (!parsed) return;
        const effect = guestLiveEffect(parsed);
        const { id, data } = state.thread;
        const thread =
          id !== null &&
          (effect.threadConversationId === id ||
            (effect.providerBookingId !== null && data?.reservation.bookingNumber === effect.providerBookingId) ||
            (effect.autoRunId !== null && !!data?.autoRuns.some((run) => run.id === effect.autoRunId)));
        batcher.push({ listId: effect.listConversationId, thread });
        if (effect.listConversationId && state.search.active) searchFromLive();
      },
      onCatchUp: () => {
        if (mine !== gen) return;
        void loadList(false);
        void refreshThread();
        if (state.search.active) searchFromLive();
      },
    });
  }

  // ── 목록 ───────────────────────────────────────────────────────────────────────────────────────

  async function loadList(byUser: boolean): Promise<void> {
    if (!state.organizationId) return;
    const mine = gen;
    const filter = state.filter;
    const key = filterKeyOf(filter);
    const mySeq = (seq += 1);
    latestList = mySeq;
    listControl?.abort();
    const controller = (listControl = control());
    set({ listPhase: inbox.list ? state.listPhase : 'loading', refreshing: byUser && !!inbox.list ? true : state.refreshing });
    const result = await call<AppGuestConversationListSuccess>(
      { method: 'GET', path: rel(guestConversationListPath({ ...filter, doneUntil: inbox.list && inbox.paged ? inbox.list.doneCursor : null })) },
      controller,
    );
    if (mine !== gen || key !== filterKeyOf(state.filter)) return;
    const latest = mySeq === latestList;
    if (result.kind === 'aborted') return;
    if (result.kind === 'ok') {
      const { data } = result;
      ensureLive(data.live);
      dispatch(
        {
          type: 'replace',
          seq: mySeq,
          keepPaged: true,
          list: { rows: data.rows, awaitingCount: data.awaitingCount, buildings: data.buildings, doneCursor: data.doneCursor, doneHasMore: data.doneHasMore },
        },
        { listPhase: 'ready', ...(latest ? { refreshing: false, stale: null } : {}), ...nav(data.navAwaitingCount) },
      );
      return;
    }
    const failure = failureOf(result);
    if (sessionFailure(failure) || !latest) return;
    if (inbox.list) set({ refreshing: false, stale: failure === 'offline' ? 'offline' : 'error' });
    else set({ refreshing: false, listPhase: failure === 'offline' ? 'offline' : failure === 'maintenance' ? 'maintenance' : 'error' });
  }

  async function readRows(ids: string[]): Promise<void> {
    const list = inbox.list;
    if (!state.organizationId || !list || ids.length === 0) return;
    const mine = gen;
    const filter = state.filter;
    const key = filterKeyOf(filter);
    const mySeq = (seq += 1);
    inbox = inboxReducer(inbox, { type: 'claim', ids, seq: mySeq });
    const body: AppGuestRowsRequest = { ids, ...filter, doneCursor: list.doneCursor, doneHasMore: list.doneHasMore };
    const result = await call<AppGuestRowsSuccess>({ method: 'POST', path: rel(GUEST_ROWS_PATH), body }, control());
    if (mine !== gen || key !== filterKeyOf(state.filter) || result.kind === 'aborted') return;
    if (result.kind === 'ok') {
      dispatch({ type: 'rows', seq: mySeq, result: result.data }, nav(result.data.navAwaitingCount));
      // 묵었다고 표시된 채였다면 서버에 다시 닿은 것이다 — 줄만으로는 놓친 변화를 모르니 통째로 다시 읽어 알림을 지운다.
      if (state.stale !== null) void loadList(false);
      return;
    }
    const failure = failureOf(result);
    if (sessionFailure(failure)) return;
    // 줄 읽기를 놓쳤다 — 보이는 줄이 묵었다고 알린다. 끊김이면 스스로 다시 읽고(`syncHeal`), 다음 신호 · 다시 붙기 · 당겨서 다시 읽기도 메운다.
    set({ stale: failure === 'offline' ? 'offline' : 'error' });
  }

  async function loadMore(): Promise<void> {
    const list = inbox.list;
    if (!list || state.more === 'loading' || !list.doneHasMore || !list.doneCursor || !statusIncludesDone(state.filter.status)) return;
    const mine = gen;
    const filter = state.filter;
    const key = filterKeyOf(filter);
    const mySeq = (seq += 1);
    const from = list.doneCursor;
    const sinceReplace = inbox.replaceSeq;
    set({ more: 'loading' });
    const result = await call<AppGuestConversationMoreSuccess>({ method: 'GET', path: rel(guestConversationMorePath({ ...filter, cursor: from })) }, control());
    if (mine !== gen || key !== filterKeyOf(state.filter) || result.kind === 'aborted') return;
    if (result.kind === 'ok') {
      dispatch({ type: 'appendDone', seq: mySeq, sinceReplace, from, page: result.data }, { more: 'idle' });
      return;
    }
    if (!sessionFailure(failureOf(result))) set({ more: 'failed' });
  }

  // ── 검색 ───────────────────────────────────────────────────────────────────────────────────────

  async function runSearch(query: string, quiet: boolean): Promise<void> {
    if (!state.organizationId) return;
    const mine = gen;
    const mySeq = (searchSeq += 1);
    searchLiveAt = deps.now();
    searchControl?.abort();
    const controller = (searchControl = control());
    if (!quiet) set({ search: { ...state.search, active: query, phase: 'loading' } });
    // 검색어(손님 이름 · 전화번호일 수 있다)는 몸통으로만 — 주소 · 로그에 남기지 않는다.
    const body: AppGuestSearchRequest = { q: query, building: state.filter.building, channel: state.filter.channel };
    const result = await call<AppGuestSearchSuccess>({ method: 'POST', path: rel(GUEST_SEARCH_PATH), body }, controller);
    if (mine !== gen || mySeq !== searchSeq || state.search.active !== query || result.kind === 'aborted') return;
    if (result.kind === 'ok') {
      const { results, truncated, bodyRecentOnly } = result.data;
      set({ search: { ...state.search, phase: 'ready', results, truncated, bodyRecentOnly } });
      return;
    }
    const failure = failureOf(result);
    if (sessionFailure(failure) || quiet) return;
    set({ search: { ...state.search, phase: failure === 'offline' ? 'offline' : 'error', results: [] } });
  }

  /** 실시간으로 바뀐 줄이 검색 결과에도 있을 수 있다 — 5초에 한 번만 조용히 다시 찾는다. */
  function searchFromLive() {
    if (searchLiveTimer !== null) return;
    const mine = gen;
    const wait = Math.max(0, searchLiveAt + SEARCH_LIVE_GAP_MS - deps.now());
    searchLiveTimer = deps.setTimer(() => {
      searchLiveTimer = null;
      if (mine !== gen || !state.search.active || state.search.phase === 'loading') return;
      void runSearch(state.search.active, true);
    }, wait);
  }

  function setSearch(raw: string) {
    if (!state.organizationId) return;
    const query = normalizeSearchQuery(raw);
    if (searchTimer !== null) deps.clearTimer(searchTimer);
    searchTimer = null;
    if (!query) {
      searchSeq += 1;
      searchControl?.abort();
      set({ search: { ...EMPTY_SEARCH, query: raw } });
      return;
    }
    if (query === state.search.active) {
      set({ search: { ...state.search, query: raw } });
      return;
    }
    set({ search: { ...state.search, query: raw, active: query, phase: 'loading' } });
    const mine = gen;
    searchTimer = deps.setTimer(() => {
      searchTimer = null;
      if (mine === gen && state.search.active === query) void runSearch(query, false);
    }, SEARCH_DEBOUNCE_MS);
  }

  // ── 열린 대화 ──────────────────────────────────────────────────────────────────────────────────

  function armMedia() {
    if (mediaTimer !== null) deps.clearTimer(mediaTimer);
    mediaTimer = null;
    if (!mediaExpiresAt) return;
    const at = Date.parse(mediaExpiresAt);
    if (!Number.isFinite(at)) return;
    const mine = gen;
    mediaTimer = deps.setTimer(
      () => {
        mediaTimer = null;
        if (mine === gen) checkMedia();
      },
      Math.max(1_000, at - MEDIA_EXPIRY_MARGIN_MS - deps.now()),
    );
  }

  /** 들고 있는 사진 주소가 끝났으면 대화를 다시 읽어 새 주소로 바꾼다. */
  function checkMedia() {
    if (!state.thread.id || !mediaExpired(mediaExpiresAt, deps.now())) return;
    freshMedia = true;
    void refreshThread();
  }

  const threadKey = (id: string) => `${gen}:${id}`;
  const threadIdOf = (key: string) => key.slice(key.indexOf(':') + 1);
  const threadCurrent = (key: string) => state.thread.id !== null && key === threadKey(state.thread.id);

  const readThread = createKeyedSingleFlight<string, ApiResult<AppGuestConversationSuccess>>(
    (key) => {
      threadControl?.abort();
      const controller = (threadControl = control());
      return call<AppGuestConversationSuccess>({ method: 'GET', path: rel(guestConversationPath(threadIdOf(key))) }, controller);
    },
    (_key, result) => {
      if (result.kind === 'aborted') return;
      const held = state.thread;
      if (result.kind === 'ok') {
        const { data } = result;
        const fresh = freshMedia || mediaExpired(mediaExpiresAt, deps.now());
        freshMedia = false;
        ensureLive(data.live);
        const merged = mergeThread(held.data, data.thread, { freshMedia: fresh });
        // 살아 있는 주소는 그대로 들고 있으니 만료 시각도 앞의 것을 둔다(더 이른 쪽).
        const keep = !fresh && held.data !== null && mediaExpiresAt !== null;
        if (!keep || (data.mediaExpiresAt !== null && Date.parse(data.mediaExpiresAt) < Date.parse(mediaExpiresAt as string))) {
          mediaExpiresAt = data.mediaExpiresAt;
        }
        armMedia();
        if (merged !== held.data || held.phase !== 'ready' || held.stale !== null || typeof data.navAwaitingCount === 'number') {
          set({ thread: { ...held, phase: 'ready', data: merged, stale: null }, ...nav(data.navAwaitingCount) });
        }
        return;
      }
      const failure = failureOf(result);
      if (sessionFailure(failure)) return;
      if (failure === 'missing') {
        mediaExpiresAt = null;
        set({ thread: { ...held, phase: 'missing', data: null, stale: null } });
      } else if (held.data) {
        set({ thread: { ...held, stale: failure === 'offline' ? 'offline' : 'error' } });
      } else {
        set({ thread: { ...held, phase: failure === 'offline' ? 'offline' : 'error' } });
      }
    },
    threadCurrent,
  );

  function refreshThread(): Promise<void> {
    return state.thread.id && state.organizationId ? readThread(threadKey(state.thread.id)) : Promise.resolve();
  }

  function forgetThread() {
    threadControl?.abort();
    threadControl = null;
    if (mediaTimer !== null) deps.clearTimer(mediaTimer);
    mediaTimer = null;
    mediaExpiresAt = null;
    freshMedia = false;
    retriedMedia = new Set();
    mediaRetrying = false;
  }

  /**
   * 사진을 못 불러왔다(채널이 준 주소는 `mediaExpiresAt` 보다 일찍 끝날 수 있다). 그 사진으로는 처음이면 대화를 한 번 다시 읽어
   * 새 주소를 받는다. 이미 해 봤으면 더 읽지 않는다 — 화면은 대체 모양을 그린다. 끝없이 되풀이되지 않는다.
   */
  function imageFailed(sourceUrl: string): 'retrying' | 'gave-up' {
    const id = state.thread.id;
    if (!id) return 'gave-up';
    if (retriedMedia.has(sourceUrl)) return mediaRetrying ? 'retrying' : 'gave-up';
    retriedMedia.add(sourceUrl);
    if (mediaRetrying) return 'retrying';
    mediaRetrying = true;
    freshMedia = true;
    const mine = gen;
    void refreshThread().then(() => {
      if (mine !== gen || state.thread.id !== id) return;
      mediaRetrying = false;
      set({ thread: { ...state.thread, mediaEpoch: state.thread.mediaEpoch + 1 } });
    });
    return 'retrying';
  }

  return {
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** 화면에 들어왔다 — 회사가 바뀌었으면 먼저 비운다. 같은 회사면 받은 것을 그대로 둔다. */
    enter(organizationId: string) {
      if (state.organizationId === organizationId && state.listPhase !== 'idle' && state.listPhase !== 'denied') return;
      if (state.organizationId !== organizationId) drop({ ...initialState(), organizationId });
      void loadList(false);
    },
    leave,

    setFilter(patch: Partial<InboxFilter>) {
      const filter = { ...state.filter, ...patch };
      if (filterKeyOf(filter) === filterKeyOf(state.filter)) return;
      inbox = initialInbox(null);
      set({ filter, list: null, listPhase: 'loading', refreshing: false, more: 'idle', stale: null });
      void loadList(false);
      if (state.search.active) void runSearch(state.search.active, false);
    },

    reload: () => loadList(true),
    loadMore,
    setSearch,
    /** 검색이 실패했을 때 같은 말로 다시 찾는다. */
    retrySearch() {
      if (state.search.active) void runSearch(state.search.active, false);
    },

    openThread(id: string) {
      if (!state.organizationId || state.thread.id === id) return;
      forgetThread();
      set({ thread: { ...EMPTY_THREAD, id, phase: 'loading' } });
      void refreshThread();
    },
    closeThread() {
      if (state.thread.id === null) return;
      forgetThread();
      set({ thread: EMPTY_THREAD });
    },
    refreshThread,
    checkMedia,
    imageFailed,

    /** 앱으로 돌아왔다 — 그 사이 놓친 것을 메운다. */
    resumed() {
      background = false;
      deps.live.resumed();
      if (!state.organizationId || state.listPhase === 'denied' || state.listPhase === 'idle') return;
      if (mediaExpired(mediaExpiresAt, deps.now())) freshMedia = true;
      void loadList(false);
      void refreshThread();
    },

    /** 앱이 뒤로 갔다 — 실시간의 갱신 · 다시 붙기 타이머를 멈춘다. */
    paused() {
      background = true;
      if (healTimer !== null) deps.clearTimer(healTimer);
      healTimer = null;
      deps.live.paused();
    },

    /** 손님 메시지 화면이 보이는가 — 안 보이면 끊김 다시 읽기를 멈추고, 다시 보이면 못 읽은 것을 바로 한 번 읽는다. */
    shown(visible: boolean) {
      if (hidden === !visible) return;
      hidden = !visible;
      if (hidden) {
        if (healTimer !== null) deps.clearTimer(healTimer);
        healTimer = null;
        return;
      }
      if (background || !state.organizationId) return;
      healAttempt = 0;
      if (listOffline()) void loadList(false);
      if (threadOffline()) void refreshThread();
    },

    writer,

    /** 접근 토큰이 바뀌었다 — 실시간에 새 토큰을 넣는다. */
    tokenChanged: () => deps.live.tokenChanged(),
  };
}

export type MessagesStore = ReturnType<typeof createMessagesStore>;
