// 네이티브 「오늘 내 방」의 자료 — `GET /cleaning/my-rooms` 읽기, 시작 · 끝내기 · 되돌리기 · 지난 기록 닫기, 방 하나의 출입 번호.
// 순수 로직(호출 · 시계 · 타이머는 밖에서 넣는다). 구조는 근태(`attendance/store.ts`)와 같다.
//
// 지키는 것:
//  - **마지막 요청만 · 세대**: 늦은 답은 버린다. 회사나 사람이 바뀌면(`owner`) · 로그아웃 · 401 · 403 이면 요청을 끊고 비운다.
//  - **미리 성공으로 보이지 않는다**: 쓰기는 서버가 `recorded` · `already_recorded` 라고 하거나, 다시 읽어 그렇게 돼 있을 때만 `done` 이다.
//  - **스스로 다시 보내지 않는다**: 답을 못 받으면 `GET` 으로 확인만 한다. 그 읽기도 실패하면 `unsure` — 마지막으로 읽은 방 목록은 그대로
//    두되(지하 · 엘리베이터에서 목록을 잃지 않게) 확인될 때까지 쓰기를 잠그고, 그 방(`unsettled`)은 화면이 「대기」「청소 중」으로 단정하지 않는다.
//    다시 읽어 그 구역이 새로 오면 풀린다.
//  - **읽은 뒤의 읽기 실패**: 연결 없음 · 5xx 는 보던 것을 두고 `stale` 로 표시만 한다(쓰기는 막지 않는다 — 서버가 판정한다).
//    서버가 구역 하나만 `error` 로 줘도 같다 — 같은 날 앞서 읽은 값이 있으면 그것을 두고 표시만, 없거나 날짜가 바뀌었으면 못 읽음이다.
//    앞서 읽은 값을 둔 구역은 「새로 읽은 것」이 아니다: 쓰기 확인에도, 모름을 푸는 데도 쓰지 않는다.
//  - **한 번에 하나**: 쓰는 동안 다른 쓰기 · 읽기를 받지 않는다. 두 번 눌러도 한 번만 간다.
//  - **출입 번호**: 방을 열 때 그 방 하나만 읽어 이 메모리(`state.code`)에만 둔다. 다른 방을 열면 · 화면을 떠나면 · 앱이 뒤로 가면 ·
//    회사가 바뀌면 지운다. 기기 저장소 · 로그 · 오류 보고에 쓰지 않는다. 못 읽은 것(`failed`)과 번호 없음(`none`)을 섞지 않는다.
//  - **실시간**: 보이는 동안만 배정 신호(`cleaning_assign`)를 듣고 다시 읽는다. 몰려 온 신호는 하나로 묶고, 쓰는 동안 온 것은 버린다
//    (쓰기가 끝나면 어차피 다시 읽는다). 화면을 떠나면 · 회사가 바뀌면 · 로그아웃하면 구독을 끊는다.
import type { ApiRequest, ApiResult } from '../core/api';
import { CLEANING_LIVE_EVENT, cleaningLiveTopic, isCleaningSignal, isLiveSignal } from '../core/cleaning';
import { APP_API_ERROR_STATUS, type AppCleaningLive, type AppMyRoom, type AppMyRoomSessionRequest, type AppMyRoomStaleCloseRequest, type AppMyRoomStartRequest } from '../core/contract';
import type { SessionState } from '../core/session';
import type { ServerClock } from '../home/serverClock';
import { sessionOrganization } from '../messages/gate';
import type { LiveManager } from '../messages/realtime';

import { parseCode, parseMyRooms, parseWrite, type MyRoomsData } from './parse';
import type { WriteProblem } from './view';

/** 연결이 끊겨 못 읽었을 때 스스로 다시 읽는 간격(두 배씩). 서버 오류는 스스로 되풀이하지 않는다. */
export const CLEANING_HEAL_BASE_MS = 2_000;
export const CLEANING_HEAL_MAX_MS = 30_000;
/** 실시간 신호가 몰릴 때 이만큼 모아 한 번만 읽는다(홈과 같다). */
export const CLEANING_SIGNAL_MS = 600;

