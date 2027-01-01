// 「업무 요청」 — 목록 하나 · 열린 상세 하나 · 그 상세의 사진 보기 주소. 읽기만 한다(처리 · 삭제 · 새로 쓰기는 웹 화면).
//
// 주인(회사 + 사람)이 바뀌거나 나가면 전부 비운다 — 줄 · 상세 · 사진 주소는 메모리에만 있고 기기에 남기지 않는다.
// 기간만 서버가 거른다(`range`). 종류 · 내 요청 · 상태 · 건물은 화면이 받은 줄에서 거른다(`view.ts`).
// 사진 주소는 5분짜리다 — 만료 전에 다시 받고, 그림이 안 뜨면(`photoFailed`) 한 번 더 받는다. 주소는 기록하지 않는다.
// 실시간은 응답의 `live.sources`(표 변경) 그대로 — 모두 이 회사 것일 때만 듣는다. 신호는 「다시 읽어라」일 뿐이다.
import type { ApiRequest, ApiResult } from '../core/api';
import { APP_API_ERROR_STATUS, REQUEST_PHOTO_URLS_MAX } from '../core/contract';
import { NO_RANGE, requestKey, requestsQuery, sameRange, type RequestRange, type RequestRef } from '../core/requests';
import type { ServerClock } from '../home/serverClock';
import type { SessionState } from '../core/session';
import { sessionOrganization } from '../messages/gate';
import type { LiveManager } from '../messages/realtime';

import { parsePhotoUrls, parseRequestDetail, parseRequests, photoPathsOf, type RequestDetail, type RequestsData } from './parse';
import { keepSections } from './view';

export const REQUESTS_HEAL_BASE_MS = 5_000;
export const REQUESTS_HEAL_MAX_MS = 60_000;
/** 신호가 몰려와도 이만큼에 한 번만 다시 읽는다. */
export const REQUESTS_SIGNAL_MS = 1_500;
/** 사진 주소가 끝나기 이만큼 전에 다시 받는다. */
export const PHOTO_RENEW_MARGIN_MS = 30_000;
/** 같은 사진이 거듭 안 떠도 이 간격 안에는 한 번만 다시 받는다. */
export const PHOTO_RETRY_GAP_MS = 10_000;
/** 사진 주소를 못 받으면 스스로 다시 묻는 간격 — 실패할 때마다 두 배, 이 상한까지. */
export const PHOTO_HEAL_BASE_MS = 5_000;
export const PHOTO_HEAL_MAX_MS = 60_000;

export type RequestsFailure = 'offline' | 'maintenance' | 'error';
/** `url: null` — 볼 수 없는 사진(자리 표시). `until` — 이 주소를 쓸 수 있는 끝(기기 시계). */
export type PhotoEntry = { url: string | null; until: number };

export type RequestDetailState = {
  ref: RequestRef | null;
  phase: 'idle' | 'loading' | 'ready' | 'missing' | 'denied' | RequestsFailure;
  data: RequestDetail | null;
  /** 보이는 상세는 있는데 마지막 다시 읽기가 실패했다. */
  stale: RequestsFailure | null;
};

export type RequestsState = {
  /** 이 자료의 주인(회사 + 사람). */
  owner: string | null;
  phase: 'idle' | 'loading' | 'ready' | 'denied' | RequestsFailure;
  data: RequestsData | null;
  /** 서버에 물은 기간. */
  range: RequestRange;
  refreshing: boolean;
  /** 보이는 자료는 있는데 마지막 다시 읽기가 (전부 또는 한 구역) 실패했다. */
  stale: RequestsFailure | null;
  detail: RequestDetailState;
  photos: Readonly<Record<string, PhotoEntry>>;
};

const NO_DETAIL: RequestDetailState = { ref: null, phase: 'idle', data: null, stale: null };
const NO_PHOTOS: Readonly<Record<string, PhotoEntry>> = {};
const IDLE: RequestsState = { owner: null, phase: 'idle', data: null, range: NO_RANGE, refreshing: false, stale: null, detail: NO_DETAIL, photos: NO_PHOTOS };

type Deps = {
  clock: ServerClock;
  call(request: ApiRequest): Promise<ApiResult<unknown>>;
  /** 표 변경을 듣는 쪽(`home/live.ts` 의 `tablesClient`). */
  live: LiveManager;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** 401 — 세션을 조용히 다시 확인해 달라. */
  onSessionDoubt(): void;
};

