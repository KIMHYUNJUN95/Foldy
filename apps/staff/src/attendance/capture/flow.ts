// 촬영 화면의 흐름 — 카메라 권한 → 위치 → 첫 QR 하나 → 보내기 → 결과. 순수 로직(카메라 · 위치 · 보내기 · 진동은 밖에서 넣는다).
//
//  - **첫 값만**: QR 하나를 받으면 잠근다. 다시 찍기를 눌러야 풀린다.
//  - **시도 번호**: 다시 찍거나 화면을 떠나면 앞 시도의 위치 · 답은 버린다. 늦게 온 위치가 다음 시도에 섞이지 않는다.
//  - **카메라는 찍을 때만**: `cameraOn` 이 거짓이면 화면이 카메라 부품을 떼어 낸다(앱이 뒤로 감 · 보내는 중 · 결과).
//  - 토큰 · 위치는 이 안의 변수에만 있고, `dispose` 에서 지운다.
import type { AppAttendancePunchRequest } from '../../core/contract';

import { gpsFields, type Fix, type GpsState, type Locate, type LocationAttempt } from './gps';
import { tokenToSend } from './qr';
import type { PunchOutcome } from './verdict';

/** `denied` = 거절(다시 물을 수 있음) · `blocked` = 설정에서만 켤 수 있음 · `failed` = 카메라를 열지 못함. */
export type CameraState = 'asking' | 'on' | 'denied' | 'blocked' | 'failed';
export type ShownOutcome = Exclude<PunchOutcome, { kind: 'dropped' }>;

export type CaptureState = {
  camera: CameraState;
  gps: GpsState;
  stage: 'scan' | 'sending' | 'result';
  outcome: ShownOutcome | null;
  /** 서버에 보낸 뒤 답을 기다리는 중(위치를 기다리는 동안은 아니다). */
  posting: boolean;
  /** 「다시 확인」을 읽는 중. */
  checking: boolean;
  /** 카메라 부품을 새로 붙이는 번호. */
  run: number;
};

export type CameraPermission = { granted: boolean; canAskAgain: boolean };
export type CaptureDeps = {
  cameraPermission: (ask: boolean) => Promise<CameraPermission>;
  locate: Locate;
  submit: (input: Pick<AppAttendancePunchRequest, 'token' | 'location' | 'gpsError'>) => Promise<PunchOutcome>;
  recheck: () => Promise<PunchOutcome>;
  haptic: (kind: 'light' | 'success' | 'error') => void;
};

export const cameraOn = (state: Pick<CaptureState, 'camera' | 'stage'>, foreground: boolean) => foreground && state.stage === 'scan' && state.camera === 'on';
/** 카메라를 쓸 수 없다 — 틀을 멈추고 안내와 단추를 보인다. */
export const cameraDown = (camera: CameraState) => camera === 'denied' || camera === 'blocked' || camera === 'failed';
/** 앱에서 더 물을 수 없어 기기 설정으로 보내야 하는가. */
export const needsSettings = ({ camera, gps }: Pick<CaptureState, 'camera' | 'gps'>) => camera === 'blocked' || gps === 'blocked' || gps === 'coarse';

/** 보낸 찍기의 답을 기다려 주는 가장 긴 시간. */
export const STEP_ASIDE_MS = 3_000;
/**
 * 손님 통화 · 안내가 앞에 나왔다 — 촬영을 비킨다(다른 시트처럼 부른 쪽을 닫는다). 보낸 것이 있으면 답이 올 때까지, 길어야 3초.
 * 답을 못 보고 닫혀도 근태 홈이 두 번 다시 읽어 결과를 보인다. 돌려준 함수는 기다리기를 거둔다.
 */
export function stepAside(posting: boolean, close: () => void, setTimer: (fn: () => void, ms: number) => unknown, clearTimer: (handle: unknown) => void): () => void {
  if (!posting) {
    close();
    return () => undefined;
  }
  const timer = setTimer(close, STEP_ASIDE_MS);
  return () => clearTimer(timer);
}

