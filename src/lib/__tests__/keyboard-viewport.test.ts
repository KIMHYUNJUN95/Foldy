import { expect, it, vi } from "vitest";
import { keyboardViewport, observeIOSKeyboard } from "@/lib/keyboard-viewport";

it("웹 높이가 그대로인 iOS에서 키보드 높이를 한 번만 뺀다", () => {
  for (const height of [932, 780, 612]) {
    expect(keyboardViewport(932, { height, scale: 1, offsetTop: 0 }, 320)).toEqual({ top: 0, bottom: 612 });
  }
});

it("확대와 화면 밀림을 구분하고 키보드를 내리면 복원한다", () => {
  expect(keyboardViewport(800, { height: 400, scale: 2, offsetTop: 50 }, 0)).toEqual({ top: 0, bottom: 800 });
  expect(keyboardViewport(800, { height: 500, scale: 1, offsetTop: 90 }, 300)).toEqual({ top: 90, bottom: 590 });
});

it("분할 화면은 부모와 겹치는 부분만 쓴다", () => {
  expect(keyboardViewport(800, { height: 800, scale: 1, offsetTop: 0 }, 300, 100, 620)).toEqual({ top: 0, bottom: 400 });
});

it("Capacitor가 보내는 표시·높이 변경·닫기와 구독 해제를 처리한다", () => {
  const host = new EventTarget();
  const heights: number[] = [];
  const stop = observeIOSKeyboard(host, value => heights.push(value));
  const send = (type: string, keyboardHeight?: number) => host.dispatchEvent(Object.assign(new Event(type), { keyboardHeight }));
  send("keyboardWillShow", 310);
  send("keyboardDidShow", 310);
  send("keyboardDidShow", 345);
  send("keyboardWillShow", Number.NaN);
  send("keyboardWillHide");
  send("keyboardDidHide");
  send("keyboardDidShow", 345);
  send("keyboardDidHide");
  stop();
  send("keyboardWillShow", 333);
  expect(heights).toEqual([310, 345, 0, 345, 0]);
});

