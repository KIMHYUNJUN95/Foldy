import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  COMPANION_NUDGE_GAP_MS,
  COMPANION_RETRY_MS,
  COMPANION_STABLE_MS,
  NO_COMPANION_SHEET,
  companionMounts,
  companionStep,
  createCompanionKeeper,
  isRaised,
  sheetAwake,
  sheetModal,
  sheetSettled,
} from '../companion.ts';
import { STAFF_APP_COMPANION_PATH } from '../contract.ts';

test('시트 — 네이티브 화면을 보는 동안 열리면 바로 앞으로, 닫히면 바로 뒤로', () => {
  const home = sheetAwake(NO_COMPANION_SHEET, true);
  assert.equal(isRaised(home), false);
  const open = sheetModal(home, true);
  assert.equal(isRaised(open), true);
  assert.equal(sheetModal(open, true), open);
  assert.equal(isRaised(sheetModal(open, false)), false);
});

test('시트 — 웹 탭을 보는 동안 열린 것은 앞에 내지 않고, 돌아와도 잠깐 기다린다(그 탭에서 닫은 안내가 번쩍이지 않게)', () => {
  const away = sheetModal(sheetAwake(sheetAwake(NO_COMPANION_SHEET, true), false), true);
  assert.equal(isRaised(away), false);
  const back = sheetAwake(away, true);
  assert.equal(isRaised(back), false);
  // 웹이 스스로 내렸다 → 그 뒤에 열리는 것은 바로 앞으로.
  assert.equal(isRaised(sheetModal(sheetModal(back, false), true)), true);
  // 아직 열려 있다 → 앞으로.
  assert.equal(isRaised(sheetSettled(back)), true);
  // 기다리는 사이 다시 웹 탭으로 갔으면 아니다.
  assert.equal(isRaised(sheetSettled(sheetAwake(back, false))), false);
});

function setup() {
  let now = 0;
  let active = true;
  let handoffs = 0;
  let timer: { fn: () => void; at: number } | null = null;
  const keeper = createCompanionKeeper({
    now: () => now,
    setTimer: (fn, ms) => (timer = { fn, at: now + ms }),
    clearTimer: (handle) => {
      if (timer === handle) timer = null;
    },
    mayRetry: () => active,
    retryHandoff: () => {
      handoffs += 1;
      keeper.stage('checking');
    },
  });
  return {
    keeper,
    handoffs: () => handoffs,
    active: (on: boolean) => void (active = on),
    waiting: () => (timer ? timer.at - now : null),
    pass(ms: number) {
      now += ms;
      if (timer && timer.at <= now) {
        const { fn } = timer;
        timer = null;
        fn();
      }
    },
  };
}

test('다시 띄우기 — 열리자마자 죽는 화면은 표대로 늦추고, 다 쓰면 멈추지 않고 마지막 간격으로 이어 간다', () => {
  const { keeper, waiting, pass, handoffs } = setup();
  keeper.stage('entered');
  for (const [index, ms] of COMPANION_RETRY_MS.entries()) {
    keeper.up();
    keeper.failed();
    // 한 번의 실패에 신호가 겹쳐도 한 번만 센다.
    keeper.failed();
    assert.equal(waiting(), ms);
    assert.equal(keeper.getState().state, 'waiting');
    pass(ms);
    assert.equal(keeper.getState().state, 'on');
    assert.equal(keeper.getState().key, index + 1);
  }
  for (let more = 0; more < 3; more += 1) {
    keeper.failed();
    assert.equal(waiting(), 60_000);
    pass(60_000);
    assert.equal(keeper.getState().state, 'on');
  }
  // 표를 다 쓴 뒤 돌아오면 처음부터.
  keeper.failed();
  keeper.wake();
  assert.equal(keeper.getState().state, 'on');
  keeper.failed();
  assert.equal(waiting(), COMPANION_RETRY_MS[0]);
  assert.equal(handoffs(), 0);
});

test('다시 띄우기 — 오래 멀쩡하던 화면이 죽으면 처음 실패로 센다', () => {
  const { keeper, waiting, pass } = setup();
  keeper.stage('entered');
  keeper.failed();
  pass(COMPANION_RETRY_MS[0]);
  keeper.up();
  pass(COMPANION_STABLE_MS);
  keeper.failed();
  assert.equal(waiting(), COMPANION_RETRY_MS[0]);
});

test('웹 로그인이 안 되면 뒤에서 넘기기를 다시 한다 — 사람이 먼저 누르면 두 번 하지 않는다', () => {
  const { keeper, waiting, pass, handoffs } = setup();
  keeper.stage('unreachable');
  assert.equal(waiting(), COMPANION_RETRY_MS[0]);
  pass(COMPANION_RETRY_MS[0]);
  assert.equal(handoffs(), 1);
  keeper.stage('unreachable');
  assert.equal(waiting(), COMPANION_RETRY_MS[1]);
  // 웹 탭의 「다시 시도」.
  keeper.stage('checking');
  assert.equal(waiting(), null);
  assert.equal(handoffs(), 1);
  assert.equal(keeper.getState().state, 'on');
});

