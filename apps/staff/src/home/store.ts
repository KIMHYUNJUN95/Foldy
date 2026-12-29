// 네이티브 홈의 자료 — `GET /home` 과, 볼 수 있는 사람만 건물 지도(`GET /home/building-map`)를 읽고 다시 읽는다. 순수 로직(호출 · 시계 · 실시간은 밖에서 넣는다).
//
// 지키는 것:
//  - **마지막 요청만**: 사람이 부른 다시 읽기(다시 보임 · 앱 복귀 · 당김)는 앞 요청을 끊고 새로 읽는다. 늦게 온 답은 버린다 —
//    웹에서 출근하고 돌아왔는데 출근 전에 보낸 답이 덮지 않는다.
//  - **세대**: 회사 바꾸기 · 로그아웃 · 401 · 403 이면 구독 끊기 → 요청 버리기 → 비우기. 그 뒤에 온 답 · 신호 · 타이머는 아무것도 못 바꾼다.
//  - **지도는 따로**: 홈과 같은 때에 읽지만 서로 기다리지 않는다. 늦거나 실패해도 홈의 다른 구역은 그대로다.
//  - **남기지 않기**: 손님 · 직원 이름은 이 메모리에만 있다(기기 저장소 · 로그에 쓰지 않는다).
//  - 신호가 몰려도 읽기는 한 번에 하나고, 안 보이는 동안은 읽지 않는다(다시 보일 때 읽는다).
import type { ApiRequest, ApiResult } from '../core/api';
import { APP_API_ERROR_STATUS } from '../core/contract';
import type { SessionState } from '../core/session';
import { sessionOrganization } from '../messages/gate';

import { liveOfOrganization, type HomeLive } from './live';
import { parseBuildingMap, type BuildingMap } from './map/parse';
import { parseHome, type HomeData } from './parse';
import type { ServerClock } from './serverClock';

export const HOME_SIGNAL_MS = 600;
/** 연결이 끊겨 못 읽었을 때 스스로 다시 읽는 간격(두 배씩). 서버 오류는 스스로 되풀이하지 않는다. */
export const HOME_HEAL_BASE_MS = 2_000;
export const HOME_HEAL_MAX_MS = 30_000;
/** 지도만 못 읽었을 때 스스로 다시 읽는 횟수 — 서버 오류도 다시 읽으므로 끝을 둔다. */
export const HOME_MAP_HEAL_LIMIT = 5;
const healMs = (attempt: number) => Math.min(HOME_HEAL_MAX_MS, HOME_HEAL_BASE_MS * 2 ** attempt);

export type HomeFailure = 'offline' | 'maintenance' | 'error';
/** 건물 지도. `hidden` = 볼 수 없는 사람(요청도 자리도 없다). `failed` = 마지막 읽기가 실패(보던 지도가 있으면 남긴다). */
export type HomeMapState = { phase: 'hidden' | 'loading' | 'ready' | 'error'; data: BuildingMap | null; busy: boolean; failed: boolean };
export type HomeState = {
  organizationId: string | null;
  phase: 'idle' | 'loading' | 'ready' | 'denied' | HomeFailure;
  data: HomeData | null;
  /** 당겨서 다시 읽는 중. */
  refreshing: boolean;
  /** 보이는 자료는 있는데 마지막 다시 읽기가 실패했다. */
  stale: HomeFailure | null;
  map: HomeMapState;
};

const NO_MAP: HomeMapState = { phase: 'hidden', data: null, busy: false, failed: false };
const IDLE: HomeState = { organizationId: null, phase: 'idle', data: null, refreshing: false, stale: null, map: NO_MAP };

export type HomeStoreDeps = {
  /** 경과 시간의 기준(서버 시계). */
  clock: ServerClock;
  call: (request: ApiRequest) => Promise<ApiResult<unknown>>;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  live: HomeLive;
  /** 401 · 403 — 앱 틀이 `/me` 로 로그인 · 권한을 다시 확인한다. */
  onSessionDoubt: () => void;
};

