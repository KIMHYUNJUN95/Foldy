// 세션 흐름 — 켜기 · 로그인 · 넘기기 · `/me` · 회사 바꾸기 · 로그아웃을 한 곳에서 정한다. 순수 로직(React · 네이티브 없음).
// 지키는 것: ① 앞 사람의 웹 쿠키 · 저장소를 지운 뒤에만 새 사람이 들어간다 ② 늦게 온 결과는 epoch 가 다르면 버린다
// ③ 누구 · 어느 회사인지 확신할 수 없으면 웹 화면을 열지 않는다 ④ 저장소 오류는 「로그인 안 함」이 아니다.
import type { Api, ApiResult } from './api';
import type { ConfigIssue } from './config';
import {
  encodeAppWebSessionHeader,
  type AppGoogleLoginRequest,
  type AppMenuItem,
  type AppMeSuccess,
  type AppSaveBottomTabsRequest,
} from './contract';
import type { GoogleSignIn } from './google';
import { handoffStep, type HandoffEvent, type HandoffStage } from './handoff';
import { googleLoginOutcome, loginOutcome, meOutcome, type BlockReason, type LoginOutcome } from './login';
import { cleanItems } from './menu';
import type { ParsedLogin } from './parse';
import type { RefreshOutcome } from './refresh';
import { pickTabs } from './tabEdit';
import type { Vault } from './vault';

export type Phase =
  | { kind: 'booting' }
  | { kind: 'config-error'; issues: ConfigIssue[] }
  /** 이 기기에 저장된 로그인을 읽지 못했다 — 다시 시도하거나, 지우고 다시 로그인. */
  | { kind: 'storage-error' }
  | { kind: 'signed-out'; ended: boolean }
  | { kind: 'loading' }
  /** 프로필 · 회사 참여가 남았다 — 앱 안 웹 화면에서 이어 한다. */
  | { kind: 'onboarding' }
  | { kind: 'ready'; me: AppMeSuccess }
  | { kind: 'blocked'; reason: BlockReason }
  | { kind: 'maintenance' }
  | { kind: 'unreachable' };

export type SessionState = {
  phase: Phase;
  /** 사람 · 회사가 바뀔 때마다 오른다 — 웹 화면을 새로 만든다. */
  epoch: number;
  webStage: HandoffStage;
  handoffAttempt: number;
  switching: boolean;
  /** 끝내는 중(로그아웃 · 세션 끝) — 서버에서 닫기를 기다리는 동안 화면은 아직 준비 상태다. 이 동안 새로 읽지 않는다. */
  ending: boolean;
};

export const INITIAL_SESSION: SessionState = {
  phase: { kind: 'booting' },
  epoch: 0,
  webStage: 'checking',
  handoffAttempt: 0,
  switching: false,
  ending: false,
};

export type HandoffTicket = { kind: 'ok'; header: string } | { kind: 'rejected' } | { kind: 'unreachable' };

export type SwitchResult = 'ok' | 'failed' | 'unavailable';

/** `dropped` — 더 나중 저장이 있거나 회사 · 사람이 바뀌었다. 화면은 아무 안내도 하지 않는다. */
export type SaveTabsResult = 'ok' | 'failed' | 'dropped';

export type SessionLimits = {
  /** 지우기 한 번. 넘기면 지우지 못한 것으로 본다. */
  wipeMs: number;
  /** 로그아웃 때 서버 쪽(웹 세션 + 앱 세션) 전부. 기기 지우기는 이 뒤에 꼭 한다. */
  closeMs: number;
  /** 그 안에서 웹 로그아웃이 쓸 수 있는 몫 — 앱 세션을 닫을 시간이 남게. */
  webCloseMs: number;
  /** 기기의 Google 로그인 상태 지우기. 넘겨도 로그아웃은 끝난다. */
  googleMs: number;
};