test('앱이 뒤에 있거나 로그아웃 중이면 다시 띄우지 않고, 풀리면 이어 한다', () => {
  const { keeper, pass, handoffs, active } = setup();
  keeper.stage('unreachable');
  active(false);
  pass(60_000);
  assert.equal(handoffs(), 0);
  active(true);
  keeper.wake();
  assert.equal(handoffs(), 1);
  keeper.stage('unreachable');
  keeper.hold(true);
  pass(60_000);
  keeper.wake();
  assert.equal(handoffs(), 1);
  keeper.hold(false);
  assert.equal(handoffs(), 2);
});

test('주소 — 누른 링크는 앱의 길로, 서버가 보낸 곳이면 다시 확인, 되돌리는 중의 늦은 신호는 버린다', () => {
  assert.equal(companionStep(STAFF_APP_COMPANION_PATH, 'opening'), 'home');
  assert.equal(companionStep('/mobile/account', 'home'), 'leave');
  assert.equal(companionStep('/mobile/account', 'returning'), 'ignore');
  assert.equal(companionStep('/mobile', 'opening'), 'astray');
  for (const path of ['/onboarding', '/onboarding/profile', '/mobile/unavailable']) assert.equal(companionStep(path, 'home'), 'astray', path);
});

test('다시 띄우기 — 앱이 뒤에 있는 동안은 60초마다 깨우지도 않는다', () => {
  const { keeper, waiting, pass, active } = setup();
  keeper.stage('entered');
  for (const ms of COMPANION_RETRY_MS) {
    keeper.failed();
    pass(ms);
  }
  keeper.failed();
  active(false);
  pass(60_000);
  assert.equal(waiting(), null);
  assert.equal(keeper.getState().state, 'waiting');
  active(true);
  keeper.wake();
  assert.equal(keeper.getState().state, 'on');
});

test('홈 읽기가 되면 — 연결 때문에 쉬던 것은 기다리지 않고 다시 한다(적어도 5초는 띄운다)', () => {
  const { keeper, waiting, pass, handoffs } = setup();
  for (const ms of COMPANION_RETRY_MS) {
    keeper.stage('unreachable');
    pass(ms);
  }
  keeper.stage('unreachable');
  const before = handoffs();
  pass(1_000);
  keeper.online();
  assert.equal(waiting(), COMPANION_NUDGE_GAP_MS - 1_000);
  keeper.online();
  assert.equal(waiting(), COMPANION_NUDGE_GAP_MS - 1_000);
  pass(COMPANION_NUDGE_GAP_MS - 1_000);
  assert.equal(handoffs(), before + 1);

  keeper.stage('unreachable');
  pass(20_000);
  keeper.online();
  assert.equal(handoffs(), before + 2);
});

test('홈 읽기가 돼도 — 스스로 죽는 화면은 표대로 기다리고, 짧은 기다림을 늘리지 않는다', () => {
  const crashing = setup();
  crashing.keeper.stage('entered');
  for (const ms of COMPANION_RETRY_MS) {
    crashing.keeper.failed();
    crashing.pass(ms);
  }
  crashing.keeper.failed();
  crashing.pass(20_000);
  crashing.keeper.online();
  assert.equal(crashing.waiting(), 40_000);

  const early = setup();
  early.keeper.stage('entered');
  early.keeper.failed('offline');
  early.keeper.online();
  assert.equal(early.waiting(), COMPANION_RETRY_MS[0]);
});

test('띄우는 때 — 홈이 그려진 뒤. 쓰는 중에 켜져 홈을 연 적이 없으면 기다리지 않는다', () => {
  const at = { nativeHome: true, homeOpen: true, homeDrawn: false, webStage: 'entered', up: false } as const;
  // 켤 때: 웹 로그인이 이미 끝난 사람도 홈을 먼저 그린다.
  assert.equal(companionMounts(at), false);
  assert.equal(companionMounts({ ...at, homeDrawn: true, webStage: 'checking' }), true);
  assert.equal(companionMounts({ ...at, homeOpen: false }), true);
  assert.equal(companionMounts({ ...at, homeOpen: false, webStage: 'moving' }), false);
  assert.equal(companionMounts({ ...at, nativeHome: false, homeDrawn: true, up: true }), false);
  // 바로 띄운 뒤 홈을 처음 열어도 떼었다 다시 만들지 않는다.
  assert.equal(companionMounts({ ...at, up: true }), true);
});
