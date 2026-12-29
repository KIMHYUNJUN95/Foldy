// 실시간 연결 관리 — 서버가 응답에 실어 준 토픽 하나만, 내 접근 토큰으로 구독한다. 순수 로직(실제 소켓은 `client` 가 한다).
//  - 붙기 전에 토큰을 넣는다(`setAuth`). 토큰이 새로 나오면 붙어 있는 동안 다시 넣는다.
//  - 「구독 완료」마다(처음 포함) 놓친 변화를 따라잡는다 — 목록을 읽은 뒤 처음 붙기까지의 틈도 메운다.
//  - 접근 토큰이 끝나기 전에 갱신한다(세션의 갱신 한 줄을 탄다 — 여기서 따로 바꾸지 않는다). 목록만 켜 둔 태블릿처럼
//    API 호출이 없어도 실시간이 조용히 죽지 않는다.
//  - 끊기면(`down`) 토큰을 확인 · 갱신한 뒤 간격을 늘려 가며 새로 붙는다. 붙으면 따라잡는다.
//  - 앱이 뒤에 있는 동안(`paused`)은 갱신도 다시 붙기도 돌지 않는다. 돌아오면(`resumed`) 바로 확인한다.
//  - `stop()` 뒤에는 늦게 끝난 준비 · 늦게 온 신호 · 타이머가 아무것도 하지 않고, 소켓에도 토큰이 더 필요 없다고 알린다.
import type { AppGuestLive } from '../core/contract';

export type LiveStatus = 'subscribed' | 'down';

export type LiveClient = {
  setAuth(token: string): Promise<void>;
  open(topic: string, event: string, onMessage: (payload: unknown) => void, onStatus: (status: LiveStatus) => void): { close(): void };
  /** 이 구독은 토큰이 더 필요 없다. 소켓을 같이 쓰는 다른 구독이 있으면 토큰은 남는다(`native/realtimeClient.ts`). */
  forget(): void;
};

export type LiveHandlers = { onSignal: (payload: unknown) => void; onCatchUp: () => void };

export type LiveManager = {
  start(live: Pick<AppGuestLive, 'topic' | 'event'>, handlers: LiveHandlers): void;
  stop(): void;
  tokenChanged(): void;
  paused(): void;
  resumed(): void;
};

/** 끝나기 이만큼 전에 갱신을 시도한다. */
export const LIVE_REFRESH_AHEAD_MS = 90_000;
/** 갱신 판정 여유(초) — 위 시각에 깨어나면 반드시 「곧 끝남」으로 본다. */
export const LIVE_REFRESH_SKEW_SECONDS = 120;
export const LIVE_REFRESH_RETRY_MS = 30_000;
/** 갱신에 성공한 직후 다음 확인까지의 하한 — 기기 시계가 앞서 있거나 수명이 짧아 새 토큰도 창 안일 때 1초마다 돌지 않게. */
export const LIVE_REFRESH_MIN_GAP_MS = 60_000;
export const LIVE_RETRY_BASE_MS = 1_000;
export const LIVE_RETRY_MAX_MS = 30_000;

export type LiveFresh = 'ok' | 'rejected' | 'network' | 'missing' | 'stale';