export type CleaningFailure = 'offline' | 'maintenance' | 'error';
export type CleaningWrite = 'start' | 'finish' | 'undo' | 'close';
/** 보내는 중인 쓰기 — `key` = 방 키(지난 기록 닫기는 「치웠어요」/「안 치웠어요」). */
export type Sending = { write: 'start' | 'finish' | 'undo'; roomKey: string | null } | { write: 'close'; cleaned: boolean };

/**
 * 화면이 진동 · 알림을 정한다.
 * `unsure` = 답도 확인도 못 받았다(저장됐는지 모른다) · `dropped` = 보낼 수 없었거나 그 사이 화면 · 세션이 떠났다(아무것도 하지 않는다).
 */
export type WriteOutcome =
  | { kind: 'done'; write: CleaningWrite; sessionId: string; roomName: string; noClockIn: boolean; durationSeconds: number | null }
  | { kind: 'failed'; write: CleaningWrite; why: WriteProblem }
  | { kind: 'unsure'; write: CleaningWrite }
  | { kind: 'dropped' };

/** 출입 번호 — `failed` 는 못 읽은 것(다시), `none` 은 번호가 없는 것이다. */
export type CodeState =
  | { roomKey: string; status: 'loading' | 'none' | 'failed' }
  | { roomKey: string; status: 'ok'; doorCode: string }
  | { roomKey: string; status: 'refused'; reason: 'not_assigned' | 'support_mode' };

export type CleaningState = {
  /** 이 자료의 주인(회사 + 사람). */
  owner: string | null;
  phase: 'idle' | 'loading' | 'ready' | 'denied' | CleaningFailure;
  data: MyRoomsData | null;
  /** 사용자가 부른 다시 읽기(당김 · 「다시 시도」). */
  refreshing: boolean;
  /** 보이는 자료는 있는데 마지막 다시 읽기가 실패했다. */
  stale: CleaningFailure | null;
  sending: Sending | null;
  /** 저장됐는지 모르는 쓰기가 있다 — 그 구역을 다시 읽으면 풀린다. 그동안 쓰기를 받지 않는다. */
  unsure: CleaningWrite | null;
  /** 쓰기가 저장됐거나 저장됐을 수 있는데 새 상태를 못 읽은 방 — 보이는 상태(대기 · 청소 중)가 맞는지 모른다. */
  unsettled: string | null;
  code: CodeState | null;
};

const IDLE: CleaningState = { owner: null, phase: 'idle', data: null, refreshing: false, stale: null, sending: null, unsure: null, unsettled: null, code: null };

export type CleaningStoreDeps = {
  clock: ServerClock;
  call: (request: ApiRequest) => Promise<ApiResult<unknown>>;
  /** 배정이 바뀌었다는 신호 — 보이는 동안만 붙는다. */
  live: LiveManager;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** 401 · 403 — 앱 틀이 `/me` 로 로그인 · 권한을 다시 확인한다. */
  onSessionDoubt: () => void;
};

const lost = (): ApiResult<unknown> => ({ kind: 'network' });

