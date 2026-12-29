// 네이티브 홈의 자료 — `GET /home` 하나를 읽고 다시 읽는다. 순수 로직(호출 · 시계 · 실시간은 밖에서 넣는다).
//
// 지키는 것:
//  - **마지막 요청만**: 사람이 부른 다시 읽기(다시 보임 · 앱 복귀 · 당김)는 앞 요청을 끊고 새로 읽는다. 늦게 온 답은 버린다 —
//    웹에서 출근하고 돌아왔는데 출근 전에 보낸 답이 덮지 않는다.
//  - **세대**: 회사 바꾸기 · 로그아웃 · 401 · 403 이면 구독 끊기 → 요청 버리기 → 비우기. 그 뒤에 온 답 · 신호 · 타이머는 아무것도 못 바꾼다.
//  - **남기지 않기**: 손님 이름은 이 메모리에만 있다(기기 저장소 · 로그에 쓰지 않는다).
//  - 신호가 몰려도 읽기는 한 번에 하나고, 안 보이는 동안은 읽지 않는다(다시 보일 때 읽는다).
import type { ApiRequest, ApiResult } from '../core/api';
import { APP_API_ERROR_STATUS } from '../core/contract';
import type { SessionState } from '../core/session';
import { sessionOrganization } from '../messages/gate';

import { liveOfOrganization, type HomeLive } from './live';
import { parseHome, type HomeData } from './parse';
import type { ServerClock } from './serverClock';

export const HOME_SIGNAL_MS = 600;
/** 연결이 끊겨 못 읽었을 때 스스로 다시 읽는 간격(두 배씩). 서버 오류는 스스로 되풀이하지 않는다. */
export const HOME_HEAL_BASE_MS = 2_000;
export const HOME_HEAL_MAX_MS = 30_000;

export type HomeFailure = 'offline' | 'maintenance' | 'error';
export type HomeState = {
  organizationId: string | null;
  phase: 'idle' | 'loading' | 'ready' | 'denied' | HomeFailure;
  data: HomeData | null;
  /** 당겨서 다시 읽는 중. */
  refreshing: boolean;
  /** 보이는 자료는 있는데 마지막 다시 읽기가 실패했다. */
  stale: HomeFailure | null;
};

const IDLE: HomeState = { organizationId: null, phase: 'idle', data: null, refreshing: false, stale: null };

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
  let hidden = true;
  let background = false;
  /** 읽는 중에 신호가 왔다 — 끝나면 한 번 더 읽는다. */
  let again = false;
  let signalTimer: unknown = null;
  let healTimer: unknown = null;
  let healAttempt = 0;
  /** 401 뒤 다시 들어온 것인가 — 또 401 이면 되풀이하지 않고 오류로 선다. */
  let doubted = false;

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
  }

  /** 구독 끊기 → 요청 · 타이머 버리기 → 비우기. 순서가 약속이다. */
  function drop(next: HomeState) {
    deps.live.stop();
    gen += 1;
    current?.abort();
    current = null;
    clearTimers();
    again = false;
    healAttempt = 0;
    set(next);
  }

  function signal() {
    // 안 보이는 동안 온 것은 버려도 된다 — 다시 보일 때 · 돌아올 때 늘 새로 읽는다.
    if (resting() || !state.organizationId) return;
    if (current) again = true;
    else signalTimer ??= deps.setTimer(() => {
      signalTimer = null;
      void load(false);
    }, HOME_SIGNAL_MS);
  }

  function heal() {
    if (resting() || healTimer !== null) return;
    const ms = Math.min(HOME_HEAL_MAX_MS, HOME_HEAL_BASE_MS * 2 ** healAttempt);
    healAttempt += 1;
    healTimer = deps.setTimer(() => {
      healTimer = null;
      void load(false);
    }, ms);
  }

  function follow(data: HomeData) {
    const live = state.organizationId ? liveOfOrganization(data.live, state.organizationId) : null;
    if (!live) return deps.live.stop();
    const mine = gen;
    deps.live.start(live, () => {
      if (mine === gen) signal();
    });
  }

  async function load(byUser: boolean): Promise<void> {
    if (!state.organizationId) return;
    current?.abort();
    clearTimers();
    again = false;
    const mine = (current = new AbortController());
    // 스스로 다시 읽는 동안 오류 안내를 깜빡이지 않는다.
    const phase = state.data ? state.phase : byUser || state.phase === 'idle' ? 'loading' : state.phase;
    set({ ...state, phase, refreshing: state.data !== null && (byUser || state.refreshing) });
    const sentAt = deps.clock.device();
    const result = await deps.call({ method: 'GET', path: 'home', signal: mine.signal }).catch((): ApiResult<unknown> => ({ kind: 'network' }));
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
      return;
    }
    if (result.kind === 'error' && APP_API_ERROR_STATUS[result.errorKey] === 401) {
      const { organizationId } = state;
      drop(doubted ? { ...IDLE, organizationId, phase: 'error' } : IDLE);
      doubted = true;
      return deps.onSessionDoubt();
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
    /** 이 회사의 홈으로 들어간다. 안 보이는 중이면 보일 때 읽는다. */
    enter(organizationId: string) {
      if (state.organizationId === organizationId) return;
      drop({ ...IDLE, organizationId });
      if (!resting()) void load(false);
    },
    /** 회사 바꾸기 · 로그아웃 · 네이티브 홈이 꺼짐. */
    leave() {
      doubted = false;
      drop(IDLE);
    },
    /** 당김 · 「다시 시도」. */
    reload: () => load(true),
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

/** 문지기 — 세션은 준비됐는데 홈이 비어 있는 채로 남지 않게 한다(까닭은 `messages/gate.ts` 머리와 같다). */
export function createHomeGate(deps: { store: Pick<HomeStore, 'enter' | 'leave'>; session: () => Pick<SessionState, 'phase' | 'switching' | 'ending'> }) {
  let wanted = false;
  const sync = () => {
    const organizationId = wanted ? sessionOrganization(deps.session()) : null;
    if (organizationId) deps.store.enter(organizationId);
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