const lost = (): ApiResult<unknown> => ({ kind: 'network' });
const failureOf = (result: ApiResult<unknown>): RequestsFailure => (result.kind === 'network' ? 'offline' : result.kind === 'maintenance' ? 'maintenance' : 'error');
const statusOf = (result: ApiResult<unknown>) => (result.kind === 'error' ? APP_API_ERROR_STATUS[result.errorKey] : null);

/** 이 회사의 표 변경만 — 하나라도 다른 회사 것 · 거르지 않은 것이면 아무것도 듣지 않는다(막는 것은 서버 RLS 이고 이것은 한 겹 더다). */
export function liveTablesOf(data: RequestsData | null, owner: string | null): { table: string; filter: string }[] | null {
  const organizationId = owner?.split(':')[0];
  const sources = data?.live.sources ?? [];
  if (!organizationId || sources.length === 0) return null;
  const mine = `organization_id=eq.${organizationId}`;
  return sources.every(({ filter }) => filter === mine) ? sources.map(({ table }) => ({ table, filter: mine })) : null;
}

export function createRequestsStore(deps: Deps) {
  let state: RequestsState = IDLE;
  const listeners = new Set<() => void>();
  /** 주인이 바뀔 때마다 올린다 — 옛 주인의 응답을 버린다. */
  let gen = 0;
  let current: AbortController | null = null;
  let detailCurrent: AbortController | null = null;
  let hidden = true;
  let background = false;
  let healTimer: unknown = null;
  let healAttempt = 0;
  let doubted = false;
  let signalTimer: unknown = null;
  let again = false;
  let photoTimer: unknown = null;
  /** 사진 주소를 잇달아 못 받은 횟수 · 그래서 스스로는 다시 묻지 않는 끝(기기 시계). */
  let photoFails = 0;
  let photoHoldUntil = 0;
  let detailHealTimer: unknown = null;
  let detailHealAttempt = 0;
  /** 받는 중인 사진 경로 · 마지막으로 물은 때(기기 시계). */
  const asking = new Set<string>();
  const askedAt = new Map<string, number>();

  const set = (next: RequestsState) => {
    if (next === state) return;
    state = next;
    listeners.forEach((listener) => listener());
  };
  const resting = () => hidden || background;

  function stopReads() {
    current?.abort();
    current = null;
    detailCurrent?.abort();
    detailCurrent = null;
    if (healTimer !== null) deps.clearTimer(healTimer);
    healTimer = null;
    if (detailHealTimer !== null) deps.clearTimer(detailHealTimer);
    detailHealTimer = null;
  }

  /** 열린 상세가 바뀌었다 — 재시도 횟수 · 사진 대기를 처음으로. */
  function freshDetail() {
    if (detailHealTimer !== null) deps.clearTimer(detailHealTimer);
    detailHealTimer = null;
    detailHealAttempt = 0;
    photoFails = 0;
    photoHoldUntil = 0;
  }

  function stopSignals() {
    if (signalTimer !== null) deps.clearTimer(signalTimer);
    signalTimer = null;
    again = false;
    if (photoTimer !== null) deps.clearTimer(photoTimer);
    photoTimer = null;
  }

  function quiet() {
    void load(false);
    if (state.detail.ref && state.detail.phase !== 'missing') void loadDetail(false);
  }

  function signal() {
    if (resting() || state.owner === null) return;
    if (current) again = true;
    else signalTimer ??= deps.setTimer(() => {
      signalTimer = null;
      quiet();
    }, REQUESTS_SIGNAL_MS);
  }

  function listen() {
    if (resting() || state.owner === null) return;
    const tables = liveTablesOf(state.data, state.owner);
    if (tables) deps.live.start({ topic: JSON.stringify(tables), event: '*' }, { onSignal: signal, onCatchUp: signal });
    else deps.live.stop();
  }

  function drop(next: RequestsState) {
    gen += 1;
    stopReads();
    stopSignals();
    deps.live.stop();
    healAttempt = 0;
    freshDetail();
    asking.clear();
    askedAt.clear();
    set(next);
  }

  /** 403 은 이 화면을 못 쓰는 것, 401 은 세션을 다시 확인한다 — 둘 다 자료를 비운다(청소 현황과 같다). true 면 처리했다. */
  function refused(result: ApiResult<unknown>): boolean {
    const status = statusOf(result);
    if (status !== 401 && status !== 403) return false;
    const { owner } = state;
    drop(status === 403 ? { ...IDLE, owner, phase: 'denied' } : doubted ? { ...IDLE, owner, phase: 'error' } : IDLE);
    if (status === 401) doubted = true;
    deps.onSessionDoubt();
    return true;
  }

  function heal() {
    if (healTimer !== null || resting() || state.owner === null) return;
    const wait = Math.min(REQUESTS_HEAL_MAX_MS, REQUESTS_HEAL_BASE_MS * 2 ** healAttempt);
    healAttempt += 1;
    healTimer = deps.setTimer(() => {
      healTimer = null;
      void load(false);
    }, wait);
  }

  /** 상세도 끊겼으면 목록처럼 스스로 다시 읽는다(늘어나는 간격). 보는 동안만. */
  function healDetail() {
    if (detailHealTimer !== null || resting() || state.owner === null || !state.detail.ref) return;
    const wait = Math.min(REQUESTS_HEAL_MAX_MS, REQUESTS_HEAL_BASE_MS * 2 ** detailHealAttempt);
    detailHealAttempt += 1;
    detailHealTimer = deps.setTimer(() => {
      detailHealTimer = null;
      void loadDetail(false);
    }, wait);
  }

  async function load(byUser: boolean): Promise<void> {
    if (state.owner === null) return;
    current?.abort();
    if (healTimer !== null) deps.clearTimer(healTimer);
    healTimer = null;
    const mine = new AbortController();
    current = mine;
    const mineGen = gen;
    const range = state.range;
    set({ ...state, phase: state.data ? state.phase : 'loading', refreshing: byUser && state.data !== null });
    const sentAt = deps.clock.device();
    const result = await deps.call({ method: 'GET', path: `requests${requestsQuery(range)}`, signal: mine.signal }).catch(lost);
    if (current !== mine || mineGen !== gen) return;
    current = null;
    const more = again;
    again = false;
    if (result.kind === 'ok') {
      const parsed = parseRequests(result.data);
      if (parsed) {
        doubted = false;
        healAttempt = 0;
        deps.clock.sync(sentAt, Date.parse(parsed.serverNow));
        const { data, kept } = keepSections(parsed, state.data);
        set({ ...state, phase: 'ready', data, refreshing: false, stale: kept ? 'error' : null });
        listen();
        if (more) signal();
        return;
      }
    } else if (result.kind === 'aborted') {
      set({ ...state, refreshing: false });
      return;
    } else if (refused(result)) return;
    const failure = result.kind === 'ok' ? 'error' : failureOf(result);
    set(state.data ? { ...state, refreshing: false, stale: failure } : { ...state, phase: failure, refreshing: false });
    if (failure === 'offline') heal();
  }

  async function loadDetail(byUser: boolean): Promise<void> {
    const ref = state.detail.ref;
    if (state.owner === null || !ref) return;
    detailCurrent?.abort();
    if (detailHealTimer !== null) deps.clearTimer(detailHealTimer);
    detailHealTimer = null;
    const mine = new AbortController();
    detailCurrent = mine;
    const mineGen = gen;
    if (byUser || !state.detail.data) set({ ...state, detail: { ...state.detail, phase: state.detail.data ? state.detail.phase : 'loading' } });
    const result = await deps.call({ method: 'GET', path: `requests/${requestKey(ref)}`, signal: mine.signal }).catch(lost);
    if (detailCurrent !== mine || mineGen !== gen) return;
    detailCurrent = null;
    if (result.kind === 'aborted') return;
    if (result.kind === 'ok') {
      const parsed = parseRequestDetail(ref.kind, result.data);
      if (parsed) {
        detailHealAttempt = 0;
        if (parsed.detail === 'missing') {
          set({ ...state, detail: { ref, phase: 'missing', data: null, stale: null }, photos: NO_PHOTOS });
          return;
        }
        set({ ...state, detail: { ref, phase: 'ready', data: parsed.detail, stale: null } });
        // 사람이 다시 읽었으면 사진도 기다리지 않고 다시 묻는다.
        if (byUser) photoHoldUntil = 0;
        void needPhotos(photoPathsOf(parsed.detail), false);
        return;
      }
    } else {
      const status = statusOf(result);
      if (status === 401) {
        refused(result);
        return;
      }
      if (status === 403) {
        set({ ...state, detail: { ref, phase: 'denied', data: null, stale: null }, photos: NO_PHOTOS });
        return;
      }
      if (status === 404) {
        set({ ...state, detail: { ref, phase: 'missing', data: null, stale: null }, photos: NO_PHOTOS });
        return;
      }
    }
    const failure = result.kind === 'ok' ? 'error' : failureOf(result);
    set({ ...state, detail: state.detail.data ? { ...state.detail, stale: failure } : { ref, phase: failure, data: null, stale: null } });
    if (failure === 'offline') healDetail();
  }

  /** 다음 만료 바로 전에 한 번 깨운다 — 상세를 보는 동안만. 못 받는 중이면 늘어나는 대기가 끝난 뒤에만 깨운다(1초마다 묻지 않는다). */
  function planPhotos() {
    if (photoTimer !== null) deps.clearTimer(photoTimer);
    photoTimer = null;
    const detail = state.detail.data;
    if (resting() || !detail) return;
    const ends = photoPathsOf(detail).flatMap((path) => (state.photos[path]?.url ? [state.photos[path].until] : []));
    if (photoFails > 0) ends.push(photoHoldUntil);
    if (ends.length === 0) return;
    const now = deps.clock.device();
    photoTimer = deps.setTimer(() => {
      photoTimer = null;
      const open = state.detail.data;
      if (open) void needPhotos(photoPathsOf(open), false);
    }, Math.max(1_000, Math.min(...ends) - now, photoHoldUntil - now));
  }

  /** 주소가 없거나 곧 끝나는 사진만 받는다(`force` 면 가리지 않는다). 한 번에 `REQUEST_PHOTO_URLS_MAX` 개씩. */
  async function needPhotos(paths: readonly string[], force: boolean): Promise<void> {
    if (state.owner === null) return;
    const now = deps.clock.device();
    // 방금 못 받았다 — 스스로 묻는 것은 대기가 끝난 뒤에(사람이 누른 것 · 그림 오류는 `force`).
    if (!force && now < photoHoldUntil) return planPhotos();
    const want = [...new Set(paths)].filter((path) => !asking.has(path) && (force || !state.photos[path] || state.photos[path].until <= now));
    if (want.length === 0) return planPhotos();
    const mineGen = gen;
    want.forEach((path) => {
      asking.add(path);
      askedAt.set(path, now);
    });
    let failed = false;
    const chunks: string[][] = [];
    for (let at = 0; at < want.length; at += REQUEST_PHOTO_URLS_MAX) chunks.push(want.slice(at, at + REQUEST_PHOTO_URLS_MAX));
    await Promise.all(
      chunks.map(async (chunk) => {
        const result = await deps.call({ method: 'POST', path: 'requests/photo-urls', body: { paths: chunk } }).catch(lost);
        if (mineGen !== gen) return;
        chunk.forEach((path) => asking.delete(path));
        const parsed = result.kind === 'ok' ? parsePhotoUrls(result.data, chunk) : null;
        // 닫힌 상세의 사진은 두지 않는다.
        const open = state.detail.data ? photoPathsOf(state.detail.data) : [];
        const photos = { ...state.photos };
        if (parsed) {
          const until = deps.clock.device() + parsed.expiresInSeconds * 1000 - PHOTO_RENEW_MARGIN_MS;
          for (const { path, url } of parsed.urls) if (open.includes(path)) photos[path] = { url, until };
        } else {
          failed = true;
          // 못 받았다 — 쓰던 주소가 있으면 두고, 없으면 「볼 수 없음」 자리로(누르면 다시 받는다 · 다음 읽기 때도 다시 받는다).
          for (const path of chunk) if (open.includes(path) && !photos[path]?.url) photos[path] = { url: null, until: 0 };
        }
        set({ ...state, photos });
      }),
    );
    if (mineGen !== gen) return;
    if (failed) {
      photoFails += 1;
      photoHoldUntil = deps.clock.device() + Math.min(PHOTO_HEAL_MAX_MS, PHOTO_HEAL_BASE_MS * 2 ** (photoFails - 1));
    } else {
      photoFails = 0;
      photoHoldUntil = 0;
    }
    planPhotos();
  }

  function wake(): Promise<void> | undefined {
    if (resting() || state.owner === null) return undefined;
    if (state.phase === 'denied') return undefined;
    const reads = load(false);
    if (state.detail.ref && state.detail.phase !== 'missing' && state.detail.phase !== 'denied') void loadDetail(false);
    return reads;
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    enter(owner: string) {
      if (state.owner === owner) return;
      doubted = false;
      // 주인이 바뀌어도 보려던 상세 · 기간은 화면이 다시 알려 준다 — 여기서는 전부 비운다.
      drop({ ...IDLE, owner });
      void wake();
    },
    leave() {
      doubted = false;
      if (state.owner !== null || state.phase !== 'idle') drop(IDLE);
    },
    reload: () => {
      if (state.detail.ref && state.detail.phase !== 'missing') void loadDetail(true);
      return load(true);
    },
    /** 기간을 바꾼다 — 다른 기간의 줄을 새 기간의 것처럼 보이지 않게 비우고 다시 읽는다. */
    setRange(range: RequestRange) {
      if (sameRange(range, state.range)) return;
      set({ ...state, range, data: null, phase: state.owner === null || state.phase === 'denied' ? state.phase : 'loading', stale: null, refreshing: false });
      if (state.owner !== null && state.phase !== 'denied' && !resting()) void load(false);
    },
    /** 상세를 연다. 같은 것이 열려 있으면 그대로. */
    open(ref: RequestRef) {
      const now = state.detail.ref;
      if (now && requestKey(now) === requestKey(ref)) return;
      detailCurrent?.abort();
      detailCurrent = null;
      freshDetail();
      set({ ...state, detail: { ref, phase: 'loading', data: null, stale: null }, photos: NO_PHOTOS });
      if (!resting()) void loadDetail(true);
    },
    close() {
      if (!state.detail.ref) return;
      detailCurrent?.abort();
      detailCurrent = null;
      freshDetail();
      if (photoTimer !== null) deps.clearTimer(photoTimer);
      photoTimer = null;
      set({ ...state, detail: NO_DETAIL, photos: NO_PHOTOS });
    },
    reloadDetail: () => loadDetail(true),
    /** 그림이 안 떴다(주소가 끝났을 수 있다) — 짧은 간격 안에는 한 번만 다시 받는다. */
    photoFailed(path: string) {
      const last = askedAt.get(path);
      if (resting() || (last !== undefined && deps.clock.device() - last < PHOTO_RETRY_GAP_MS)) return;
      void needPhotos([path], true);
    },
    shown(visible: boolean) {
      if (hidden === !visible) return undefined;
      hidden = !visible;
      if (!hidden) {
        listen();
        return wake();
      }
      stopReads();
      stopSignals();
      deps.live.stop();
      set({ ...state, refreshing: false });
      return undefined;
    },
    paused() {
      background = true;
      deps.clock.paused();
      if (healTimer !== null) deps.clearTimer(healTimer);
      healTimer = null;
      if (detailHealTimer !== null) deps.clearTimer(detailHealTimer);
      detailHealTimer = null;
      stopSignals();
      deps.live.paused();
    },
    resumed() {
      if (!background) return;
      background = false;
      deps.clock.resumed();
      deps.live.resumed();
      void wake();
    },
    tokenChanged: () => deps.live.tokenChanged(),
  };
}

export type RequestsStore = ReturnType<typeof createRequestsStore>;

/** 문지기 — 화면을 쓰는 동안만 들어가고, 세션이 바뀌면 이 회사 · 이 사람으로 다시 들어간다(청소 화면과 같다). */
export function createRequestsGate(deps: { store: Pick<RequestsStore, 'enter' | 'leave'>; session: () => Pick<SessionState, 'phase' | 'switching' | 'ending'> }) {
  let wanted = false;
  const sync = () => {
    const session = deps.session();
    const organizationId = wanted ? sessionOrganization(session) : null;
    if (organizationId && session.phase.kind === 'ready') deps.store.enter(`${organizationId}:${session.phase.me.user.id}`);
  };
  return {
    want(on: boolean) {
      if (wanted === on) return;
      wanted = on;
      if (on) sync();
      else deps.store.leave();
    },
    sync,
  };
}

export type RequestsGateKeeper = ReturnType<typeof createRequestsGate>;