export function createHomeStore(deps: HomeStoreDeps) {
  let state = IDLE;
  const listeners = new Set<() => void>();
  let gen = 0;
  let current: AbortController | null = null;
  /** 지도를 볼 수 있는 사람인가. */
  let seesMap = false;
  let currentMap: AbortController | null = null;
  /** 지도를 읽는 중에 신호가 왔다. */
  let mapAgain = false;
  let mapTimer: unknown = null;
  let mapAttempt = 0;
  /** 횟수를 다 써서 예약하지 못했다. */
  let mapSpent = false;
  let hidden = true;
  let background = false;
  /** 읽는 중에 신호가 왔다 — 끝나면 한 번 더 읽는다. */
  let again = false;
  let signalTimer: unknown = null;
  let healTimer: unknown = null;
  let healAttempt = 0;
  /** 홈의 마지막 읽기가 실패했다. */
  let homeFailed = false;
  /** 401 뒤 다시 들어온 것인가 — 또 401 이면 되풀이하지 않고 오류로 선다. */
  let doubted = false;
  /** 지도의 401 도 같다. 홈이 읽혀도 지우지 않는다 — 지우면 홈 성공 · 지도 401 이 끝없이 돈다. */
  let mapDoubted = false;

  function set(next: HomeState) {
    state = next;
    for (const listener of [...listeners]) listener();
  }
  const resting = () => hidden || background;

  function clearTimers() {
    if (signalTimer !== null) deps.clearTimer(signalTimer);
    if (healTimer !== null) deps.clearTimer(healTimer);
    signalTimer = null;
    healTimer = null;
    clearMapTimer();
  }

  function clearMapTimer() {
    if (mapTimer !== null) deps.clearTimer(mapTimer);
    mapTimer = null;
  }

  function dropMap() {
    currentMap?.abort();
    currentMap = null;
    mapAgain = false;
    mapSpent = false;
    clearMapTimer();
  }

  /** 구독 끊기 → 요청 · 타이머 버리기 → 비우기. 순서가 약속이다. */
  function drop(next: HomeState) {
    deps.live.stop();
    gen += 1;
    current?.abort();
    current = null;
    dropMap();
    clearTimers();
    again = false;
    healAttempt = 0;
    homeFailed = false;
    set(next);
  }

  function signal() {
    // 안 보이는 동안 온 것은 버려도 된다 — 다시 보일 때 · 돌아올 때 늘 새로 읽는다.
    if (resting() || !state.organizationId) return;
    if (current) again = true;
    else signalTimer ??= deps.setTimer(() => {
      signalTimer = null;
      void load(false, false);
    }, HOME_SIGNAL_MS);
  }

  function heal() {
    if (resting() || healTimer !== null) return;
    const ms = healMs(healAttempt);
    healAttempt += 1;
    healTimer = deps.setTimer(() => {
      healTimer = null;
      void load(false, false);
    }, ms);
  }

  /** 홈은 읽혔는데 지도만 못 읽었다 — 같은 간격으로 지도만 다시 읽는다. */
  function healMap() {
    if (resting() || mapTimer !== null) return;
    mapSpent = mapAttempt >= HOME_MAP_HEAL_LIMIT;
    if (mapSpent) return;
    mapTimer = deps.setTimer(() => {
      mapTimer = null;
      // 홈이 다시 읽히려는 참이면 지도도 그때 함께 읽힌다.
      if (healTimer === null && !currentMap) void loadMap(false);
    }, healMs(mapAttempt));
    mapAttempt += 1;
  }

  /** 401 — 비우고 세션을 확인한다. */
  function signedOut(next: HomeState) {
    drop(next);
    doubted = true;
    deps.onSessionDoubt();
  }

  function follow(data: HomeData) {
    const live = state.organizationId ? liveOfOrganization(data.live, state.organizationId) : null;
    if (!live) return deps.live.stop();
    const mine = gen;
    deps.live.start(live, () => {
      if (mine === gen) signal();
    });
  }

  /** `fresh` 가 아니면(신호 · 스스로 다시 읽기) 읽던 지도를 끊지 않는다 — 신호가 잦아도 느린 지도가 끝까지 온다. */
  async function loadMap(fresh: boolean): Promise<void> {
    if (!seesMap || !state.organizationId) return;
    if (currentMap && !fresh) {
      mapAgain = true;
      return;
    }
    dropMap();
    if (fresh) mapAttempt = 0;
    const mine = (currentMap = new AbortController());
    set({ ...state, map: { ...state.map, phase: state.map.phase === 'hidden' ? 'loading' : state.map.phase, busy: fresh } });
    const result = await deps.call({ method: 'GET', path: 'home/building-map', signal: mine.signal }).catch((): ApiResult<unknown> => ({ kind: 'network' }));
    if (currentMap !== mine) return;
    currentMap = null;
    if (result.kind === 'aborted') {
      set({ ...state, map: { ...state.map, busy: false } });
      return healMap();
    }
    const data = result.kind === 'ok' ? parseBuildingMap(result.data) : null;
    const status = result.kind === 'error' ? APP_API_ERROR_STATUS[result.errorKey] : null;
    if (status === 401 && !mapDoubted) {
      mapDoubted = true;
      return signedOut(IDLE);
    }
    // 볼 수 없게 됐다 — 직원 이름이 든 지도를 남기지 않는다. 401 이 되풀이되면 읽히는 홈은 두고 지도만 오류로 선다.
    const refused = status === 401 || status === 403;
    const kept = data ?? (refused ? null : state.map.data);
    set({ ...state, map: { phase: kept ? 'ready' : 'error', data: kept, busy: false, failed: !data } });
    if (refused) return deps.onSessionDoubt();
    if (data) {
      mapDoubted = false;
      mapAttempt = 0;
    }
    if (mapAgain && !resting()) return void loadMap(false);
    if (result.kind === 'network' || (status !== null && status >= 500)) healMap();
  }

  async function load(byUser: boolean, fresh = true): Promise<void> {
    if (!state.organizationId) return;
    current?.abort();
    clearTimers();
    again = false;
    const mine = (current = new AbortController());
    // 스스로 다시 읽는 동안 오류 안내를 깜빡이지 않는다.
    const phase = state.data ? state.phase : byUser || state.phase === 'idle' ? 'loading' : state.phase;
    set({ ...state, phase, refreshing: state.data !== null && (byUser || state.refreshing) });
    const sentAt = deps.clock.device();
    const answer = deps.call({ method: 'GET', path: 'home', signal: mine.signal }).catch((): ApiResult<unknown> => ({ kind: 'network' }));
    void loadMap(fresh);
    const result = await answer;
    if (current !== mine) return;
    current = null;
    const data = result.kind === 'ok' ? parseHome(result.data) : null;
    if (data) {
      doubted = false;
      healAttempt = 0;
      deps.clock.sync(sentAt, Date.parse(data.serverNow));
      const missed = again;
      again = false;
      set({ ...state, phase: 'ready', data, refreshing: false, stale: null });
      follow(data);
      if (missed) signal();
      // 함께 끊긴 동안 다 쓴 지도의 횟수를 돌려준다. 홈이 읽힐 때마다 돌려주면 지도만 고장 났을 때 끝없이 돈다.
      if (homeFailed) {
        homeFailed = false;
        mapAttempt = 0;
        if (mapSpent) healMap();
      }
      return;
    }
    if (result.kind === 'error' && APP_API_ERROR_STATUS[result.errorKey] === 401) {
      const { organizationId } = state;
      return signedOut(doubted ? { ...IDLE, organizationId, phase: 'error' } : IDLE);
    }
    if (result.kind === 'error' && APP_API_ERROR_STATUS[result.errorKey] === 403) {
      drop({ ...IDLE, organizationId: state.organizationId, phase: 'denied' });
      return deps.onSessionDoubt();
    }
    if (result.kind === 'aborted') {
      // 토큰을 바꾸는 사이 세션이 달라졌다 — 곧 비워지거나(회사 바꾸기) 새 토큰으로 다시 읽으면 된다. 오류로 보이지 않는다.
      set({ ...state, refreshing: false });
      return heal();
    }
    const failure: HomeFailure = result.kind === 'network' ? 'offline' : result.kind === 'maintenance' ? 'maintenance' : 'error';
    homeFailed = true;
    set({ ...state, phase: state.data ? state.phase : failure, refreshing: false, stale: state.data ? failure : null });
    if (failure === 'offline') heal();
  }

  /** 다시 보인다 · 앱으로 돌아왔다. */
  function wake() {
    if (resting()) return;
    healAttempt = 0;
    void load(false);
  }

  return {
    getState: () => state,
    /** 서버의 지금(ms). */
    serverNow: deps.clock.now,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** 이 회사의 홈으로 들어간다. 안 보이는 중이면 보일 때 읽는다. `map` = 건물 지도를 볼 수 있는 사람 — 쓰는 중에 바뀔 수 있다. */
    enter(organizationId: string, map = false) {
      const same = state.organizationId === organizationId;
      if (same && seesMap === map) return;
      seesMap = map;
      if (same) {
        if (map) return void (resting() || loadMap(true));
        dropMap();
        return set({ ...state, map: NO_MAP });
      }
      drop({ ...IDLE, organizationId });
      if (!resting()) void load(false);
    },
    /** 회사 바꾸기 · 로그아웃 · 네이티브 홈이 꺼짐. */
    leave() {
      doubted = false;
      mapDoubted = false;
      seesMap = false;
      drop(IDLE);
    },
    /** 당김 · 「다시 시도」. */
    reload: () => load(true),
    /** 지도 구역의 「다시 시도」. */
    reloadMap: () => loadMap(true),
    shown(visible: boolean) {
      if (hidden === !visible) return;
      hidden = !visible;
      if (hidden) clearTimers();
      else wake();
    },
    paused() {
      background = true;
      deps.clock.paused();
      clearTimers();
      deps.live.paused();
    },
    resumed() {
      if (!background) return;
      background = false;
      deps.clock.resumed();
      deps.live.resumed();
      wake();
    },
    /** 접근 토큰이 바뀌었다. */
    tokenChanged: () => deps.live.tokenChanged(),
  };
}

