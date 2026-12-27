import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import { parsePageGuardMessage } from '../pageGuard.ts';
import { pagePaintedScript } from '../pagePainted.ts';

/** 문서를 흉내 낸다. `first` = 셸 본문 칸의 첫 자식 클래스(undefined 면 칸이 없음, null 이면 칸은 있는데 비었음). `loader` = 문서(칸 안 포함)에 로더가 있음. */
function page(top = true) {
  const state = { first: undefined as string | null | undefined, loader: false, readyState: 'loading' };
  const posted: string[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const on: Record<string, () => void> = {};
  let mutated = () => undefined as void;
  const document = {
    get readyState() {
      return state.readyState;
    },
    querySelector: (selector: string) => {
      if (selector === '.fldr') return state.loader ? {} : null;
      if (state.first === undefined) return null;
      return {
        querySelector: () => (state.loader || state.first === 'fldr' ? {} : null),
        firstElementChild: state.first === null ? null : { classList: { contains: (name: string) => name === state.first } },
      };
    },
    addEventListener: (name: string, fn: () => void) => (on[name] = fn),
  };
  class MutationObserver {
    constructor(fn: () => void) {
      mutated = fn;
    }
    observe() {}
    disconnect() {
      mutated = () => undefined;
    }
  }
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
    document,
    MutationObserver,
    requestAnimationFrame: (fn: () => void) => fn(),
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    addEventListener: (name: string, fn: () => void) => (on[name] = fn),
  };
  window.window = window;
  window.top = top ? window : {};
  const run = () => vm.runInNewContext(pagePaintedScript(), window);
  run();
  return { state, posted, timers, on, run, mutate: () => mutated() };
}

test('로딩 자리(로더)에서는 알리지 않고, 본문이 들어오면 한 번 알린다', () => {
  const p = page();
  p.state.first = null;
  p.mutate();
  p.state.first = 'fldr';
  p.mutate();
  assert.deepEqual(p.posted, []);
  p.state.first = 'home';
  p.mutate();
  assert.deepEqual(p.posted.map(parsePageGuardMessage), ['painted']);
  p.timers.forEach(({ fn }) => fn());
  p.run();
  assert.equal(p.posted.length, 1);
});

test('홈처럼 첫 자식 안에 로더가 있으면 기다렸다가, 로더가 본문으로 바뀌면 알린다', () => {
  const p = page();
  p.state.first = 'hm';
  p.state.loader = true;
  p.mutate();
  assert.deepEqual(p.posted, []);
  p.state.loader = false;
  p.mutate();
  assert.equal(p.posted.length, 1);
});

test('본문은 왔는데 안쪽 일부만 늦으면 문서가 끝나지 않아도 1.5초까지만 가린다', () => {
  const p = page();
  p.state.first = 'fldr';
  p.mutate();
  assert.equal(p.timers.length, 0);
  p.state.first = 'hm';
  p.state.loader = true;
  p.mutate();
  p.mutate();
  assert.deepEqual(p.timers.map(({ ms }) => ms), [1500]);
  p.timers[0].fn();
  assert.equal(p.posted.length, 1);
});

test('셸이 없는 화면은 문서를 다 읽었을 때', () => {
  const p = page();
  p.mutate();
  assert.deepEqual(p.posted, []);
  p.state.readyState = 'interactive';
  p.on.DOMContentLoaded();
  assert.equal(p.posted.length, 1);
});

test('로더가 끝나지 않아도 다 열린 뒤 1.5초면 걷는다', () => {
  const p = page();
  p.state.first = 'fldr';
  p.state.readyState = 'complete';
  p.on.load();
  assert.deepEqual(p.posted, []);
  p.timers.find(({ ms }) => ms === 1500)?.fn();
  assert.equal(p.posted.length, 1);
});

test('안쪽 틀(2분할 오른쪽 칸)은 알리지 않는다', () => {
  const p = page(false);
  p.state.first = 'home';
  p.mutate();
  assert.deepEqual(p.posted, []);
});
