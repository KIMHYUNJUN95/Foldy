// 실시간 신호 묶기 — 잇달아 온 신호를 잠깐 모아 서버를 한 번만 부른다. 순수 로직.
// 대화 수가 한도(`liveMaxKeys`)를 넘으면 줄 읽기 대신 목록을 통째로 다시 읽는다.
export type LiveBatcherDeps = {
  maxKeys: number;
  flushMs: number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  onRows: (ids: string[]) => void;
  onReload: () => void;
  onThread: () => void;
};

export type LiveBatcher = {
  push(effect: { listId: string | null; thread: boolean }): void;
  /** 쌓인 것을 버린다(회사 바꾸기 · 로그아웃). */
  clear(): void;
};

export function createLiveBatcher(deps: LiveBatcherDeps): LiveBatcher {
  let ids = new Set<string>();
  let thread = false;
  let timer: unknown = null;
  let armed = false;

  function flush() {
    armed = false;
    timer = null;
    const list = [...ids];
    const wantsThread = thread;
    ids = new Set();
    thread = false;
    if (list.length > deps.maxKeys) deps.onReload();
    else if (list.length > 0) deps.onRows(list);
    if (wantsThread) deps.onThread();
  }

  return {
    push(effect) {
      if (effect.listId) ids.add(effect.listId);
      if (effect.thread) thread = true;
      if (armed || (ids.size === 0 && !thread)) return;
      armed = true;
      timer = deps.setTimer(flush, deps.flushMs);
    },
    clear() {
      ids = new Set();
      thread = false;
      if (armed) deps.clearTimer(timer);
      armed = false;
      timer = null;
    },
  };
}