export type LiveManagerDeps = {
  client: () => LiveClient;
  accessToken: () => Promise<string | null>;
  /** 접근 토큰이 끝나는 때(초). 모르면 null — 미리 갱신하지 않는다. */
  expiresAt: () => number | null;
  /** 곧 끝나면 갱신한다 — 세션의 갱신(한 번에 하나)을 그대로 부른다. */
  ensureFresh: (skewSeconds: number) => Promise<LiveFresh>;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

type Entry = { topic: string; event: string; handlers: LiveHandlers; channel: { close(): void } | null; opened: number; down: boolean };

export function createLiveManager(deps: LiveManagerDeps): LiveManager {
  let run = 0;
  let current: Entry | null = null;
  let active = true;
  let used = false;
  let attempt = 0;
  let refreshTimer: unknown = null;
  let retryTimer: unknown = null;

  const client = () => {
    used = true;
    return deps.client();
  };

  function clearTimers() {
    if (refreshTimer !== null) deps.clearTimer(refreshTimer);
    if (retryTimer !== null) deps.clearTimer(retryTimer);
    refreshTimer = null;
    retryTimer = null;
  }

  function closeChannel(entry: Entry) {
    const channel = entry.channel;
    entry.channel = null;
    entry.opened += 1;
    try {
      channel?.close();
    } catch {
      // 이미 닫힌 채널.
    }
  }

  /** 토큰이 끝나기 전에 깨어나 갱신한다. 새 토큰은 저장될 때 `tokenChanged()` 로 들어온다. */
  function armRefresh(wait?: number, floor = 1_000) {
    if (refreshTimer !== null) deps.clearTimer(refreshTimer);
    refreshTimer = null;
    if (!current || !active) return;
    const expiresAt = deps.expiresAt();
    if (wait === undefined && (expiresAt === null || !Number.isFinite(expiresAt))) return;
    const mine = run;
    const ms = wait ?? Math.max(floor, (expiresAt as number) * 1000 - LIVE_REFRESH_AHEAD_MS - deps.now());
    refreshTimer = deps.setTimer(() => {
      refreshTimer = null;
      if (mine !== run || !active) return;
      void deps.ensureFresh(LIVE_REFRESH_SKEW_SECONDS).then(
        (fresh) => {
          if (mine !== run || !active) return;
          if (fresh === 'ok') armRefresh(undefined, LIVE_REFRESH_MIN_GAP_MS);
          else if (fresh === 'network') armRefresh(LIVE_REFRESH_RETRY_MS);
          // 거절 · 없음: 다음 API 호출이 401 을 받아 앱 틀이 세션을 정리한다.
        },
        () => {
          if (mine === run && active) armRefresh(LIVE_REFRESH_RETRY_MS);
        },
      );
    }, ms);
  }

  function scheduleRetry() {
    if (!current || !active || retryTimer !== null) return;
    const mine = run;
    const ms = Math.min(LIVE_RETRY_MAX_MS, LIVE_RETRY_BASE_MS * 2 ** attempt);
    attempt += 1;
    retryTimer = deps.setTimer(() => {
      retryTimer = null;
      if (mine === run && active) void reconnect();
    }, ms);
  }

  /** 끊겼다 — 토큰을 확인 · 갱신한 뒤 채널을 새로 연다. */
  async function reconnect(): Promise<void> {
    const entry = current;
    if (!entry) return;
    const mine = run;
    let fresh: LiveFresh;
    try {
      fresh = await deps.ensureFresh(LIVE_REFRESH_SKEW_SECONDS);
    } catch {
      fresh = 'network';
    }
    if (mine !== run || current !== entry || !active) return;
    if (!entry.down) return; // 그 사이 소켓이 스스로 다시 붙었다.
    if (fresh === 'network') return scheduleRetry();
    if (fresh !== 'ok') return;
    closeChannel(entry);
    await connect(entry, mine);
  }

  async function connect(entry: Entry, mine: number): Promise<void> {
    try {
      const token = await deps.accessToken();
      if (mine !== run || current !== entry) return;
      if (!token) {
        current = null;
        clearTimers();
        return;
      }
      const socket = client();
      await socket.setAuth(token);
      if (mine !== run || current !== entry) return;
      const opened = (entry.opened += 1);
      // 새 채널은 「붙는 중」이다 — 못 붙으면 다시 `down` 이 와서 다음 간격으로 넘어간다.
      entry.down = false;
      entry.channel = socket.open(
        entry.topic,
        entry.event,
        (payload) => {
          if (mine === run && entry.opened === opened) entry.handlers.onSignal(payload);
        },
        (status) => {
          if (mine !== run || entry.opened !== opened) return;
          if (status === 'subscribed') {
            entry.down = false;
            attempt = 0;
            if (retryTimer !== null) deps.clearTimer(retryTimer);
            retryTimer = null;
            armRefresh();
            entry.handlers.onCatchUp();
          } else if (!entry.down) {
            entry.down = true;
            scheduleRetry();
          }
        },
      );
    } catch {
      // 실시간은 덤이다 — 못 붙어도 화면은 당겨서 새로 고침 · 앱 복귀 때 다시 읽는다. 간격을 늘려 다시 해 본다.
      if (mine !== run || current !== entry) return;
      entry.down = true;
      scheduleRetry();
    }
  }

  return {
    start(live, handlers) {
      if (current && current.topic === live.topic && current.event === live.event) return;
      this.stop();
      const mine = ++run;
      attempt = 0;
      const entry: Entry = { topic: live.topic, event: live.event, handlers, channel: null, opened: 0, down: false };
      current = entry;
      void connect(entry, mine);
    },
    stop() {
      run += 1;
      clearTimers();
      const entry = current;
      current = null;
      if (entry) closeChannel(entry);
      // 붙기 직전(토큰만 넣은 상태)에 끊겨도 소켓에 토큰이 남지 않게.
      if (used) {
        try {
          deps.client().forget();
        } catch {
          // 소켓을 못 만들었으면 지울 것도 없다.
        }
      }
    },
    tokenChanged() {
      if (!current) return;
      const mine = run;
      void (async () => {
        try {
          const token = await deps.accessToken();
          if (mine !== run || !token) return;
          await client().setAuth(token);
          if (mine === run) armRefresh();
        } catch {
          // 다음 토큰 갱신 때 다시 넣는다.
        }
      })();
    },
    paused() {
      active = false;
      clearTimers();
    },
    resumed() {
      if (active) return;
      active = true;
      const entry = current;
      if (!entry) return;
      attempt = 0;
      if (entry.down) void reconnect();
      else armRefresh(1_000);
    },
  };
}