export function createCaptureFlow(deps: CaptureDeps) {
  let state: CaptureState = { camera: 'asking', gps: 'pending', stage: 'scan', outcome: null, posting: false, checking: false, run: 0 };
  const listeners = new Set<() => void>();
  let alive = false;
  /** 보내기 · 확인 하나하나의 번호. */
  let turn = 0;
  let asking = false;
  let place: { attempt: LocationAttempt; fix: Fix | null } | null = null;

  function set(patch: Partial<CaptureState>) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  }

  function forgetPlace() {
    place?.attempt.cancel();
    place = null;
  }

  /** 위치는 QR 을 찾는 동안에만 살려 둔다 — 카메라를 못 쓰면 찍을 수 없으니 받은 뒤 멈춘다. */
  function restPlace() {
    if (cameraDown(state.camera) && place?.fix) forgetPlace();
  }

  function findPlace(ask: boolean) {
    forgetPlace();
    set({ gps: 'pending' });
    const mine = (place = { attempt: deps.locate(ask), fix: null as Fix | null });
    void mine.attempt.result.then((fix) => {
      if (place !== mine || !fix) return;
      mine.fix = fix;
      set({ gps: fix.state });
      restPlace();
    });
  }

  /** 카메라 권한을 먼저, 위치는 그다음 — 권한 창 두 개가 겹치지 않게. */
  async function open(ask: boolean) {
    asking = true;
    const { granted, canAskAgain } = await deps.cameraPermission(ask).catch((): CameraPermission => ({ granted: false, canAskAgain: true }));
    asking = false;
    if (!alive) return;
    set({ camera: granted ? 'on' : canAskAgain ? 'denied' : 'blocked', run: state.run + 1 });
    if (state.stage === 'scan' && (!place || (place.fix && place.fix.state !== 'ok'))) findPlace(ask);
  }

  /** 보낼 위치 — 살려 둔 값이 낡았으면 새 값을 기다리고, 못 받은 상태면 한 번 더 받는다. 그 사이 다른 시도로 넘어갔으면 null. */
  async function placeNow(mine: number): Promise<Fix | null> {
    if (!place || place.fix?.state === 'unavailable') findPlace(false);
    const { attempt, fix: known } = place!;
    if (known?.location && !attempt.ready()) set({ gps: 'pending' });
    const fix = await (known?.location ? attempt.take() : attempt.result);
    if (!alive || mine !== turn || !fix) return null;
    set({ gps: fix.state });
    return fix;
  }

  function show(outcome: PunchOutcome, mine: number) {
    if (!alive || mine !== turn || outcome.kind === 'dropped') return;
    forgetPlace();
    set({ stage: 'result', outcome, posting: false, checking: false });
    // 성공 진동은 서버에 남은 것을 확인한 찍기에만. `closed` 는 누가 끝냈는지 몰라 진동 없이 알린다.
    if (outcome.kind === 'done') deps.haptic('success');
    else if (outcome.kind !== 'closed') deps.haptic('error');
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start() {
      alive = true;
      void open(true);
    },
    async scanned(data: string) {
      if (!alive || state.stage !== 'scan') return;
      const mine = (turn += 1);
      set({ stage: 'sending' });
      deps.haptic('light');
      const token = tokenToSend(data);
      const fix = await placeNow(mine);
      if (!fix) return;
      forgetPlace();
      set({ posting: true });
      show(await deps.submit({ token, ...gpsFields(fix) }), mine);
    },
    cameraFailed() {
      if (alive && state.camera === 'on' && state.stage === 'scan') {
        set({ camera: 'failed' });
        restPlace();
      }
    },
    /** 「카메라 다시 시도」 — 권한도 다시 묻는다. */
    retryCamera() {
      if (alive && !asking && state.stage === 'scan') void open(true);
    },
    /** 「다시 찍기」. 결과를 확인하지 못한 찍기는 다시 찍지 않고 확인만 한다. */
    retry() {
      if (!alive || state.stage !== 'result' || state.checking || state.outcome?.kind === 'unsure') return;
      turn += 1;
      set({ stage: 'scan', outcome: null, run: state.run + 1 });
      findPlace(true);
    },
    async recheck() {
      if (!alive || state.checking || state.outcome?.kind !== 'unsure') return;
      const mine = (turn += 1);
      set({ checking: true });
      show(await deps.recheck(), mine);
    },
    /** 앱이 뒤로 갔다 — 위치를 버린다(그 사이 옮겨 갈 수 있다). 아직 보내지 않은 찍기는 거두고, 보낸 것은 답을 기다린다. */
    paused() {
      if (!alive || state.stage === 'result' || state.posting) return;
      if (state.stage === 'sending') turn += 1;
      forgetPlace();
      set({ stage: 'scan', gps: 'pending' });
    },
    /** 앱이 다시 앞으로 왔다 — 설정에서 권한을 바꿨을 수 있다. 창은 띄우지 않는다. */
    resumed() {
      if (!alive || asking || state.stage !== 'scan') return;
      forgetPlace();
      void open(false);
    },
    dispose() {
      alive = false;
      turn += 1;
      forgetPlace();
      listeners.clear();
    },
  };
}
export type CaptureFlow = ReturnType<typeof createCaptureFlow>;
