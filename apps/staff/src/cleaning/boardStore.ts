// 네이티브 「청소 현황」의 자료 — `GET /cleaning/board` 읽기, 담당 넣기 · 빼기. 순수 로직(호출 · 시계 · 타이머는 밖에서 넣는다).
// 구조는 「오늘 내 방」(`store.ts`)과 같다.
//
// 지키는 것:
//  - **마지막 요청만 · 세대**: 늦은 답은 버린다. 회사나 사람이 바뀌면(`owner`) · 로그아웃 · 403 이면 요청을 끊고 전부 비운다.
//  - **구역마다**: 방 목록(`board`)과 사람 목록(`people`)을 따로 본다. 못 읽은 구역을 빈 목록으로 바꾸지 않는다.
//    같은 날 앞서 읽은 값이 있으면 그것을 두고 `stale` 로 표시만 한다. 날짜가 바뀌면 옛 값을 버린다.
//  - **한 사람씩 순서대로**: 넣기 · 빼기는 사람마다 한 번씩 보낸다. 거절 · 오류가 나오면 거기서 멈추고 앞의 것이 저장됐다고 말한다.
//  - **스스로 다시 보내지 않는다**: 답을 못 받으면(연결 끊김 · 점검 · 500 · 모르는 답) 더 보내지 않고 현황판을 다시 읽어 그 방의 담당으로
//    확인한다. 그 읽기도 실패하면 `unsure` — 그 방(`unsettled`)은 새로 읽을 때까지 바꾸지 못한다.
//  - **미리 성공으로 보이지 않는다**: 화면의 담당은 서버에서 다시 읽은 것만 그린다. 저장이 끝나면 늘 다시 읽는다(`already_recorded` 여도).
//  - **한 번에 하나**: 저장하는 동안 다른 저장 · 읽기를 받지 않는다. 두 번 눌러도 한 번만 간다.
//  - **실시간**: 보이는 동안만 응답이 준 주제(`live`)를 듣고, 그 종류(`kinds`)의 신호에만 다시 읽는다. 몰려 온 신호는 하나로 묶는다.
import type { ApiRequest, ApiResult } from '../core/api';
import { CLEANING_LIVE_EVENT, CLEANING_LIVE_KIND, cleaningLiveTopic, isLiveSignal } from '../core/cleaning';
import { APP_API_ERROR_STATUS, type AppCleaningBoardRow } from '../core/contract';
import type { SessionState } from '../core/session';
import type { ServerClock } from '../home/serverClock';
import { sessionOrganization } from '../messages/gate';
import type { LiveManager } from '../messages/realtime';

import { parseBoard, parseBoardChange, type BoardData } from './boardParse';
import type { BoardProblem, SaveEnd } from './boardView';
import { CLEANING_HEAL_BASE_MS, CLEANING_HEAL_MAX_MS, CLEANING_SIGNAL_MS, type CleaningFailure } from './store';

/** 응답에 실시간 정보가 없을 때 듣는 종류 — 서버가 현황판에 주는 것과 같다(배정 · 예약). */
export const BOARD_LIVE_KINDS: readonly string[] = [CLEANING_LIVE_KIND, 'reservations'];

export type BoardState = {
  /** 이 자료의 주인(회사 + 사람). */
  owner: string | null;
  phase: 'idle' | 'loading' | 'ready' | 'denied' | CleaningFailure;
  data: BoardData | null;
  refreshing: boolean;
  /** 보이는 자료는 있는데 마지막 다시 읽기가 (전부 또는 한 구역) 실패했다. */
  stale: CleaningFailure | null;
  /** 저장하는 중인 방. */
  saving: string | null;
  /** 저장됐거나 저장됐을 수 있는데 새 담당을 못 읽은 방 — 방 목록을 새로 읽으면 풀린다. 그동안 그 방은 바꾸지 못한다. */
  unsettled: string | null;
};

const IDLE: BoardState = { owner: null, phase: 'idle', data: null, refreshing: false, stale: null, saving: null, unsettled: null };

export type BoardStoreDeps = {
  clock: ServerClock;
  call: (request: ApiRequest) => Promise<ApiResult<unknown>>;
  live: LiveManager;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** 401 · 403 — 앱 틀이 `/me` 로 로그인 · 권한을 다시 확인한다. */
  onSessionDoubt: () => void;
};

export type Seat = { userId: string; name: string };
export type SaveRequest = { roomKey: string; add: readonly Seat[]; remove: readonly Seat[] };

const lost = (): ApiResult<unknown> => ({ kind: 'network' });