export type SessionDeps = {
  origin: string;
  vault: Vault;
  api: Api;
  /** 웹 화면용 토큰이 곧 끝나면 갱신한다. */
  ensureWebFresh: () => Promise<RefreshOutcome>;
  wipe: {
    /** 웹 쿠키 · 저장소 · 캐시 · 서비스 워커를 모두 지운다. */
    everything: () => Promise<void>;
    /** 로그인 쿠키만 남기고 저장소 · 캐시를 지운다. */
    storage: () => Promise<void>;
  };
  now: () => number;
  /** 시험에서만 줄인다. */
  limits?: SessionLimits;
  onLanguage: (language: unknown) => void;
  onChange: (state: SessionState) => void;
  /**
   * 이 사람 · 이 회사의 화면을 떠난다 — 네이티브 화면이 실시간 구독을 끊고 메모리의 자료를 비운다.
   * 회사 바꾸기 · 로그아웃이 가장 먼저 부른다(여러 번 불려도 된다). 던져도 흐름은 이어진다.
   */
  onLeave?: () => void;
  /** Google 로그인(빌드에 클라이언트 id 가 있을 때만). 없으면 화면에 단추도 없다. */
  google?: GoogleSignIn;
};

const ME_REFRESH_GAP_MS = 60_000;
const LIMITS: SessionLimits = { wipeMs: 8_000, closeMs: 6_000, webCloseMs: 3_000, googleMs: 3_000 };

/** `ms` 안에 끝나면 true. 실패하거나 넘기면 false — 넘긴 일은 기다리지 않을 뿐 멈추지는 못한다. */
function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    work.then(
      () => done(true),
      () => done(false),
    );
  });
}

