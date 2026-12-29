// 동반 웹 화면의 규칙 — 언제 앞으로 나오고, 죽거나 끊기면 언제 다시 띄우는가. 순수 로직.
// 네이티브 홈 앞에 투명하게 놓여 배지 · 이름/카드 안내 · 직원 통화 · 웹 로그인 끝맺음을 맡는다(그림은 shell/Companion.tsx).
import { STAFF_APP_COMPANION_PATH } from './contract';
import type { HandoffStage } from './handoff';

// ── 앞으로 나오기 ────────────────────────────────────────────────────────────────────────────────

/** 깨어난 뒤 이만큼은 쉬는 동안 열린 시트를 앞에 내지 않는다 — 그사이 웹 탭에서 닫은 안내면 웹이 스스로 내린다. */
export const SHEET_SETTLE_MS = 300;

/**
 * `awake` = 네이티브 화면을 보는 중. 웹 탭을 보는 동안은 그 탭의 레이아웃이 같은 안내 · 통화를 맡으므로 쉰다(둘 중 하나만 깨어 있다).
 * `open` = 웹이 알린 시트 · 통화. `settled` = 지금 `open` 을 믿고 앞에 내도 된다.
 */
export type CompanionSheet = { awake: boolean; open: boolean; settled: boolean };
export const NO_COMPANION_SHEET: CompanionSheet = { awake: false, open: false, settled: false };

export function sheetAwake(sheet: CompanionSheet, awake: boolean): CompanionSheet {
  return sheet.awake === awake ? sheet : { awake, open: sheet.open, settled: awake && !sheet.open };
}

export function sheetModal(sheet: CompanionSheet, open: boolean): CompanionSheet {
  return sheet.open === open ? sheet : { ...sheet, open, settled: sheet.awake };
}

export function sheetSettled(sheet: CompanionSheet): CompanionSheet {
  return sheet.awake && !sheet.settled ? { ...sheet, settled: true } : sheet;
}

export const isRaised = (sheet: CompanionSheet) => sheet.awake && sheet.open && sheet.settled;

// ── 다시 띄우기 ──────────────────────────────────────────────────────────────────────────────────

/** 잇달아 실패할 때 기다리는 시간. 다 쓰면 마지막 간격으로 이어 가고, 앱이나 네이티브 화면으로 돌아오면 처음부터 다시 센다. */
export const COMPANION_RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;
/** 이만큼 살아 있었으면 다음 실패는 처음 실패로 센다. 열리자마자 죽는 화면은 이 전에 죽으므로 끝없이 되풀이하지 않는다. */
export const COMPANION_STABLE_MS = 60_000;

/** 홈 읽기가 됐을 때(연결이 돌아왔다) 남은 기다림을 줄이되, 실패한 지 적어도 이만큼은 띄운다. */
export const COMPANION_NUDGE_GAP_MS = 5_000;

/** `offline` 연결 · 서버 때문 — 홈 읽기가 되면 바로 다시 해 볼 만하다. `crash` 화면 스스로 죽음 — 표대로 기다린다. */
export type LossCause = 'offline' | 'crash';

export type CompanionRun = {
  /** 오르면 웹 화면을 새로 만든다. */
  key: number;
  state: 'on' | 'waiting';
  fails: number;
  upAt: number | null;
  failedAt: number;
  cause: LossCause;
};
export const COMPANION_START: CompanionRun = { key: 0, state: 'on', fails: 0, upAt: null, failedAt: 0, cause: 'crash' };

/** `fails` 번 잇달아 실패한 뒤 기다릴 시간. */
export function retryDelay(fails: number): number {
  return COMPANION_RETRY_MS[Math.min(fails, COMPANION_RETRY_MS.length) - 1];
}

export function runUp(run: CompanionRun, now: number): CompanionRun {
  return run.state === 'on' && run.upAt === null ? { ...run, upAt: now } : run;
}

/** 프로세스가 죽었다 · 불러오지 못했다. 한 번의 실패에 신호가 여러 번 와도 한 번만 센다. */
export function runFailed(run: CompanionRun, now: number, cause: LossCause): CompanionRun {
  if (run.state !== 'on') return run;
  const fails = run.upAt !== null && now - run.upAt >= COMPANION_STABLE_MS ? 1 : run.fails + 1;
  return { ...run, fails, upAt: null, state: 'waiting', failedAt: now, cause };
}

export function runRetry(run: CompanionRun): CompanionRun {
  return run.state === 'waiting' ? { ...run, key: run.key + 1, state: 'on' } : run;
}

/** 앱으로 · 네이티브 화면으로 돌아왔다 — 쉬고 있으면 바로 다시 띄운다. 표를 다 쓴 것만 처음부터 센다. */
export function runWake(run: CompanionRun): CompanionRun {
  if (run.state === 'on') return run;
  return { ...run, key: run.key + 1, state: 'on', fails: run.fails > COMPANION_RETRY_MS.length ? 0 : run.fails, upAt: null };
}