export function createCleaningStore(deps: CleaningStoreDeps) {
  let state = IDLE;
  const listeners = new Set<() => void>();
  let gen = 0;
  let current: AbortController | null = null;
  let write: AbortController | null = null;
  let codeRead: AbortController | null = null;
  let hidden = true;
  let background = false;
  let healTimer: unknown = null;
  let healAttempt = 0;
  let doubted = false;
  let signalTimer: unknown = null;
  /** 읽는 사이 신호가 왔다 — 끝나면 한 번 더 읽는다. */
  let again = false;
  /** 마지막 읽기에서 새로 온 구역 — 앞서 읽은 값을 그대로 둔 구역은 false 다. */
  let fresh = { day: false, stale: false };

  function set(next: CleaningState) {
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
    // 안 보이는 동안 · 쓰는 동안 온 것은 버려도 된다 — 다시 보일 때 · 쓰기가 끝날 때 늘 새로 읽는다.
    if (resting() || !state.owner || write) return;
    if (current) again = true;
    else queueSignal();
  }

  /** 서버가 마지막 응답에 실어 준 주제(없으면 null — 앱이 이름을 만든다). */
  let heard: AppCleaningLive | null = null;
  /** 지금 듣고 있는 주제 · 사건. */
  let tuned: string | null = null;

  /** 들을 곳 — 응답의 `live` 가 있으면 그것, 없으면(옛 서버 · 첫 읽기 전) 회사 주제를 만든다(`owner` = 회사:사람). */
  function liveTarget(): { topic: string; event: string } | null {
    if (heard) return { topic: heard.topic, event: heard.event };
    const organizationId = state.owner?.split(':')[0];
    return organizationId ? { topic: cleaningLiveTopic(organizationId), event: CLEANING_LIVE_EVENT } : null;
  }

  /** 보이고 주인이 있을 때만 듣는다. 어떤 신호에 다시 읽을지는 올 때의 `heard.kinds` 로 본다. */
  function listen() {
    const target = hidden || !state.owner ? null : liveTarget();
    if (!target) return;
    tuned = `${target.topic}#${target.event}`;
    deps.live.start(target, { onSignal: (payload) => (heard ? isLiveSignal(payload, heard.kinds) : isCleaningSignal(payload)) && signal(), onCatchUp: signal });
  }

  /** 응답이 준 주제가 듣던 것과 다를 때만 다시 듣는다(같으면 구독을 건드리지 않는다). */
  function retune(live: AppCleaningLive | null) {
    heard = live;
    const target = liveTarget();
    if (tuned !== null && target && tuned !== `${target.topic}#${target.event}`) listen();
  }

  function stopCode() {
    codeRead?.abort();
    codeRead = null;
  }

  /** 번호를 메모리에서 지운다. */
  function forgetCode() {
    stopCode();
    if (state.code) set({ ...state, code: null });
  }

  function drop(next: CleaningState) {
    gen += 1;
    stopReads();
    stopSignals();
    deps.live.stop();
    heard = null;
    tuned = null;
    stopCode();
    write?.abort();
    write = null;
    healAttempt = 0;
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

  /** 새 자료를 그렸으면 true. `after` = 쓰기의 결과를 확인하는 읽기 — 그것만 쓰는 동안 읽는다. */
  async function load(byUser: boolean, after = false): Promise<boolean> {
    if (!state.owner || (write && !after)) return false;
    stopReads();
    const mine = (current = new AbortController());
    fresh = { day: false, stale: false };
    set({ ...state, phase: state.phase === 'idle' ? 'loading' : state.phase, refreshing: byUser || state.refreshing });
    const sentAt = deps.clock.device();
    const result = await deps.call({ method: 'GET', path: 'cleaning/my-rooms', signal: mine.signal }).catch(lost);
    if (current !== mine) return false;
    current = null;
    if (again) {
      again = false;
      queueSignal();
    }
    const data = result.kind === 'ok' ? parseMyRooms(result.data) : null;
    if (data) {
      doubted = false;
      deps.clock.sync(sentAt, Date.parse(data.serverNow));
      retune(data.live);
      // 서버가 구역만 못 읽었다고 줬다 — 같은 날 앞서 읽은 값이 있으면 그것을 두고 「새로 읽지 못했어요」만 띄운다.
      const before = state.data?.today === data.today ? state.data : null;
      const keepDay = data.day.status === 'error' && before?.day.status === 'ok';
      const keepStale = data.stale.status === 'error' && !!before && before.stale.status !== 'error';
      fresh = { day: data.day.status !== 'error', stale: data.stale.status !== 'error' };
      const settled = state.unsure === 'close' ? fresh.stale : fresh.day;
      set({
        ...state,
        phase: 'ready',
        data: { ...data, day: keepDay ? before.day : data.day, stale: keepStale ? before.stale : data.stale },
        refreshing: false,
        stale: keepDay || keepStale ? 'error' : null,
        unsure: settled ? null : state.unsure,
        unsettled: fresh.day ? null : state.unsettled,
      });
      // 구역을 못 읽어 확인 못 한 것이 남았다 — 간격을 처음으로 돌리지 않고 또 읽는다.
      if (state.unsettled || state.unsure) heal();
      else healAttempt = 0;
      return true;
    }
    if (refused(result)) return false;
    if (result.kind === 'aborted') {
      // 토큰을 바꾸는 사이 세션이 달라졌다 — 곧 비워지거나 새 토큰으로 다시 읽으면 된다.
      set({ ...state, refreshing: false });
      heal();
      return false;
    }
    const failure: CleaningFailure = result.kind === 'network' ? 'offline' : result.kind === 'maintenance' ? 'maintenance' : 'error';
    set({ ...state, phase: state.data ? state.phase : failure, refreshing: false, stale: state.data ? failure : null });
    // 확인 못 한 것이 남아 있으면 까닭(서버 오류 · 점검)과 상관없이 다시 읽는다 — 아니면 그 방이 잠긴 채 남는다.
    if (failure === 'offline' || state.unsettled || state.unsure) heal();
    return false;
  }

  function wake() {
    if (resting()) return;
    healAttempt = 0;
    void load(false);
  }

  /** 화면이 안 보이는 사이 쓰기가 끝났다 — 옛 상태를 남기지 않고, 다시 보일 때 처음부터 읽는다. */
  function settleHidden(): WriteOutcome {
    write = null;
    set({ ...IDLE, owner: state.owner, phase: 'loading' });
    return { kind: 'dropped' };
  }

  const rooms = (): AppMyRoom[] => (state.data?.day.status === 'ok' ? state.data.day.data.rooms : []);
  const roomBySession = (sessionId: string) => rooms().find((room) => room.session?.id === sessionId) ?? null;

  type Plan = {
    sending: Sending;
    request: Omit<ApiRequest, 'signal'>;
    answerKey: 'start' | 'finish' | 'undo' | 'staleClose';
    roomName: string;
    /** 다시 읽은 자료에 이 쓰기가 들어가 있는가 — 들어가 있으면 그 기록. */
    landed: () => { sessionId: string; durationSeconds: number | null } | null;
  };

  /** 쓰기 하나 — 잠그고, 보내고, 다시 읽어 판정한다. */
  async function run(plan: Plan): Promise<WriteOutcome> {
    const kind = plan.sending.write;
    const mine = gen;
    stopReads();
    write = new AbortController();
    set({ ...state, sending: plan.sending, refreshing: false });
    const result = await deps.call({ ...plan.request, signal: write.signal }).catch(lost);
    if (mine !== gen) return { kind: 'dropped' };
    // 401 은 버리지 않는다 — 저장됐는지 모르는 답으로 두고 다시 읽어 판정한다(그 읽기도 401 이면 세션 확인으로 간다).
    const doubt = result.kind === 'error' && APP_API_ERROR_STATUS[result.errorKey] === 401;
    if (!doubt && refused(result)) return { kind: 'dropped' };
    // 버리는 것은 화면을 떠났을 때뿐이다. 앱이 잠깐 뒤로 간 것(제어 센터 · 전화)은 정상으로 판정한다.
    if (hidden) return settleHidden();
    const answer = result.kind === 'ok' ? parseWrite(result.data, plan.answerKey) : ({ kind: 'unknown' } as const);
    // 성공이든 거절이든 모르든 지금 상태를 다시 읽는다. 끝날 때까지 단추는 잠긴 채다.
    const loaded = await load(false, true);
    // 그 쓰기가 닿는 구역이 새로 왔을 때만 「읽은 것」이다 — 앞서 읽은 값으로는 판정하지 않는다.
    const read = loaded && (kind === 'close' ? fresh.stale : fresh.day);
    if (mine !== gen) return doubt ? { kind: 'unsure', write: kind } : { kind: 'dropped' };
    if (hidden) return settleHidden();
    write = null;
    const saved = answer.kind === 'recorded' || answer.kind === 'already_recorded';
    const found = read ? plan.landed() : null;
    let outcome: WriteOutcome;
    if (saved) outcome = { kind: 'done', write: kind, sessionId: answer.sessionId, roomName: plan.roomName, noClockIn: answer.noClockIn, durationSeconds: answer.durationSeconds ?? found?.durationSeconds ?? null };
    else if (answer.kind === 'refused') outcome = { kind: 'failed', write: kind, why: answer.reason };
    else if (found) outcome = { kind: 'done', write: kind, sessionId: found.sessionId, roomName: plan.roomName, noClockIn: false, durationSeconds: found.durationSeconds };
    else if (read) outcome = { kind: 'failed', write: kind, why: result.kind === 'network' || result.kind === 'maintenance' || result.kind === 'aborted' ? 'network' : 'generic' };
    else outcome = { kind: 'unsure', write: kind };
    // 새 상태를 못 읽었는데 저장됐거나 저장됐을 수 있다 — 마지막으로 읽은 목록은 두고, 그 방만 「확인 못 한 방」으로 둔다.
    const open = !read && outcome.kind !== 'failed';
    set({ ...state, sending: null, unsure: outcome.kind === 'unsure' ? kind : state.unsure, unsettled: open && plan.sending.write !== 'close' ? plan.sending.roomKey : state.unsettled });
    // 확인하는 읽기가 끊겼다(그 사이 화면을 떠났다 옴) — 실패가 아니라 못 한 것이니 지금 한다. 확인 못 한 것이 남았으면 까닭과 상관없이 풀릴 때까지 다시 읽는다.
    if (!loaded && !state.stale) void load(false);
    else if (state.unsettled || state.unsure || (!loaded && state.stale === 'offline')) heal();
    return outcome;
  }

  /** 저장됐는지 모르는 쓰기가 있으면 확인될 때까지 다른 쓰기를 받지 않는다. */
  const busy = () => !!write || !state.owner || resting() || state.unsure !== null;

  return {
    getState: () => state,
    /** 서버의 지금(ms) — 청소 시간은 이것으로 센다. */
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

    start(roomKey: string): Promise<WriteOutcome> {
      const room = rooms().find((item) => item.roomKey === roomKey);
      if (busy() || !room || !state.data) return Promise.resolve({ kind: 'dropped' });
      return run({
        sending: { write: 'start', roomKey },
        request: { method: 'POST', path: 'cleaning/my-rooms/start', body: { roomLabel: room.startLabel, date: state.data.today } satisfies AppMyRoomStartRequest },
        answerKey: 'start',
        roomName: room.roomName,
        landed() {
          const now = rooms().find((item) => item.roomKey === roomKey)?.session;
          return now?.mine && now.status === 'in_progress' ? { sessionId: now.id, durationSeconds: null } : null;
        },
      });
    },
    finish(roomKey: string): Promise<WriteOutcome> {
      const room = rooms().find((item) => item.roomKey === roomKey);
      const session = room?.session;
      if (busy() || !room || !session?.mine || session.status !== 'in_progress') return Promise.resolve({ kind: 'dropped' });
      return run({
        sending: { write: 'finish', roomKey },
        request: { method: 'POST', path: 'cleaning/my-rooms/finish', body: { sessionId: session.id } satisfies AppMyRoomSessionRequest },
        answerKey: 'finish',
        roomName: room.roomName,
        landed() {
          const now = roomBySession(session.id)?.session;
          return now?.status === 'completed' ? { sessionId: now.id, durationSeconds: now.durationSeconds } : null;
        },
      });
    },
    /** 끝낸 것을 되돌린다 — 끝내기의 답이 준 `sessionId` 로(방을 못 읽은 채여도 된다). */
    undo(sessionId: string, roomName: string): Promise<WriteOutcome> {
      if (busy() || !sessionId) return Promise.resolve({ kind: 'dropped' });
      return run({
        sending: { write: 'undo', roomKey: roomBySession(sessionId)?.roomKey ?? null },
        request: { method: 'POST', path: 'cleaning/my-rooms/undo', body: { sessionId } satisfies AppMyRoomSessionRequest },
        answerKey: 'undo',
        roomName,
        landed() {
          const now = roomBySession(sessionId)?.session;
          return now?.status === 'in_progress' ? { sessionId: now.id, durationSeconds: null } : null;
        },
      });
    },
    /** 닫지 않은 지난 청소를 닫는다. */
    closeStale(cleaned: boolean): Promise<WriteOutcome> {
      const stale = state.data?.stale;
      if (busy() || stale?.status !== 'ok') return Promise.resolve({ kind: 'dropped' });
      const { sessionId, roomName } = stale.data;
      return run({
        sending: { write: 'close', cleaned },
        request: { method: 'POST', path: 'cleaning/my-rooms/stale-close', body: { sessionId, cleaned } satisfies AppMyRoomStaleCloseRequest },
        answerKey: 'staleClose',
        roomName,
        landed() {
          const now = state.data?.stale;
          return now?.status === 'empty' || (now?.status === 'ok' && now.data.sessionId !== sessionId) ? { sessionId, durationSeconds: null } : null;
        },
      });
    },

    /** 방 하나의 출입 번호를 읽는다. 앞서 보던 번호는 바로 지운다. */
    async openCode(roomKey: string): Promise<void> {
      if (!state.owner || resting() || !roomKey) return;
      stopCode();
      const mine = (codeRead = new AbortController());
      const generation = gen;
      set({ ...state, code: { roomKey, status: 'loading' } });
      const result = await deps.call({ method: 'GET', path: `cleaning/my-rooms/codes?roomKey=${encodeURIComponent(roomKey)}`, signal: mine.signal }).catch(lost);
      if (codeRead !== mine || generation !== gen) return;
      codeRead = null;
      if (refused(result)) return;
      const answer = result.kind === 'ok' ? parseCode(result.data) : ({ kind: 'unknown' } as const);
      let code: CodeState;
      // 다른 방의 번호가 왔으면 보여 주지 않는다.
      if (answer.kind === 'ok') code = answer.roomKey === roomKey ? { roomKey, status: 'ok', doorCode: answer.doorCode } : { roomKey, status: 'failed' };
      else if (answer.kind === 'none') code = { roomKey, status: 'none' };
      else if (answer.kind === 'refused') code = { roomKey, status: 'refused', reason: answer.reason };
      // 서버 오류(500 `failed`) · 연결 끊김 · 모르는 답 — 번호가 없다는 뜻이 아니다.
      else code = { roomKey, status: 'failed' };
      set({ ...state, code });
    },
    closeCode: forgetCode,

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
      tuned = null;
      stopCode();
      set({ ...state, refreshing: false, code: null });
    },
    paused() {
      background = true;
      deps.clock.paused();
      if (healTimer !== null) deps.clearTimer(healTimer);
      healTimer = null;
      stopSignals();
      deps.live.paused();
      // 앱 전환 화면 · 남이 집어 든 기기에 번호가 남지 않게 한다.
      forgetCode();
    },
    resumed() {
      if (!background) return;
      background = false;
      deps.clock.resumed();
      deps.live.resumed();
      wake();
    },
    /** 접근 토큰이 바뀌었다 — 실시간 연결에 새 토큰을 준다. */
    tokenChanged: () => deps.live.tokenChanged(),
    /** 쓰기를 보내는 중 — 앱 틀이 화면을 바꾸지 않는다. */
    writing: () => state.sending !== null,
  };
}

export type CleaningStore = ReturnType<typeof createCleaningStore>;

/** 문지기 — 세션은 준비됐는데 자료가 비어 있는 채로 남지 않게 한다(까닭은 `messages/gate.ts` 머리와 같다). */
export function createCleaningGate(deps: { store: Pick<CleaningStore, 'enter' | 'leave'>; session: () => Pick<SessionState, 'phase' | 'switching' | 'ending'> }) {
  let wanted = false;
  const sync = () => {
    const session = deps.session();
    const organizationId = wanted ? sessionOrganization(session) : null;
    if (organizationId && session.phase.kind === 'ready') deps.store.enter(`${organizationId}:${session.phase.me.user.id}`);
  };
  return {
    /** 네이티브 「오늘 내 방」이 있다 / 없다 — 없으면 자료도 남기지 않는다. */
    want(on: boolean) {
      if (wanted === on) return;
      wanted = on;
      if (on) sync();
      else deps.store.leave();
    },
    sync,
  };
}

export type CleaningGateKeeper = ReturnType<typeof createCleaningGate>;
