/**
 * 손님 메시지 검색 — 언제 서버에 물을지 정하는 부분(47 §5-10). React 와 떨어져 있어 시계를 바꿔 끼워 시험한다.
 *
 * - 입력: 글자를 칠 때마다 300ms 를 다시 센다. 그 사이 앞 검색어의 답이 오면 버린다(지금 검색어만 받는다).
 * - 한 번에 하나: 서버 액션은 중간에 끊을 수 없고, 한 화면에서 차례로 돈다. 그래서 묻고 있는 동안 새로 찾을 말이 생기면
 *   **마지막 하나만** 기다리게 두고(중간 것은 보내지 않는다), 앞 답이 오면 바로 그것을 보낸다.
 * - **검색 전체(`fetch`)는 이때만**(2026-12-29 — 운영 8초 제한 57014, 신호 · 내 동작마다 다시 찾아 2시간에 1,440번):
 *   검색어 · 필터가 바뀔 때(입력 · 필터 바꿔 새로 만듦), 직접 다시 실행할 때(엔터 · 다시 불러오기 = `submit`) — 갈아 끼우기,
 *   따라잡기(`catchUp` — 오래 숨음 · 다시 붙음 · 홍수)와 새로 들어맞을 수 있는 대화 끼워 넣기 — 합치기(있던 줄 자리 유지),
 *   이 둘은 앞 전체 검색에서 `insertGapMs`(60초)가 지나야 하고 화면이 보일 때만.
 * - 실시간 신호 · 내 동작(`changed(ids)`): 결과 안 대화는 그 줄만 `fetchRows` 로 다시 읽고(한 번에 하나, 묻는 동안 온 것은 모아 한 번),
 *   결과 밖 대화는 끼워 넣기 후보로만 남긴다. 입력 중(300ms 대기)에는 건너뛴다(어차피 곧 새로 찾는다).
 * - **검색 실패 상태**(지금 검색어의 갈아 끼우기 검색이 실패): 끼워 넣기 · 따라잡기 · 줄 다시 읽기를 모두 멈춘다 — 사용자가 직접
 *   다시 실행(제출 · 검색어 · 필터 변경)할 때만 다시 찾는다(실패한 무거운 검색을 60초마다 저절로 되풀이하지 않게).
 * - 줄 다시 읽기가 실패하면(던짐 · 실패 답) 그 대화들은 다음 끼워 넣기(합치기 검색, 60초 간격)에서 바로잡는다.
 * - 요청마다 번호(`seq`)를 시작할 때 붙여 넘긴다 — 늦게 온 답이 더 새 값을 덮는지는 결과 상태(`reduceSearchAnswer`)가 줄마다 가린다.
 * - 주소: 입력이 멈춘 뒤 쓴다. 그 전에 화면을 떠나면 안 쓴 주소가 남는다 — 떠나기 직전(누름)에 `flush()`, 사라질 때(`dispose`)도
 *   남아 있으면 쓰고 끝낸다(뒤로 돌아왔을 때 마지막 글자가 빠지지 않게).
 * - 지운 뒤 같은 말을 다시 치면 지우기 전에 묻던 답은 받지 않는다(새로 묻는다).
 */

export const SEARCH_DEBOUNCE_MS = 300;
/**
 * 따라잡기 · 끼워 넣기로 검색 전체를 다시 돌리는 최소 간격. 실시간 묶기의 「오래 숨음」 기준(`LIVE_REFRESH_CATCH_UP_HIDDEN_MS`)과 같은 60초 —
 * 바뀐 줄은 곧바로 고쳐지므로 늦어지는 것은 「새로 들어맞은 대화가 결과에 나타나기」뿐이다.
 */
export const SEARCH_INSERT_GAP_MS = 60_000;
/** 줄 다시 읽기 한 번의 상한 — 서버 `LIVE_ROWS_LIMIT` 와 같다(넘으면 나눠 읽는다). */
export const SEARCH_ROWS_CHUNK = 50;

type Timers = {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
};

export type SearchFetchInfo = { mode: "replace" | "merge"; seq: number };

export type SearchRunnerOptions<R, U = never> = {
  fetch: (query: string) => Promise<R>;
  /** 전체 검색 답이 성공인지(없으면 던지지 않은 답은 모두 성공). */
  isOk?: (result: R) => boolean;
  /** 서버에 묻기 시작할 때(전체 검색). */
  onStart?: (query: string) => void;
  /** 지금 검색어의 답(실패는 null). 지난 검색어의 답은 부르지 않는다. */
  onResult: (query: string, result: R | null, info: SearchFetchInfo) => void;
  /** 입력이 멈춰 검색어가 정해졌을 때(주소 `q` 쓰기). 지울 때는 바로 null. */
  onCommit?: (query: string | null) => void;
  /** 결과 안 몇 줄만 다시 읽기(`getGuestConversationRows`). 없으면 줄 다시 읽기를 하지 않는다. */
  fetchRows?: (ids: string[]) => Promise<U>;
  /** 줄 다시 읽기 답이 성공인지(없으면 던지지 않은 답은 모두 성공). */
  rowsOk?: (result: U) => boolean;
  /** 줄 다시 읽기 답(실패는 null) — 그 사이 검색어가 바뀌었거나 지웠으면 부르지 않는다. */
  onRows?: (query: string, result: U | null, info: { seq: number; ids: string[] }) => void;
  /** 지금 화면이 든 그 검색어의 결과 id. */
  heldIds?: (query: string) => readonly string[];
  /** 화면이 보이는지 — 끼워 넣기 · 따라잡기는 보일 때만. */
  isVisible?: () => boolean;
  debounceMs?: number;
  insertGapMs?: number;
  timers?: Timers;
};