/** 같은 규칙을 타이머 · 웹 로그인 단계와 잇는다. 웹 로그인이 안 된 것(`unreachable`)도 화면이 죽은 것과 같은 표로 다시 한다. */
export function createCompanionKeeper(deps: {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** 앱이 앞에 있다 — 아니면 다시 띄우지 않고 `wake` 를 기다린다. */
  mayRetry: () => boolean;
  /** 웹 로그인 넘기기를 처음부터. */
  retryHandoff: () => void;
}) {
  let run = COMPANION_START;
  let stage: HandoffStage = 'checking';
  let timer: unknown = null;
  let dueAt = 0;
  let held = false;
  const mayRetry = () => !held && deps.mayRetry();
  const listeners = new Set<() => void>();

  function set(next: CompanionRun) {
    if (next === run) return;
    run = next;
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    if (run.state === 'waiting') wait(retryDelay(run.fails));
    for (const listener of [...listeners]) listener();
  }
  function wait(ms: number) {
    if (timer !== null) deps.clearTimer(timer);
    dueAt = deps.now() + ms;
    timer = deps.setTimer(() => {
      timer = null;
      if (mayRetry()) restart(runRetry(run));
    }, ms);
  }
  function restart(next: CompanionRun) {
    if (next === run) return;
    const handoff = stage === 'unreachable';
    set(next);
    if (handoff) deps.retryHandoff();
  }

  return {
    getState: () => run,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** 웹 로그인 단계가 바뀌었다. 사람이 「다시 시도」를 눌러 처음부터 하는 것도 여기로 온다. */
    stage(next: HandoffStage) {
      if (next === stage) return;
      stage = next;
      if (next === 'unreachable') set(runFailed(run, deps.now(), 'offline'));
      else if (next === 'checking') set(runWake(run));
    },
    up: () => set(runUp(run, deps.now())),
    failed: (cause: LossCause = 'crash') => set(runFailed(run, deps.now(), cause)),
    wake() {
      if (mayRetry()) restart(runWake(run));
    },
    /** 홈 읽기가 됐다 — 연결 때문에 쉬던 것이면 남은 기다림을 줄인다. */
    online() {
      if (run.state !== 'waiting' || run.cause !== 'offline' || timer === null) return;
      const left = Math.max(0, run.failedAt + COMPANION_NUDGE_GAP_MS - deps.now());
      if (deps.now() + left >= dueAt) return;
      if (left > 0) wait(left);
      else if (mayRetry()) restart(runRetry(run));
    },
    /** 로그아웃 · 회사 바꾸는 중 — 그동안은 다시 띄우지 않고, 풀리면(그 일이 실패해 세션이 남았다) 바로 이어 한다. */
    hold(on: boolean) {
      if (held === on) return;
      held = on;
      if (!on && mayRetry()) restart(runWake(run));
    },
    stop() {
      if (timer !== null) deps.clearTimer(timer);
      timer = null;
    },
  };
}

/**
 * 동반 화면을 띄울 때 — 홈이 그려진 뒤(첫 그림을 늦추지 않게). 웹 로그인이 이미 끝났고 홈이 열려 있지도 않으면(쓰는 중에 스위치가 켜짐)
 * 그려지기를 기다릴 홈이 없으므로 바로 띄운다. `up` = 이번 로그인 · 회사(epoch)에서 이미 떴다 — 그 뒤 홈을 처음 열어도 떼지 않는다.
 */
export function companionMounts(at: { nativeHome: boolean; homeOpen: boolean; homeDrawn: boolean; webStage: HandoffStage; up: boolean }): boolean {
  return at.nativeHome && (at.up || at.homeDrawn || (at.webStage === 'entered' && !at.homeOpen));
}

// ── 주소 ─────────────────────────────────────────────────────────────────────────────────────────

/** `opening` 여는 중 · `home` 제자리 · `returning` 제자리로 되돌리는 중. */
export type CompanionPlace = 'opening' | 'home' | 'returning';

/**
 * 동반 화면이 다른 주소로 갔다. `leave` = 사람이 누른 링크(안내 시트의 단추 등) — 앱의 길로 열고 제자리로 되돌린다.
 * `astray` = 서버가 이 사람을 다른 곳으로 보냈다(가입 · 회사 없음) — 앱이 `/me` 를 다시 읽을 일이다.
 */
export function companionStep(path: string, place: CompanionPlace): 'home' | 'leave' | 'astray' | 'ignore' {
  if (path === STAFF_APP_COMPANION_PATH) return 'home';
  if (path === '/onboarding' || path.startsWith('/onboarding/') || path === '/mobile/unavailable') return 'astray';
  return place === 'home' ? 'leave' : place === 'opening' ? 'astray' : 'ignore';
}