it("키보드 방향 전환 때 늦은 완료를 무시하고, 전환 종료·해제 때 고주사율과 프레임을 정리한다", () => {
  const frames = new Map<number, FrameRequestCallback>();
  const rates: string[] = [];
  let time = 0;
  let id = 0;
  const host = Object.assign(new EventTarget(), {
    document: new EventTarget(),
    performance: { now: () => time },
    requestAnimationFrame: (cb: FrameRequestCallback) => { frames.set(++id, cb); return id; },
    cancelAnimationFrame: (key: number) => frames.delete(key),
    webkit: { messageHandlers: { foldySwipeRate: { postMessage: (state: string) => rates.push(state) } } },
  });
  const tick = (ms: number) => {
    time += ms;
    for (const [key, cb] of [...frames]) {
      frames.delete(key);
      cb(time);
    }
  };
  const fire = (type: string) => host.dispatchEvent(Object.assign(new Event(type), { keyboardHeight: 320 }));
  vi.stubGlobal("window", host);
  const events: [number, boolean][] = [];
  const stop = observeIOSKeyboard(host, (height, moving) => events.push([height, moving]));
  try {
    fire("keyboardWillShow");
    fire("keyboardWillHide");
    fire("keyboardDidShow");
    expect(frames.size).toBe(0);
    expect(events.at(-1)).toEqual([0, false]);
    fire("keyboardWillShow");
    tick(125);
    expect(events.at(-1)).toEqual([160, true]);
    fire("keyboardWillHide");
    fire("keyboardDidShow");
    tick(80);
    expect(events.at(-1)?.[0]).toBeLessThan(160);
    expect(events.at(-1)?.[0]).toBeGreaterThan(0);
    tick(300);
    fire("keyboardDidShow");
    expect(events.at(-1)).toEqual([0, false]);
    fire("keyboardWillShow");
    tick(80);
    fire("keyboardDidShow");
    expect(events.at(-1)).toEqual([320, false]);
    expect(frames.size).toBe(0);
    fire("keyboardWillHide");
    stop();
    expect(frames.size).toBe(0);
    expect(rates).toEqual(Array(5).fill(["start", "stop"]).flat());
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});

it("첫 프레임 전 닫거나 복귀를 마친 뒤에 도착한 이전 표시 완료는 입력창을 띄우지 않는다", () => {
  const host = new EventTarget();
  const events: number[] = [];
  const stop = observeIOSKeyboard(host, height => events.push(height));
  const fire = (type: string) => host.dispatchEvent(Object.assign(new Event(type), { keyboardHeight: 320 }));
  for (const didHide of [false, true]) {
    fire("keyboardWillShow");
    fire("keyboardWillHide");
    if (didHide) fire("keyboardDidHide");
    fire("keyboardDidShow");
    expect(events.at(-1)).toBe(0);
  }
  fire("keyboardWillShow");
  fire("keyboardDidShow");
  expect(events.at(-1)).toBe(320);
  stop();
});

it("네이티브 위치가 들어오면 Capacitor의 목표 높이가 현재 위치를 덮지 않는다", () => {
  const postMessage = vi.fn();
  const host = Object.assign(new EventTarget(), {
    webkit: { messageHandlers: { foldyKeyboard: { postMessage } } },
    innerHeight: 844,
  });
  const events: [number, boolean][] = [];
  const frame = (height: number, moving: boolean) =>
    host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", { detail: { height, moving } }));
  const stop = observeIOSKeyboard(host, (h, moving) => events.push([h, moving]));
  try {
    expect(postMessage).toHaveBeenCalledWith("sync");
    frame(0, false);
    host.dispatchEvent(Object.assign(new Event("keyboardWillShow"), { keyboardHeight: 320 }));
    frame(100, true);
    frame(100, true);
    frame(Number.NaN, true);
    frame(900, true);
    frame(205, true);
    host.dispatchEvent(new Event("keyboardWillHide"));
    host.dispatchEvent(Object.assign(new Event("keyboardDidShow"), { keyboardHeight: 320 }));
    frame(75, true);
    frame(0, false);
    expect(events).toEqual([[100, true], [205, true], [75, true], [0, false]]);
  } finally {
    stop();
  }
  frame(222, false);
  expect(events.at(-1)).toEqual([0, false]);
});

it("브리지 등록이 늦거나 실패한 경우도 높이를 반영하고 연결을 복원한다", () => {
  const host = Object.assign(new EventTarget(), { innerHeight: 800, webkit: { messageHandlers: {
    foldyKeyboard: { postMessage: vi.fn().mockImplementationOnce(() => { throw Error("unavailable"); }) },
  } } });
  const heights: number[] = [];
  const stop = observeIOSKeyboard(host, height => heights.push(height));
  host.dispatchEvent(Object.assign(new Event("keyboardDidShow"), { keyboardHeight: 310 }));
  host.dispatchEvent(new Event("foldy:keyboard-ready"));
  host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", { detail: { height: 200, moving: false } }));
  host.dispatchEvent(new Event("keyboardDidHide"));
  stop();
  expect(heights).toEqual([310, 200]);
  expect(host.webkit.messageHandlers.foldyKeyboard.postMessage).toHaveBeenCalledTimes(2);
});

it("전송이 끊기면 한 번 재요청하고 마지막 키보드 알림으로 복원한다", () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const host = Object.assign(new EventTarget(), {
    innerHeight: 800, webkit: { messageHandlers: { foldyKeyboard: { postMessage } } },
  });
  const heights: number[] = [];
  const stop = observeIOSKeyboard(host, h => heights.push(h));
  try {
    const frame = (height: number) => host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", {
      detail: { height, moving: true },
    }));
    frame(120);
    host.dispatchEvent(Object.assign(new Event("keyboardWillShow"), { keyboardHeight: 320 }));
    vi.advanceTimersByTime(100);
    frame(220);
    vi.advanceTimersByTime(260);
    expect(heights).toEqual([120, 220, 320]);
    expect(postMessage).toHaveBeenCalledTimes(2);
    host.dispatchEvent(new Event("keyboardDidHide"));
    expect(heights.at(-1)).toBe(0);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it("복구에 쓴 높이는 다음 키보드 동작까지 남기지 않는다", () => {
  vi.useFakeTimers();
  const host = Object.assign(new EventTarget(), {
    innerHeight: 800, webkit: { messageHandlers: { foldyKeyboard: { postMessage: vi.fn() } } },
  });
  const heights: number[] = [];
  const stop = observeIOSKeyboard(host, h => heights.push(h));
  const frame = (height: number) => host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", {
    detail: { height, moving: true },
  }));
  try {
    frame(120);
    host.dispatchEvent(Object.assign(new Event("keyboardWillShow"), { keyboardHeight: 320 }));
    vi.advanceTimersByTime(260);
    host.dispatchEvent(new Event("keyboardDidHide"));
    frame(80);
    vi.advanceTimersByTime(260);
    expect(heights).toEqual([120, 320, 0, 80, 80]);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it.each(["keyboardWillHide", "keyboardDidHide"])("위치 재요청 실패 뒤 %s 알림을 이전 타이머가 덮지 않는다", event => {
  vi.useFakeTimers();
  const postMessage = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw Error(); });
  const host = Object.assign(new EventTarget(), {
    innerHeight: 800, webkit: { messageHandlers: { foldyKeyboard: { postMessage } } },
  });
  const heights: number[] = [];
  const stop = observeIOSKeyboard(host, h => heights.push(h));
  try {
    host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", { detail: { height: 120, moving: true } }));
    host.dispatchEvent(Object.assign(new Event("keyboardWillShow"), { keyboardHeight: 320 }));
    vi.advanceTimersByTime(160);
    host.dispatchEvent(new Event(event));
    vi.advanceTimersByTime(160);
    expect(heights).toEqual([120, 0]);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it("재요청 실패 뒤 같은 높이의 닫기 시작만 와도 이동 상태를 끝낸다", () => {
  vi.useFakeTimers();
  const postMessage = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw Error(); });
  const host = Object.assign(new EventTarget(), {
    innerHeight: 800, webkit: { messageHandlers: { foldyKeyboard: { postMessage } } },
  });
  const change = vi.fn();
  const stop = observeIOSKeyboard(host, change);
  try {
    host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", { detail: { height: 0, moving: true } }));
    vi.advanceTimersByTime(160);
    host.dispatchEvent(new Event("keyboardWillHide"));
    vi.advanceTimersByTime(160);
    expect(change).toHaveBeenLastCalledWith(0, false);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it("이미 닫힌 뒤 온 완료 알림을 다음 동작의 복구 높이로 쓰지 않는다", () => {
  vi.useFakeTimers();
  const host = Object.assign(new EventTarget(), {
    innerHeight: 800, webkit: { messageHandlers: { foldyKeyboard: { postMessage: vi.fn() } } },
  });
  const change = vi.fn();
  const stop = observeIOSKeyboard(host, change);
  try {
    host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", { detail: { height: 0, moving: false } }));
    host.dispatchEvent(new Event("keyboardDidHide"));
    host.dispatchEvent(new CustomEvent("foldy:keyboard-frame", { detail: { height: 80, moving: true } }));
    vi.advanceTimersByTime(260);
    expect(change).toHaveBeenLastCalledWith(80, false);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
