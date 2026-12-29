// 네이티브 근태 홈의 자료 — `GET /attendance` 읽기와 휴게 · 퇴근 안내 쓰기. 순수 로직(호출 · 시계 · 타이머는 밖에서 넣는다).
//
// 지키는 것:
//  - **마지막 요청만 · 세대**: 늦은 답은 버린다. 회사나 사람이 바뀌면(`owner`) · 로그아웃 · 401 · 403 이면 요청을 끊고 비운다. 그 뒤에 온 답은 아무것도 못 바꾼다.
//  - **미리 성공으로 보이지 않는다**: 쓰기는 서버가 `recorded` · `already_recorded` 라고 하거나, 다시 읽어 그렇게 돼 있을 때만 `done` 이다.
//  - **스스로 다시 보내지 않는다**: 답을 못 받으면 `GET` 으로 확인만 한다. 그 읽기도 실패하면 보던 자료를 그대로 두므로, 사용자가 다시 누르면
//    처음과 같은 `sessionId` · `breakCount` 가 간다 — 서버가 이미 기록된 것을 알아본다(계약).
//  - **쓰는 동안 읽지 않는다**: 쓰기 전에 떠난 읽기가 뒤늦게 와서 옛 상태를 그리지 않게 끊고, 쓰기가 끝나면 한 번 읽는다.
//  - **남기지 않기**: 급여 · 근무 시각은 이 메모리에만 있다(기기 저장소 · 로그에 쓰지 않는다).
import type { ApiRequest, ApiResult } from '../core/api';
import { APP_API_ERROR_STATUS, type AppAttendanceBreakRequest, type AppAttendanceReminderRequest } from '../core/contract';
import type { SessionState } from '../core/session';
import type { ServerClock } from '../home/serverClock';
import { sessionOrganization } from '../messages/gate';

import { gateNeedsRead } from './gate';
import { parseAttendance, parseBreakAnswer, parseReminderAnswer, type AttendanceData } from './parse';

/** 연결이 끊겨 못 읽었을 때 스스로 다시 읽는 간격(두 배씩). 서버 오류는 스스로 되풀이하지 않는다. */
export const ATTENDANCE_HEAL_BASE_MS = 2_000;
export const ATTENDANCE_HEAL_MAX_MS = 30_000;
/** 촬영에서 돌아온 뒤 한 번 더 읽는 때 — 「확인 중」에 떠나면 첫 읽기가 서버의 저장보다 빠를 수 있다. */
export const ATTENDANCE_FOLLOW_UP_MS = 4_000;

export type AttendanceFailure = 'offline' | 'maintenance' | 'error';
export type BreakAction = AppAttendanceBreakRequest['action'];
export type ReminderAnswer = AppAttendanceReminderRequest['response'];
/** 휴게를 저장하지 못한 까닭. `generic` = 서버 오류 · 그 사이 바뀜 · 모르는 까닭. */
export type BreakProblem = 'network' | 'generic' | 'no_session' | 'already_on_break' | 'no_open_break';
/** 화면이 진동 · 이동을 정한다. `dropped` = 보낼 수 없었거나 그 사이 화면 · 세션 · 근무가 떠났다 — 아무것도 하지 않는다. */
export type WriteResult = 'done' | 'failed' | 'dropped';

export type ReminderPrompt = { sessionId: string; timeLabel: string; sending: ReminderAnswer | null; failed: boolean };

export type AttendanceState = {
  /** 이 자료의 주인(회사 + 사람). */
  owner: string | null;
  phase: 'idle' | 'loading' | 'ready' | 'denied' | AttendanceFailure;
  data: AttendanceData | null;
  /** 사용자가 부른 다시 읽기(당김 · 「다시 시도」). */
  refreshing: boolean;
  /** 보이는 자료는 있는데 마지막 다시 읽기가 실패했다. */
  stale: AttendanceFailure | null;
  /** 보내는 중인 휴게 — 결과를 확인해 화면이 새 상태가 될 때까지. */
  sending: BreakAction | null;
  problem: BreakProblem | null;
  /** 지금 띄울 「아직 근무 중인가요」 안내. */
  prompt: ReminderPrompt | null;
};

const IDLE: AttendanceState = { owner: null, phase: 'idle', data: null, refreshing: false, stale: null, sending: null, problem: null, prompt: null };

export type AttendanceStoreDeps = {
  clock: ServerClock;
  call: (request: ApiRequest) => Promise<ApiResult<unknown>>;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** 401 · 403 — 앱 틀이 `/me` 로 로그인 · 권한을 다시 확인한다(정지 · 잠김이면 거기서 로그아웃). */
  onSessionDoubt: () => void;
};