export function createCleaningBoardStore(deps: BoardStoreDeps) {
  let state = IDLE;
  const listeners = new Set<() => void>();
  let gen = 0;
  let current: AbortController | null = null;
  let write: AbortController | null = null;
  let hidden = true;
  let background = false;
  let healTimer: unknown = null;
  let healAttempt = 0;
  let doubted = false;
  let signalTimer: unknown = null;
  let again = false;
  /** 마지막 읽기에서 방 목록이 새로 왔는가 — 앞서 읽은 값을 그대로 둔 것은 아니다. */
  let freshBoard = false;
  /** 지금 듣는 신호의 종류 — 응답이 올 때마다 바뀔 수 있다(듣는 쪽은 이 변수를 읽는다). */
  let kinds: readonly string[] = BOARD_LIVE_KINDS;

  function set(next: BoardState) {
    state = next;
    for (const listener of [...listeners]) listener();
  }
  const resting = () => hidden || background;

  function stopReads() {
    current?.abort();
    current = null;
    if (healTimer !== null) deps.clearTimer(healTimer);
    healTimer = null;
  }

  function stopSignals() {
    if (signalTimer !== null) deps.clearTimer(signalTimer);
    signalTimer = null;
    again = false;
  }

  function queueSignal() {
    signalTimer ??= deps.setTimer(() => {
      signalTimer = null;
      void load(false);
    }, CLEANING_SIGNAL_MS);
  }

  function signal() {
    // 안 보이는 동안 · 저장하는 동안 온 것은 버려도 된다 — 다시 보일 때 · 저장이 끝날 때 늘 새로 읽는다.
    if (resting() || !state.owner || write) return;
    if (current) again = true;
    else queueSignal();
  }

  /** 보이고 주인이 있을 때만 듣는다. 응답이 준 주제를 쓰고, 아직 없으면 회사 주제를 만든다. 같은 주제면 연결은 그대로다. */
  function listen() {
    const organizationId = state.owner?.split(':')[0];
    if (hidden || !organizationId) return;
    const live = state.data?.live;
    kinds = live?.kinds ?? BOARD_LIVE_KINDS;
    deps.live.start(
      { topic: live?.topic ?? cleaningLiveTopic(organizationId), event: live?.event ?? CLEANING_LIVE_EVENT },
      { onSignal: (payload) => isLiveSignal(payload, kinds) && signal(), onCatchUp: signal },
    );
  }

  function drop(next: BoardState) {
    gen += 1;
    stopReads();
    stopSignals();
    deps.live.stop();
    write?.abort();
    write = null;
    healAttempt = 0;
    kinds = BOARD_LIVE_KINDS;
    set(next);
  }

  /** 401 · 403 이면 비우고 세션을 확인한다. 아니면 false. */
  function refused(result: ApiResult<unknown>): boolean {
    const status = result.kind === 'error' ? APP_API_ERROR_STATUS[result.errorKey] : null;
    if (status !== 401 && status !== 403) return false;
    const { owner } = state;
    drop(status === 403 ? { ...IDLE, owner, phase: 'denied' } : doubted ? { ...IDLE, owner, phase: 'error' } : IDLE);
    if (status === 401) doubted = true;
    deps.onSessionDoubt();
    return true;
  }

  function heal() {
    if (resting() || write || healTimer !== null) return;
    const ms = Math.min(CLEANING_HEAL_MAX_MS, CLEANING_HEAL_BASE_MS * 2 ** healAttempt);
    healAttempt += 1;
    healTimer = deps.setTimer(() => {
      healTimer = null;
      void load(false);
    }, ms);
  }

  /** 새 자료를 그렸으면 true. `after` = 저장의 결과를 확인하는 읽기 — 그것만 저장하는 동안 읽는다. */
  async function load(byUser: boolean, after = false): Promise<boolean> {
    if (!state.owner || (write && !after)) return false;
    stopReads();
    const mine = (current = new AbortController());
    freshBoard = false;
    set({ ...state, phase: state.phase === 'idle' ? 'loading' : state.phase, refreshing: byUser || state.refreshing });
    const sentAt = deps.clock.device();
    const result = await deps.call({ method: 'GET', path: 'cleaning/board', signal: mine.signal }).catch(lost);
    if (current !== mine) return false;
    current = null;
    if (again) {
      again = false;
      queueSignal();
    }
    const data = result.kind === 'ok' ? parseBoard(result.data) : null;
    if (data) {
      doubted = false;
      deps.clock.sync(sentAt, Date.parse(data.serverNow));
      // 날짜가 바뀌었으면 옛 값을 버린다 — 어제의 방 · 사람을 오늘 것으로 그리지 않는다.
      const sameDay = state.data?.today === data.today;
      const before = sameDay ? state.data : null;
      const keepBoard = data.board.status === 'error' && before?.board.status === 'ok';
      const keepPeople = data.people.status === 'error' && before?.people.status === 'ok';
      freshBoard = data.board.status !== 'error';
      set({
        ...state,
        phase: 'ready',
        data: { ...data, board: keepBoard ? before.board : data.board, people: keepPeople ? before.people : data.people, live: data.live ?? before?.live ?? null },
        refreshing: false,
        stale: keepBoard || keepPeople ? 'error' : null,
        unsettled: freshBoard || !sameDay ? null : state.unsettled,
      });
      // 응답이 준 주제 · 종류로 듣는다(같은 주제면 연결은 그대로).
      listen();
      // 방 구역을 못 읽어 잠긴 방이 남았다 — 간격을 처음으로 돌리지 않고 또 읽는다.
      if (state.unsettled) heal();
      else healAttempt = 0;
      return true;
    }
    if (refused(result)) return false;
    if (result.kind === 'aborted') {
      set({ ...state, refreshing: false });
      heal();
      return false;
    }
    const failure: CleaningFailure = result.kind === 'network' ? 'offline' : result.kind === 'maintenance' ? 'maintenance' : 'error';
    set({ ...state, phase: state.data ? state.phase : failure, refreshing: false, stale: state.data ? failure : null });
    // 잠긴 방이 남아 있으면 까닭(서버 오류 · 점검)과 상관없이 다시 읽는다 — 아니면 그 방이 잠긴 채 남는다.
    if (failure === 'offline' || state.unsettled) heal();
    return false;
  }

  function wake() {
    if (resting()) return;
    healAttempt = 0;
    void load(false);
  }

  /** 화면이 안 보이는 사이 저장이 끝났다 — 옛 상태를 남기지 않고, 다시 보일 때 처음부터 읽는다. */
  function settleHidden(): SaveEnd {
    write = null;
    set({ ...IDLE, owner: state.owner, phase: 'loading' });
    return { kind: 'dropped' };
  }

  const rowOf = (roomKey: string): AppCleaningBoardRow | null => (state.data?.board.status === 'ok' ? (state.data.board.data.rows.find((row) => row.roomKey === roomKey) ?? null) : null);

  /** 담당 넣기 · 빼기 — 잠그고, 한 사람씩 보내고, 다시 읽어 판정한다. */
  async function save(request: SaveRequest): Promise<SaveEnd> {
    const row = rowOf(request.roomKey);
    const date = state.data?.today;
    const steps = [...request.add.map((seat) => ({ put: true, seat })), ...request.remove.map((seat) => ({ put: false, seat }))];
    if (write || !state.owner || resting() || !row || !date || steps.length === 0 || state.unsettled === request.roomKey) return { kind: 'dropped' };
    const mine = gen;
    stopReads();
    stopSignals();
    write = new AbortController();
    set({ ...state, saving: request.roomKey, refreshing: false });

    const added: Seat[] = [];
    const removed: Seat[] = [];
    let gone = 0;
    /** 넣으려던 사람이 이미 들어 있었다(그사이 남이 넣음) — 이번 요청이 넣은 것이 아니다. */
    let had = 0;
    /** 답을 못 받고 다시 읽어 확인한 단계가 있다 — 누가 한 것인지 모르니 되돌리기를 내놓지 않는다. */
    let guessed = false;
    let why: BoardProblem | null = null;
    /** 답을 못 받은 단계 — 저장됐는지 모른다. */
    let open: { put: boolean; seat: Seat; offline: boolean } | null = null;
    let left = steps.length;
    for (const step of steps) {
      const path = step.put ? 'cleaning/board/assign' : 'cleaning/board/unassign';
      const result = await deps.call({ method: 'POST', path, body: { date, roomKey: request.roomKey, userId: step.seat.userId }, signal: write.signal }).catch(lost);
      if (mine !== gen) return { kind: 'dropped' };
      // 401 은 버리지 않는다 — 저장됐는지 모르는 답으로 두고 다시 읽어 판정한다(그 읽기도 401 이면 세션 확인으로 간다).
      const doubt = result.kind === 'error' && APP_API_ERROR_STATUS[result.errorKey] === 401;
      if (!doubt && refused(result)) return { kind: 'dropped' };
      left -= 1;
      const answer = result.kind === 'ok' ? parseBoardChange(result.data, step.put ? 'assign' : 'unassign') : ({ kind: 'unknown' } as const);
      if (answer.kind === 'recorded') (step.put ? added : removed).push(step.seat);
      // 「이미 됨」은 넣기든 빼기든 이번 요청이 한 일이 아니다 — 따로 세고, 되돌릴 것에 넣지 않는다(남의 배정을 되돌리지 않게).
      else if (answer.kind === 'already_recorded') {
        if (step.put) had += 1;
        else gone += 1;
      } else if (answer.kind === 'refused') {
        why = answer.reason;
        break;
      } else {
        // 답이 없거나(끊김 · 점검 · 취소 · 401) 서버 오류 · 모르는 답 — 더 보내지 않는다.
        open = { ...step, offline: result.kind === 'network' || result.kind === 'maintenance' || result.kind === 'aborted' };
        break;
      }
    }
    if (hidden) return settleHidden();
    // 성공이든 거절이든 모르든 지금 담당을 다시 읽는다. 끝날 때까지 단추는 잠긴 채다.
    const loaded = await load(false, true);
    if (mine !== gen) return { kind: 'dropped' };
    if (hidden) return settleHidden();
    write = null;
    const read = loaded && freshBoard;
    const now = read ? rowOf(request.roomKey) : null;
    const saved = () => added.length + removed.length;

    const stopped = (problem: BoardProblem): SaveEnd => ({ kind: 'stopped', why: problem, saved: saved() });
    // 되돌리기는 새 담당을 실제로 읽었고, 사람을 넣을 수 있는 방이고(웹과 같다), 이번 요청이 바꾼 것이 분명할 때만 내놓는다.
    const done = (): SaveEnd => ({ kind: 'done', roomKey: request.roomKey, roomName: row.roomName, added, removed, gone, had, canUndo: !!now && now.canAdd && !guessed && saved() > 0 });
    let end: SaveEnd;
    if (open) {
      const problem: BoardProblem = open.offline ? 'network' : 'generic';
      // 다시 읽은 담당으로만 확인한다. 못 읽었거나 그 방이 목록에 없으면 모른다.
      if (!now) end = { kind: 'unsure', saved: saved() };
      else if (now.people.some((person) => person.userId === open.seat.userId) === open.put) {
        (open.put ? added : removed).push(open.seat);
        guessed = true;
        end = left > 0 ? stopped(problem) : done();
      } else end = stopped(problem);
    } else if (why) end = stopped(why);
    else end = done();

    // 새 담당을 못 읽었는데 저장됐거나 저장됐을 수 있다 — 그 방은 새로 읽을 때까지 잠근다.
    const maybe = !read && (end.kind === 'unsure' || saved() > 0);
    set({ ...state, saving: null, unsettled: maybe ? request.roomKey : state.unsettled });
    // 확인하는 읽기가 끊겼다(실패가 아니라 못 한 것) — 지금 한다. 잠긴 방이 남았으면 까닭과 상관없이 풀릴 때까지 다시 읽는다.
    if (!loaded && !state.stale) void load(false);
    else if (state.unsettled || (!loaded && state.stale === 'offline')) heal();
    return end;
  }

  return {
    getState: () => state,
    /** 서버의 지금(ms) — 「청소 중 12분」은 이것으로 센다. */
    serverNow: () => deps.clock.now(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    enter(owner: string) {
      if (state.owner === owner) return;
      doubted = false;
      drop({ ...IDLE, owner });
      listen();
      wake();
    },
    leave() {
      doubted = false;
      if (state.owner !== null || state.phase !== 'idle') drop(IDLE);
    },
    reload: () => load(true),
    save,
    shown(visible: boolean) {
      if (hidden === !visible) return;
      hidden = !visible;
      if (!hidden) {
        listen();
        return wake();
      }
      stopReads();
      stopSignals();
      deps.live.stop();
      set({ ...state, refreshing: false });
    },
    paused() {
      background = true;
      deps.clock.paused();
      if (healTimer !== null) deps.clearTimer(healTimer);
      healTimer = null;
      stopSignals();
      deps.live.paused();
    },
    resumed() {
      if (!background) return;
      background = false;
      deps.clock.resumed();
      deps.live.resumed();
      wake();
    },
    tokenChanged: () => deps.live.tokenChanged(),
    /** 저장을 보내는 중 — 앱 틀이 화면을 바꾸지 않는다. */
    writing: () => state.saving !== null,
  };
}

export type CleaningBoardStore = ReturnType<typeof createCleaningBoardStore>;

/** 문지기 — 세션은 준비됐는데 자료가 비어 있는 채로 남지 않게 한다(「오늘 내 방」과 같다). */
export function createCleaningBoardGate(deps: { store: Pick<CleaningBoardStore, 'enter' | 'leave'>; session: () => Pick<SessionState, 'phase' | 'switching' | 'ending'> }) {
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

export type CleaningBoardGateKeeper = ReturnType<typeof createCleaningBoardGate>;