export type HomeStore = ReturnType<typeof createHomeStore>;

/** 건물 지도를 보는 권한 — 서버(`GET /home/building-map`)와 웹 홈이 보는 것과 같은 키. 막는 것은 서버다. */
const MAP_CAPABILITY = 'admin_web.access';

/** 문지기 — 세션은 준비됐는데 홈이 비어 있는 채로 남지 않게 한다(까닭은 `messages/gate.ts` 머리와 같다). */
export function createHomeGate(deps: { store: Pick<HomeStore, 'enter' | 'leave'>; session: () => Pick<SessionState, 'phase' | 'switching' | 'ending'> }) {
  let wanted = false;
  const sync = () => {
    const session = deps.session();
    const organizationId = wanted ? sessionOrganization(session) : null;
    if (organizationId && session.phase.kind === 'ready') deps.store.enter(organizationId, session.phase.me.capabilities.includes(MAP_CAPABILITY));
  };
  return {
    /** 네이티브 홈이 있다 / 없다(스위치가 꺼져 웹 홈으로 바뀜 · 앱 틀이 사라짐) — 없으면 구독도 자료도 남기지 않는다. */
    want(on: boolean) {
      if (wanted === on) return;
      wanted = on;
      if (on) sync();
      else deps.store.leave();
    },
    sync,
  };
}

export type HomeGate = ReturnType<typeof createHomeGate>;