export type SearchRunner = {
  /** 입력이 바뀜 — null 이면 검색을 멈춘다. */
  type: (query: string | null) => void;
  /** 엔터 · 다시 불러오기 — 기다리지 않고 바로 전체 검색. */
  submit: (query: string | null) => void;
  /** 실시간 신호 · 내 동작으로 바뀐 대화들 — 결과 안 줄만 다시 읽고, 결과 밖은 끼워 넣기 후보. */
  changed: (ids: readonly string[]) => void;
  /** 놓친 신호를 알 수 없을 때(오래 숨음 · 다시 붙음 · 홍수) — 간격을 지켜 합치기 전체 검색. */
  catchUp: () => void;
  /** 화면이 다시 보임 — 미뤄 둔 끼워 넣기를 이어 간다. */
  onVisible: () => void;
  /** 입력 중이라 아직 안 쓴 주소를 지금 쓴다(검색은 그대로 300ms 뒤). 화면을 떠나기 직전에. */
  flush: () => void;
  /** 멈춘다 — 안 쓴 주소가 있으면 쓰고, 그 뒤로는 아무것도 부르지 않는다. */
  dispose: () => void;
};

const browserTimers: Timers = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export function createSearchRunner<R, U = never>(options: SearchRunnerOptions<R, U>): SearchRunner {
  const { fetch, onStart, onResult, onCommit, fetchRows, onRows } = options;
  const isOk = options.isOk ?? (() => true);
  const rowsOk = options.rowsOk ?? (() => true);
  const heldIds = options.heldIds ?? (() => []);
  const isVisible = options.isVisible ?? (() => true);
  const debounceMs = options.debounceMs ?? SEARCH_DEBOUNCE_MS;
  const insertGapMs = options.insertGapMs ?? SEARCH_INSERT_GAP_MS;
  const timers = options.timers ?? browserTimers;

  /** 지금 화면이 원하는 검색어(입력이 멈추기 전에도 바로 바뀐다 — 지난 답을 버리는 기준). */
  let wanted: string | null = null;
  let inflight = false;
  /** 묻는 동안 새로 찾을 말 — 마지막 하나만. 갈아 끼우기가 합치기를 이긴다. */
  let pending: { query: string; mode: SearchFetchInfo["mode"] } | null = null;
  let typingTimer: unknown = null;
  let insertTimer: unknown = null;
  let lastFullStartAt = Number.NEGATIVE_INFINITY;
  let disposed = false;
  /** 입력 중이라 아직 주소에 안 쓴 검색어(없으면 null). */
  let uncommitted: string | null = null;
  /** 지울 때마다 하나 올린다 — 지우기 전에 보낸 답은 같은 검색어라도 받지 않는다. */
  let round = 0;
  /** 요청 번호 — 전체 검색 · 줄 읽기가 같이 쓴다(시작한 순서). */
  let seq = 0;
  /** 결과 밖 대화가 바뀌었거나 따라잡기가 왔다 — 다음 합치기 전체 검색이 필요하다. */
  let dirty = false;
  /** 지금 검색어의 갈아 끼우기 검색이 실패했다 — 직접 다시 실행할 때까지 저절로는 묻지 않는다. */
  let failed = false;
  let rowsInflight = false;
  const rowsPending = new Set<string>();
  /** 전체 검색 도중 바뀐 대화 — 그 답을 그린 뒤 새 결과 기준으로 다시 가른다. */
  const afterFull = new Set<string>();

  const clearTyping = () => {
    if (typingTimer !== null) timers.clearTimeout(typingTimer);
    typingTimer = null;
  };
  const clearInsert = () => {
    if (insertTimer !== null) timers.clearTimeout(insertTimer);
    insertTimer = null;
  };
  const stopBackground = () => {
    clearInsert();
    dirty = false;
    rowsPending.clear();
    afterFull.clear();
  };

  const commitNow = () => {
    if (uncommitted === null) return;
    const query = uncommitted;
    uncommitted = null;
    onCommit?.(query);
  };

  const startRows = (query: string, ids: string[]) => {
    const mine = ++seq;
    const startedRound = round;
    rowsInflight = true;
    fetchRows!(ids)
      .then(
        (result) => result,
        () => null,
      )
      .then((result) => {
        rowsInflight = false;
        if (disposed) return;
        if (query === wanted && startedRound === round) {
          onRows?.(query, result, { seq: mine, ids });
          if (result === null || !rowsOk(result)) markDirty();
        }
        pumpRows();
      });
  };

  const pumpRows = () => {
    if (rowsInflight || rowsPending.size === 0 || wanted === null || failed) return;
    const held = new Set(heldIds(wanted));
    const ids = [...rowsPending].filter((id) => held.has(id));
    rowsPending.clear();
    for (const id of ids.slice(SEARCH_ROWS_CHUNK)) rowsPending.add(id);
    if (ids.length > 0) startRows(wanted, ids.slice(0, SEARCH_ROWS_CHUNK));
  };

  const route = (ids: readonly string[]) => {
    if (wanted === null || failed) return;
    const held = new Set(heldIds(wanted));
    let outside = false;
    for (const id of ids) {
      if (held.has(id)) rowsPending.add(id);
      else outside = true;
    }
    if (fetchRows) pumpRows();
    else rowsPending.clear();
    if (outside) markDirty();
  };

  const start = (query: string, mode: SearchFetchInfo["mode"]) => {
    const mine = ++seq;
    const startedRound = round;
    inflight = true;
    lastFullStartAt = timers.now();
    // 이 답이 지금까지의 변화를 담는다 — 기다리던 끼워 넣기는 버린다.
    clearInsert();
    dirty = false;
    onStart?.(query);
    fetch(query)
      .then(
        (result) => result,
        () => null,
      )
      .then((result) => {
        inflight = false;
        if (disposed) return;
        const current = query === wanted && startedRound === round;
        if (current) {
          const ok = result !== null && isOk(result);
          // 합치기 실패는 보이던 결과를 그대로 두므로 실패 상태가 아니다.
          if (mode === "replace") failed = !ok;
          else if (ok) failed = false;
          onResult(query, result, { mode, seq: mine });
        }
        const next = pending;
        pending = null;
        if (next !== null && next.query === wanted && !(failed && next.mode === "merge")) {
          start(next.query, next.mode);
          return;
        }
        if (failed) {
          afterFull.clear();
          dirty = false;
          return;
        }
        if (current && afterFull.size > 0) {
          const ids = [...afterFull];
          afterFull.clear();
          route(ids);
        }
        scheduleInsert();
      });
  };

  const request = (query: string, mode: SearchFetchInfo["mode"]) => {
    wanted = query;
    if (inflight) {
      if (!pending || pending.query !== query || mode === "replace") pending = { query, mode };
      return;
    }
    start(query, mode);
  };

  const fireInsert = () => {
    insertTimer = null;
    if (disposed || failed || wanted === null || typingTimer !== null || !dirty || !isVisible()) return;
    request(wanted, "merge");
  };

  function scheduleInsert() {
    if (disposed || failed || !dirty || insertTimer !== null || inflight || wanted === null || !isVisible()) return;
    const wait = lastFullStartAt + insertGapMs - timers.now();
    if (wait <= 0) fireInsert();
    else insertTimer = timers.setTimeout(fireInsert, wait);
  }

  function markDirty() {
    if (failed) return;
    dirty = true;
    scheduleInsert();
  }

  return {
    type(query) {
      if (disposed) return;
      clearTyping();
      wanted = query;
      if (query === null) {
        pending = null;
        uncommitted = null;
        round += 1;
        failed = false;
        stopBackground();
        onCommit?.(null);
        return;
      }
      // 앞 검색어를 기다리던 것은 보내지 않는다 — 입력이 멈추면 지금 말로 보낸다.
      pending = null;
      // 앞 검색어 기준으로 모아 둔 변화는 새 검색어의 갈아 끼우기 답이 담는다.
      afterFull.clear();
      uncommitted = query;
      typingTimer = timers.setTimeout(() => {
        typingTimer = null;
        commitNow();
        request(query, "replace");
      }, debounceMs);
    },
    submit(query) {
      if (disposed) return;
      clearTyping();
      wanted = query;
      uncommitted = null;
      if (query === null) {
        pending = null;
        return;
      }
      onCommit?.(query);
      request(query, "replace");
    },
    changed(ids) {
      if (disposed || wanted === null || typingTimer !== null || ids.length === 0) return;
      if (inflight) {
        // 직접 다시 실행한 검색이 도는 중이면 성공했을 때만 그 답 기준으로 가른다.
        for (const id of ids) afterFull.add(id);
        return;
      }
      route(ids);
    },
    catchUp() {
      if (disposed || failed || wanted === null || typingTimer !== null) return;
      markDirty();
    },
    onVisible() {
      scheduleInsert();
    },
    flush() {
      if (!disposed) commitNow();
    },
    dispose() {
      if (disposed) return;
      commitNow();
      disposed = true;
      clearTyping();
      stopBackground();
      pending = null;
    },
  };
}