export function createAttendanceStore(deps: AttendanceStoreDeps) {
  let state = IDLE;
  const listeners = new Set<() => void>();
  let gen = 0;
  let current: AbortController | null = null;
  let write: AbortController | null = null;
  let hidden = true;
  let background = false;
  let healTimer: unknown = null;
  let healAttempt = 0;
  let triedAt = -Infinity;
  /** 401 뒤 다시 들어온 것인가 — 또 401 이면 되풀이하지 않고 오류로 선다. */
  let doubted = false;
  /** 이번에 화면을 보는 동안 닫은 안내의 근무 — 다시 들어오면 또 묻는다(웹과 같다). */
  let dismissed: string | null = null;
  /** 촬영 화면으로 갔다 — 돌아왔을 때 옛 상태(출근 전)를 보이지 않게 비운다. */
  let punching = false;
  /** 촬영에서 돌아왔다 — 한 번 더 읽어야 한다. */
  let followUp = false;
  let followTimer: unknown = null;

  function set(next: AttendanceState) {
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

  function stopFollowUp() {
    if (followTimer !== null) deps.clearTimer(followTimer);
    followTimer = null;
  }

  function drop(next: AttendanceState) {
    gen += 1;
    stopReads();
    stopFollowUp();
    followUp = false;
    write?.abort();
    write = null;
    healAttempt = 0;
    dismissed = null;
    punching = false;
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
    const ms = Math.min(ATTENDANCE_HEAL_MAX_MS, ATTENDANCE_HEAL_BASE_MS * 2 ** healAttempt);
    healAttempt += 1;
    healTimer = deps.setTimer(() => {
      healTimer = null;
      void load(false);
    }, ms);
  }

  function promptOf(data: AttendanceData): ReminderPrompt | null {
    const { reminder } = data;
    // 못 읽은 것으로 떠 있는 안내를 닫지 않는다.
    if (reminder.status === 'error') return state.prompt;
    if (reminder.status !== 'ok' || reminder.data.sessionId === dismissed || resting()) return null;
    return state.prompt?.sessionId === reminder.data.sessionId ? state.prompt : { ...reminder.data, sending: null, failed: false };
  }

  /** 새 자료를 그렸으면 true. `after` = 쓰기의 결과를 확인하는 읽기 — 그것만 쓰는 동안 읽는다. */
  async function load(byUser: boolean, after = false): Promise<boolean> {
    if (!state.owner || (write && !after)) return false;
    stopReads();
    const mine = (current = new AbortController());
    // 스스로 다시 읽는 동안 오류 안내를 깜빡이지 않는다. 「다시 시도」는 단추가 「불러오는 중」이 된다.
    set({ ...state, phase: state.phase === 'idle' ? 'loading' : state.phase, refreshing: byUser || state.refreshing });
    const sentAt = (triedAt = deps.clock.device());
    const result = await deps.call({ method: 'GET', path: 'attendance', signal: mine.signal }).catch((): ApiResult<unknown> => ({ kind: 'network' }));
    if (current !== mine) return false;
    current = null;
    const data = result.kind === 'ok' ? parseAttendance(result.data) : null;
    if (data) {
      doubted = false;
      healAttempt = 0;
      deps.clock.sync(sentAt, Date.parse(data.serverNow));
      set({ ...state, phase: 'ready', data, refreshing: false, stale: null, problem: after ? state.problem : null, prompt: promptOf(data) });
      return true;
    }
    if (refused(result)) return false;
    if (result.kind === 'aborted') {
      // 토큰을 바꾸는 사이 세션이 달라졌다 — 곧 비워지거나 새 토큰으로 다시 읽으면 된다.
      set({ ...state, refreshing: false });
      heal();
      return false;
    }
    const failure: AttendanceFailure = result.kind === 'network' ? 'offline' : result.kind === 'maintenance' ? 'maintenance' : 'error';
    set({ ...state, phase: state.data ? state.phase : failure, refreshing: false, stale: state.data ? failure : null });
    if (failure === 'offline') heal();
    return false;
  }

  function wake() {
    if (resting()) return;
    healAttempt = 0;
    void load(false);
    stopFollowUp();
    if (!followUp || !state.owner) return;
    followTimer = deps.setTimer(() => {
      followTimer = null;
      followUp = false;
      void load(false);
    }, ATTENDANCE_FOLLOW_UP_MS);
  }

  /** 쓰기 하나를 보낸다. 그 사이 세션이 떠났거나 401 · 403 이면 null. */
  async function send(request: Omit<ApiRequest, 'signal'>): Promise<ApiResult<unknown> | null> {
    const mine = gen;
    stopReads();
    write = new AbortController();
    const result = await deps.call({ ...request, signal: write.signal }).catch((): ApiResult<unknown> => ({ kind: 'network' }));
    return mine !== gen || refused(result) ? null : result;
  }

  /** 화면이 안 보이는 사이 쓰기가 끝났다 — 옛 상태를 남기지 않고, 다시 보일 때 처음부터 읽는다. */
  function settleHidden(): WriteResult {
    write = null;
    set({ ...IDLE, owner: state.owner, phase: 'loading' });
    return 'dropped';
  }

  async function sendBreak(action: BreakAction): Promise<WriteResult> {
    const clock = state.data?.clock;
    if (write || clock?.status !== 'ok' || resting()) return 'dropped';
    const { sessionId, breakCount } = clock.data;
    set({ ...state, sending: action, problem: null, refreshing: false });
    const result = await send({ method: 'POST', path: 'attendance/breaks', body: { action, sessionId, breakCount } satisfies AppAttendanceBreakRequest });
    if (!result) return 'dropped';
    if (resting()) return settleHidden();
    const answer = result.kind === 'ok' ? parseBreakAnswer(result.data) : ({ kind: 'unknown' } as const);
    // 성공이든 거절이든 모르든 지금 상태를 다시 읽는다. 끝날 때까지 단추는 잠긴 채다.
    const mine = gen;
    const read = await load(false, true);
    if (mine !== gen) return 'dropped';
    if (resting()) return settleHidden();
    write = null;
    const now = state.data?.clock;
    const landed =
      read &&
      now?.status === 'ok' &&
      now.data.sessionId === sessionId &&
      (action === 'start' ? now.data.state === 'on_break' && now.data.breakCount === breakCount + 1 : now.data.state === 'working' && now.data.breakCount === breakCount);
    // 까닭이 분명한 거절만 거절이다. `error` · 모르는 까닭은 저장된 뒤에 난 것일 수 있어 읽은 상태로 정한다.
    const unsure = answer.kind === 'unknown' || (answer.kind === 'refused' && (answer.reason === null || answer.reason === 'error'));
    const done = answer.kind === 'done' || (unsure && landed);
    let problem: BreakProblem | null = null;
    if (!done) {
      if (answer.kind === 'refused') problem = answer.reason === null || answer.reason === 'error' || answer.reason === 'state_changed' ? 'generic' : answer.reason;
      else problem = result.kind === 'network' || result.kind === 'maintenance' || result.kind === 'aborted' ? 'network' : 'generic';
    }
    // 저장된 것은 아는데 새 상태를 못 읽었다 — 옛 상태(근무 중 · 휴게 중)를 맞는 것처럼 두지 않는다.
    const data = done && !read && state.data ? { ...state.data, clock: { status: 'error' as const } } : state.data;
    set({ ...state, data, sending: null, problem });
    if (!read) {
      if (state.stale === 'offline') heal();
      // 확인하는 읽기가 끊겼다(그 사이 화면을 떠났다 옴) — 실패가 아니라 못 한 것이니 지금 한다.
      else if (!state.stale) void load(false);
    }
    return done ? 'done' : 'failed';
  }

  /** `left_work` 는 답을 저장하지 못해도 `done` 이다 — 정정 요청으로 가는 길을 막지 않는다(웹과 같다). */
  async function answerReminder(response: ReminderAnswer): Promise<WriteResult> {
    const prompt = state.prompt;
    if (write || !prompt || resting()) return 'dropped';
    set({ ...state, prompt: { ...prompt, sending: response, failed: false }, refreshing: false });
    const result = await send({ method: 'PUT', path: 'attendance/reminder', body: { response } satisfies AppAttendanceReminderRequest });
    if (!result) return 'dropped';
    if (resting()) return settleHidden();
    const answer = result.kind === 'ok' ? parseReminderAnswer(result.data) : 'unknown';
    let saved = answer === 'done';
    // 그 사이 근무가 끝났다 — 저장된 것이 아니니 성공이라 하지 않고, 닫고 지금 상태를 읽는다.
    const ended = answer === 'no_session';
    const mine = gen;
    if (response === 'still_working' && !saved && !ended) {
      const read = await load(false, true);
      if (mine !== gen) return 'dropped';
      if (resting()) return settleHidden();
      // 시트를 내린 것(`prompt` 가 없음)이 아니라 서버의 답(`reminder`)으로 정한다.
      saved = read && state.data?.reminder.status === 'empty';
    }
    write = null;
    if (saved || ended || response === 'left_work') {
      dismissed = prompt.sessionId;
      const data = (saved || ended) && state.data ? { ...state.data, reminder: { status: 'empty' as const } } : state.data;
      set({ ...state, data, prompt: null });
      // 쓰는 동안 미룬 읽기를 여기서 한다.
      if (response === 'still_working') void load(false);
      return ended && response === 'still_working' ? 'dropped' : 'done';
    }
    // 보내는 중에 시트를 내렸어도 못 했으면 다시 보여 준다 — 저장된 줄 알고 지나가지 않게.
    dismissed = null;
    set({ ...state, prompt: { ...(state.prompt ?? prompt), sending: null, failed: true } });
    if (state.stale === 'offline') heal();
    return 'failed';
  }

  return {
    getState: () => state,
    /** 서버의 지금(ms). */
    serverNow: deps.clock.now,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** 이 회사 · 이 사람의 근태로 들어간다. 안 보이는 중이면 보일 때 읽는다. */
    enter(owner: string) {
      if (state.owner === owner) return;
      drop({ ...IDLE, owner });
      if (!resting()) void load(false);
    },
    /** 회사 바꾸기 · 로그아웃 · 네이티브 근태가 꺼짐. */
    leave() {
      doubted = false;
      drop(IDLE);
    },
    reload: async () => void (await load(true)),
    /** 켜 둔 「이른 출근 막기」 화면 — 때가 됐으면 기준을 다시 받는다. */
    recheckGate() {
      const gate = state.data?.gate;
      if (gate?.status !== 'ok' || resting() || current || write) return;
      if (gateNeedsRead(gate.data, deps.clock.now(), deps.clock.device() - triedAt)) void load(false);
    },
    startBreak: () => sendBreak('start'),
    endBreak: () => sendBreak('end'),
    answerReminder,
    closePrompt() {
      if (!state.prompt) return;
      dismissed = state.prompt.sessionId;
      set({ ...state, prompt: null });
    },
    /** 촬영 화면을 연다(앱 틀이 부른다 — 어디서 열었든). 이미 숨어 있어도 된다. */
    goPunch() {
      punching = true;
    },
    shown(visible: boolean) {
      if (hidden === !visible) return;
      hidden = !visible;
      if (!hidden) {
        dismissed = null;
        if (punching) {
          punching = false;
          followUp = true;
          if (!write) set({ ...IDLE, owner: state.owner, phase: state.owner ? 'loading' : 'idle' });
        }
        return wake();
      }
      stopReads();
      stopFollowUp();
      followUp = false;
      if (punching && !write) set({ ...IDLE, owner: state.owner, phase: state.owner ? 'loading' : 'idle' });
      else set({ ...state, refreshing: false, problem: null, prompt: write ? state.prompt : null });
    },
    paused() {
      background = true;
      deps.clock.paused();
      stopFollowUp();
      if (healTimer !== null) deps.clearTimer(healTimer);
      healTimer = null;
    },
    resumed() {
      if (!background) return;
      background = false;
      deps.clock.resumed();
      wake();
    },
    /** 쓰기를 보내는 중 — 앱 틀이 화면을 바꾸지 않는다. */
    writing: () => state.sending !== null || !!state.prompt?.sending,
  };
}

export type AttendanceStore = ReturnType<typeof createAttendanceStore>;

/** 문지기 — 세션은 준비됐는데 근태가 비어 있는 채로 남지 않게 한다(까닭은 `messages/gate.ts` 머리와 같다). */
export function createAttendanceGate(deps: { store: Pick<AttendanceStore, 'enter' | 'leave'>; session: () => Pick<SessionState, 'phase' | 'switching' | 'ending'> }) {
  let wanted = false;
  const sync = () => {
    const session = deps.session();
    const organizationId = wanted ? sessionOrganization(session) : null;
    if (organizationId && session.phase.kind === 'ready') deps.store.enter(`${organizationId}:${session.phase.me.user.id}`);
  };
  return {
    /** 네이티브 근태가 있다 / 없다 — 없으면 자료도 남기지 않는다. */
    want(on: boolean) {
      if (wanted === on) return;
      wanted = on;
      if (on) sync();
      else deps.store.leave();
    },
    sync,
  };
}

export type AttendanceGateKeeper = ReturnType<typeof createAttendanceGate>;