export function createSessionController(deps: SessionDeps) {
  const limits = deps.limits ?? LIMITS;
  const unsubscribeRealtime = () => {
    try {
      deps.onLeave?.();
    } catch {
      // 비우기가 실패해도 로그아웃 · 회사 바꾸기는 끝까지 간다.
    }
  };
  let state = INITIAL_SESSION;
  let lastMeAt = 0;
  let controllers = new Set<AbortController>();
  /** 끝내는 중 — 앱이 시작한 로그아웃과 웹 화면이 알린 로그아웃이 겹쳐도 한 번만 닫는다. */
  let ending: Promise<void> | null = null;
  /** 지우기는 겹치지 않게 한 줄로. */
  let wiping: Promise<unknown> = Promise.resolve();
  /**
   * 로그인 시도 번호. 새 시도(비밀번호 · Google) · 끝내기(로그아웃) · 들어가기가 올린다 — 답을 기다리던 앞 시도는 그때부터
   * 「늦은 것」이라, 답이 와도 들어가지 않고 서버가 연 세션만 닫는다. 가장 나중에 시작한 하나만 들어간다.
   */
  let attempt = 0;
  /** 지금 진행 중인 Google 로그인의 시도 번호 — 끝나거나 비밀번호 로그인이 시작될 때까지 Google 단추를 다시 받지 않는다. */
  let googleAttempt: number | null = null;
  /** 들어가기로 정한 사람을 저장하는 중 — 이 짧은 사이에 온 새 로그인은 받지 않는다(둘 다 들어가면 앞의 세션이 서버에 남는다). */
  let committing = false;
  /**
   * 하단 탭 저장 — 먼저 화면에 반영하고(`wanted`) 실패하면 서버가 마지막으로 말한 값(`confirmed`)으로 되돌린다.
   * `epoch` 가 다르면 앞 회사 · 앞 사람의 것이라 쓰지 않는다.
   */
  let tabEdit: { epoch: number; confirmed: AppMenuItem[]; wanted: AppMenuItem[] } | null = null;
  let tabSeq = 0;
  /** 탭을 고칠 때와 저장이 끝날 때마다 오른다 — `/me` 를 보낸 뒤 달라졌으면 그 답의 탭은 옛것일 수 있다. */
  let tabMark = 0;
  /** 마지막 저장이 끝나고 화면에 남은 탭. */
  let settledTabs: { epoch: number; tabs: AppMenuItem[] } | null = null;
  /** 저장 요청은 한 줄로 — 두 번 고치면 서버에도 고친 순서로 들어간다. */
  let tabQueue: Promise<unknown> = Promise.resolve();
  const CANCELLED: LoginOutcome = { kind: 'cancelled' };

  /** 기기에 남은 Google 로그인 상태를 지운다 — 다음 사람이 계정을 고를 수 있게. 실패 · 시간 넘김은 넘어간다. */
  const forgetGoogle = (): Promise<unknown> =>
    deps.google ? within(Promise.resolve().then(deps.google.forget), limits.googleMs) : Promise.resolve();

  function set(patch: Partial<SessionState>) {
    state = { ...state, ...patch };
    deps.onChange(state);
  }
  const show = (phase: Phase) => set({ phase });

  /** 그 사이 사람 · 회사가 바뀌었거나 끝내는 중이면 false — 늦은 결과로 화면을 되살리지 않는다. */
  const alive = (epoch: number) => epoch === state.epoch && !ending;

  /**
   * 지우기 한 번. 답이 없으면 실패로 보고 줄을 놓아준다 — 다음 시도는 새로 지운다. 넘긴 지우기가 뒤늦게 이어져
   * 다음 사람의 쿠키를 건드리지 않는 것은 네이티브 모듈이 지킨다(새 지우기가 시작되면 앞의 것은 거기서 멈춘다).
   */
  function wipe(kind: 'everything' | 'storage'): Promise<boolean> {
    const next = wiping.then(() => within(Promise.resolve().then(deps.wipe[kind]), limits.wipeMs));
    wiping = next;
    return next;
  }

  function abortAll() {
    for (const controller of controllers) controller.abort();
    controllers = new Set();
  }

  async function readMe(): Promise<ApiResult<unknown>> {
    const controller = new AbortController();
    controllers.add(controller);
    try {
      return await deps.api({ method: 'GET', path: 'me', signal: controller.signal });
    } finally {
      controllers.delete(controller);
    }
  }

  /** 기기에서 지운다 — 요청 끊기 → 토큰 → 화면 내리기 → 웹 쿠키 · 저장소. 서버 연결과 상관없이 끝난다. */
  async function clearDevice(ended: boolean): Promise<void> {
    unsubscribeRealtime();
    abortAll();
    const forgotten = forgetGoogle();
    const cleared = deps.vault.clear();
    // 웹 화면이 살아 있으면 지운 쿠키를 다시 쓸 수 있다 — 먼저 화면을 내린다.
    set({ epoch: state.epoch + 1, webStage: 'checking', switching: false, phase: { kind: 'signed-out', ended } });
    await cleared;
    // 실패해도 다음 로그인이 들어가기 전에 다시 지운다(그때도 못 지우면 들어가지 않는다).
    await wipe('everything');
    await forgotten;
  }

  /** 설계 §4-4: ① 웹 세션 ② 앱 세션. 웹에 아직 넘기지 않았으면 그 토큰도 앱 세션과 같이 닫는다. */
  async function closeOnServer(signal: AbortSignal, webSignOut?: () => Promise<void>): Promise<void> {
    const web = deps.vault.record()?.web;
    if (webSignOut && state.webStage === 'entered') await within(Promise.resolve().then(webSignOut), limits.webCloseMs);
    else show({ kind: 'loading' });
    const webAccessToken = web?.state === 'pending' ? web.tokens.accessToken : null;
    for (let left = 2; left > 0 && deps.vault.record() && !signal.aborted; left -= 1) {
      const result = await deps.api({ method: 'POST', path: 'auth/logout', body: { webAccessToken }, signal });
      if (result.kind !== 'error' || result.errorKey !== 'unavailable') return;
    }
  }

  /** 계정 창을 기다리던 Google 시도를 버린다 — 기다림이 바로 끝나고 Google 단추도 다시 받는다. */
  function dropGoogleAttempt(): void {
    if (googleAttempt === null) return;
    googleAttempt = null;
    deps.google?.abandon();
  }

  function end(ended: boolean, webSignOut?: () => Promise<void>): Promise<void> {
    // 이 앞에 시작해 아직 답을 기다리는 로그인은 끝낸 뒤에 들어오면 안 된다.
    if (!ending) {
      attempt += 1;
      dropGoogleAttempt();
    }
    ending ??= (async () => {
      set({ ending: true });
      unsubscribeRealtime();
      const controller = new AbortController();
      try {
        // 서버에서 닫지 못해도(오프라인 · 시간 넘김) 기기 것은 지운다.
        await within(closeOnServer(controller.signal, webSignOut), limits.closeMs);
      } finally {
        controller.abort();
        await clearDevice(ended);
      }
    })().finally(() => {
      ending = null;
      // 끝내기가 중간에 실패해 세션이 남았어도 「끝내는 중」은 푼다 — 화면이 다시 채워진다.
      set({ ending: false });
    });
    return ending;
  }

  /**
   * 회사가 바뀌었다 — 옛 회사의 화면을 내리고 웹 저장소 · 캐시를 비운다(로그인 쿠키는 남긴다).
   * 비우지 못하면 새 회사 화면에 옛 회사 자료가 보일 수 있다 — 열지 않고 모두 지운 뒤 다시 로그인. 이어 가도 되면 true.
   */
  async function leaveOrganization(): Promise<boolean> {
    unsubscribeRealtime();
    abortAll();
    const epoch = state.epoch + 1;
    set({ epoch, phase: { kind: 'loading' } });
    const wiped = await wipe('storage');
    if (!alive(epoch)) return false;
    if (!wiped) await end(true);
    return wiped;
  }

  function showTabs(bottomTabs: AppMenuItem[]): void {
    if (state.phase.kind === 'ready') show({ kind: 'ready', me: { ...state.phase.me, bottomTabs } });
  }

  async function saveBottomTabs(tabIds: readonly string[]): Promise<SaveTabsResult> {
    if (ending || state.switching || state.phase.kind !== 'ready') return 'dropped';
    const { me } = state.phase;
    const { epoch } = state;
    const wanted = pickTabs(tabIds, me.menu.tabCandidates, me.bottomTabs);
    if (wanted.length === 0) return 'failed';
    const mine = (tabSeq += 1);
    const edit = { epoch, confirmed: tabEdit?.epoch === epoch ? tabEdit.confirmed : me.bottomTabs, wanted };
    tabEdit = edit;
    tabMark += 1;
    showTabs(wanted);
    /** 이 저장이 아직 화면의 주인인가. */
    const current = () => mine === tabSeq && alive(epoch);

    const controller = new AbortController();
    const turn = tabQueue.then(async (): Promise<ApiResult<unknown>> => {
      // 기다리는 사이 다시 고쳤거나 회사 · 사람이 바뀌었다 — 보내지 않는다.
      if (!current()) return { kind: 'aborted' };
      controllers.add(controller);
      try {
        const body: AppSaveBottomTabsRequest = { tabIds: wanted.map((item) => item.id) };
        return await deps.api({ method: 'PUT', path: 'bottom-tabs', body, signal: controller.signal });
      } finally {
        controllers.delete(controller);
      }
    });
    tabQueue = turn.catch(() => undefined);
    const result = await turn.catch((): ApiResult<unknown> => ({ kind: 'network' }));

    if (!alive(epoch)) return 'dropped';
    tabMark += 1;
    // 회사 바꾸기가 끊은 요청은 답이 와도 믿지 않는다.
    const saved = result.kind === 'ok' && !controller.signal.aborted ? cleanItems((result.data as { bottomTabs?: unknown } | null)?.bottomTabs) : null;
    if (mine !== tabSeq) {
      // 더 나중에 고친 것이 있다 — 되돌릴 자리만 새로 적는다.
      if (saved?.length && tabEdit?.epoch === epoch) tabEdit.confirmed = saved;
      return 'dropped';
    }
    const back = tabEdit?.epoch === epoch ? tabEdit.confirmed : edit.confirmed;
    tabEdit = null;
    settledTabs = { epoch, tabs: saved ? (saved.length > 0 ? saved : wanted) : back };
    if (saved) {
      if (saved.length > 0) showTabs(saved);
      return 'ok';
    }
    showTabs(back);
    if (result.kind === 'error' && result.errorKey === 'unauthorized') {
      void end(true);
      return 'dropped';
    }
    return result.kind === 'aborted' || controller.signal.aborted ? 'dropped' : 'failed';
  }

  /** `mark` — 이 `/me` 를 보낼 때의 `tabMark`. */
  async function applyMe(result: ApiResult<unknown>, silent: boolean, mark: number): Promise<void> {
    if (result.kind === 'aborted') return;
    const outcome = meOutcome(result);
    switch (outcome.kind) {
      case 'ready': {
        const record = deps.vault.record();
        const { me } = outcome;
        if (!record || record.userId !== me.user.id) return end(true);
        if (record.orgId && record.orgId !== me.organization.id) {
          if (!(await leaveOrganization())) return;
        }
        const { epoch } = state;
        lastMeAt = deps.now();
        await deps.vault.setOrganization(me.organization.id);
        await deps.vault.flush();
        if (!alive(epoch)) return;
        deps.onLanguage(me.user.language);
        // 탭을 저장하는 중에 온 `/me` 는 아직 옛 탭일 수 있다 — 화면은 고친 탭을 지키고, 되돌릴 자리만 새로 적는다.
        const late = mark !== tabMark;
        if (tabEdit?.epoch === epoch) {
          if (!late) tabEdit.confirmed = me.bottomTabs;
          return show({ kind: 'ready', me: { ...me, bottomTabs: tabEdit.wanted } });
        }
        // 보낸 뒤에 저장이 끝났다 — 탭만 저장한 값을 지킨다(회사가 바뀌었으면 epoch 가 달라 새 회사의 탭을 쓴다).
        const bottomTabs = late && settledTabs?.epoch === epoch ? settledTabs.tabs : me.bottomTabs;
        return show({ kind: 'ready', me: { ...me, bottomTabs } });
      }
      case 'onboarding':
        return show({ kind: 'onboarding' });
      case 'blocked':
        return show({ kind: 'blocked', reason: outcome.reason });
      case 'signed-out':
        return end(true);
      case 'maintenance':
      case 'unreachable':
        if (!silent) show({ kind: outcome.kind });
    }
  }

  async function loadMe(silent: boolean): Promise<void> {
    const epoch = state.epoch;
    const mark = tabMark;
    const result = await readMe();
    if (!alive(epoch)) return;
    await applyMe(result, silent, mark);
  }

  /** 들어가지 않는 로그인이 서버에 연 세션(앱 · 웹)을 닫는다 — 로그아웃과 같은 주소. 부른 쪽은 기다리지 않는다. 닿지 못했으면 한 번만 더. */
  async function closeLogin(login: ParsedLogin): Promise<void> {
    for (let left = 2; left > 0; left -= 1) {
      const result = await deps.api({
        method: 'POST',
        path: 'auth/logout',
        token: login.app.accessToken,
        body: { webAccessToken: login.web.accessToken },
      });
      if (result.kind !== 'network' && (result.kind !== 'error' || result.errorKey !== 'unavailable')) return;
    }
  }

  /**
   * 로그인 응답을 받은 뒤 — 비밀번호 · Google 이 같이 쓴다. 앞 사람 것을 지우고 저장한 다음에만 들어간다.
   * `mine` 이 지금 시도 번호와 다르면 늦은 답이다(그 사이 다른 로그인 · 로그아웃이 있었다) — 들어가지 않고, 안내도 하지 않는다.
   */
  async function enter(mine: number, outcome: LoginOutcome): Promise<LoginOutcome> {
    if (outcome.kind !== 'signed-in') return mine === attempt ? outcome : CANCELLED;
    const { login } = outcome;
    const drop = (result: LoginOutcome): LoginOutcome => (void closeLogin(login), result);
    // 지우기 전에 한 번 — 이미 들어간 사람의 웹 저장소를 늦은 답이 지우지 않게.
    if (mine !== attempt) return drop(CANCELLED);
    const wiped = await wipe('everything');
    // 지우는 사이에도 바뀔 수 있다 — 들어가기 직전에 다시 본다.
    if (mine !== attempt) return drop(CANCELLED);
    // 앞 사람의 쿠키 · 저장소가 남아 있을 수 있으면 들어가지 않는다.
    if (!wiped) return drop({ kind: 'message', message: { key: 'storage' } });
    // 여기부터는 이 시도가 들어간다 — 아직 답을 기다리는 다른 시도는 모두 늦은 것이 된다.
    const committed = (attempt += 1);
    // Google 시도도 여기서 끝난 것이다 — 바로 뒤에 세션이 끝나 로그인 화면이 다시 떠도 단추가 듣는다.
    googleAttempt = null;
    committing = true;
    const saved = await deps.vault.begin(login).finally(() => (committing = false));
    // 저장하는 사이 로그아웃했다 — 지운 로그인으로 화면을 덮지 않는다.
    if (committed !== attempt) return drop(CANCELLED);
    if (!saved) return drop({ kind: 'message', message: { key: 'storage' } });
    set({
      epoch: state.epoch + 1,
      webStage: 'checking',
      phase: { kind: login.status === 'ready' ? 'loading' : 'onboarding' },
    });
    if (login.status === 'ready') await loadMe(false);
    return outcome;
  }

  async function boot(): Promise<void> {
    show({ kind: 'booting' });
    const opened = await deps.vault.open();
    if (opened.kind === 'error') return show({ kind: 'storage-error' });
    if (opened.kind === 'invalid') return clearDevice(true);
    // 앞서 쓰다 남은 Google 로그인 상태(Android 는 id 토큰을 기기에 둔다)를 지운다. 앱은 그 상태를 쓰지 않는다 —
    // 기다리지 않아 시작은 늦어지지 않고, 이 사이 시작된 Google 로그인은 지우기가 끝난 뒤에 계정 창을 띄운다(core/google).
    void forgetGoogle();
    if (opened.kind === 'none') {
      if (opened.firstRun) await wipe('everything');
      return show({ kind: 'signed-out', ended: false });
    }
    set({ webStage: deps.vault.record()?.web.state === 'entered' ? 'entered' : 'checking', phase: { kind: 'loading' } });
    await loadMe(false);
  }

  return {
    state: () => state,
    boot,

    async signIn(email: string, password: string, captchaToken: string | null): Promise<LoginOutcome> {
      if (committing) return CANCELLED;
      const mine = (attempt += 1);
      // 계정 창을 기다리던 Google 시도는 여기서 무효.
      dropGoogleAttempt();
      await ending;
      if (mine !== attempt) return CANCELLED;
      return enter(
        mine,
        loginOutcome(await deps.api({ method: 'POST', path: 'auth/login', body: { email, password, captchaToken }, anonymous: true })),
      );
    },

    /**
     * Google 로그인(설계 §4-2). 계정 고르기 → id 토큰 + 원본 nonce 를 서버에 → 그 뒤는 비밀번호 로그인과 같은 `enter`.
     * 취소 · 겹친 누름 · 늦은 답은 `cancelled` — 화면은 아무 안내도 하지 않는다. 토큰 · nonce 는 여기서 서버로만 간다.
     *
     * 계정 창을 기다리는 시간은 사람 손에 달려 있다(길면 몇 분) — 그동안 비밀번호 로그인을 막지 않는다. `onSending` 은
     * 토큰을 받아 서버에 보내기 직전에 한 번 불린다: 화면은 거기서부터만 입력을 잠근다(그 요청은 `api` 의 제한 시간 안에 끝난다).
     */
    async signInWithGoogle(onSending?: () => void): Promise<LoginOutcome> {
      const google = deps.google;
      if (!google || committing || googleAttempt !== null) return CANCELLED;
      const mine = (attempt += 1);
      googleAttempt = mine;
      try {
        await ending;
        // 끝내기를 기다리는 사이 비밀번호 로그인이 시작됐다 — 계정 창을 띄우지 않는다.
        if (mine !== attempt) return CANCELLED;
        const asked = await google.ask();
        if (asked.kind !== 'token') return mine === attempt ? asked : CANCELLED;
        // id 토큰을 받았으니 기기의 Google 로그인 상태는 더 필요 없다 — 기다리지 않고 지운다.
        void forgetGoogle();
        // 기다리는 사이 다른 로그인 · 로그아웃이 있었다 — 토큰을 서버에 보내지 않는다.
        if (mine !== attempt) return CANCELLED;
        onSending?.();
        const body: AppGoogleLoginRequest = { idToken: asked.idToken, nonce: asked.nonce };
        const result = await deps.api({ method: 'POST', path: 'auth/google', body, anonymous: true });
        return await enter(mine, googleLoginOutcome(result));
      } finally {
        if (googleAttempt === mine) googleAttempt = null;
      }
    },

    /** `webSignOut` — 열려 있는 웹 화면에서 로그아웃 주소를 부르는 일(셸이 넘긴다). 없거나 실패해도 기기 것은 지운다. */
    logout: (webSignOut?: () => Promise<void>) => end(false, webSignOut),

    async switchOrganization(organizationId: string): Promise<SwitchResult> {
      if (state.switching || ending) return 'failed';
      set({ switching: true });
      unsubscribeRealtime();
      abortAll();
      const epoch = state.epoch;
      const moved = async (): Promise<SwitchResult> => {
        if (!(await leaveOrganization())) return 'failed';
        // 저장소는 이미 비웠다 — `/me` 가 같은 회사를 말하면 다시 비우지 않는다.
        await deps.vault.setOrganization(organizationId);
        await loadMe(false);
        return 'ok';
      };
      try {
        const result = await deps.api({ method: 'POST', path: 'organization', body: { organizationId } });
        if (!alive(epoch)) return 'failed';
        if (result.kind === 'ok') return await moved();
        if (result.kind === 'error') {
          if (result.errorKey === 'unauthorized') {
            await end(true);
            return 'failed';
          }
          if (result.errorKey === 'forbidden' || result.errorKey === 'not_found') return 'unavailable';
        }
        // 응답을 잃었다 — 바뀌었는지 모른다. `/me` 가 말하는 실제 회사로 맞춘다.
        const mark = tabMark;
        const me = await readMe();
        if (!alive(epoch)) return 'failed';
        const actual = meOutcome(me);
        await applyMe(me, false, mark);
        return actual.kind === 'ready' && actual.me.organization.id === organizationId ? 'ok' : 'failed';
      } finally {
        if (state.switching) set({ switching: false });
      }
    },

    /** 하단 탭 저장 — 먼저 화면에 반영하고, 실패하면 되돌린다. `failed` 일 때만 알려 준다. */
    saveBottomTabs,

    async reload(): Promise<void> {
      if (state.phase.kind === 'storage-error') return boot();
      show({ kind: 'loading' });
      await loadMe(false);
    },

    /** 메뉴 · 탭 · 최소 판 · 정지 여부를 다시 읽는다. 연결이 안 되면 지금 화면을 그대로 둔다. */
    refreshQuietly: () => loadMe(true),

    /** 앱으로 돌아왔다. */
    async resumed(): Promise<void> {
      if (state.phase.kind !== 'ready' || state.switching || deps.now() - lastMeAt < ME_REFRESH_GAP_MS) return;
      lastMeAt = deps.now();
      await loadMe(true);
    },

    async prepareHandoff(): Promise<HandoffTicket> {
      const fresh = await deps.ensureWebFresh();
      if (fresh === 'rejected') return { kind: 'rejected' };
      if (fresh === 'network') return { kind: 'unreachable' };
      const web = deps.vault.record()?.web;
      return web?.state === 'pending' ? { kind: 'ok', header: encodeAppWebSessionHeader(web.tokens) } : { kind: 'rejected' };
    },

    webEvent(event: HandoffEvent): void {
      if (ending || !deps.vault.record()) return;
      const before = state.webStage;
      const next = handoffStep(before, event, deps.origin);
      if (next.stage !== before) set({ webStage: next.stage });
      if (next.effect === 'entered') void deps.vault.markEntered();
      else if (next.effect === 'logout') void end(false);
      else if (next.stage === 'rejected' && before !== 'rejected') void end(true);
    },

    retryHandoff(): void {
      set({ webStage: 'checking', handoffAttempt: state.handoffAttempt + 1 });
    },

    /** 끝내는 중이면 끝날 때까지. */
    settled: async () => {
      await ending;
    },
  };
}

export type SessionController = ReturnType<typeof createSessionController>;
