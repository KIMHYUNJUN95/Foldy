import { expect, it, vi } from "vitest";
import { requestSwipeRate } from "@/lib/swipe-back/refresh-rate";

function host(postMessage: (message: string) => void) {
  return { webkit: { messageHandlers: { foldySwipeRate: { postMessage } } } } as unknown as Window;
}

it("requests high refresh only for the gesture lifetime", () => {
  const post = vi.fn();
  const stop = requestSwipeRate(host(post));
  expect(post.mock.calls).toEqual([["start"]]);
  stop();
  expect(post.mock.calls).toEqual([["start"], ["stop"]]);
});

it("keeps navigation available on the web and on a disconnected bridge", () => {
  expect(() => requestSwipeRate({} as Window)()).not.toThrow();
  const fail = () => { throw new Error("unavailable"); };
  expect(() => requestSwipeRate(host(fail))()).not.toThrow();
  expect(() => requestSwipeRate(host(vi.fn().mockImplementationOnce(() => {}).mockImplementation(fail)))()).not.toThrow();
});

it("keeps one request across overlapping gestures, even on repeated cancellation", () => {
  const post = vi.fn();
  const window = host(post);
  const stopPull = requestSwipeRate(window);
  const stopSheet = requestSwipeRate(window);
  stopPull();
  stopPull();
  expect(post.mock.calls).toEqual([["start"]]);
  stopSheet();
  requestSwipeRate(window)();
  expect(post.mock.calls).toEqual([["start"], ["stop"], ["start"], ["stop"]]);
});

it("renews after the iOS deadline without stale cleanup cancelling the new motion", () => {
  vi.useFakeTimers();
  try {
    const post = vi.fn();
    const window = host(post);
    const old = requestSwipeRate(window);
    vi.advanceTimersByTime(6100);
    const current = requestSwipeRate(window);
    old();
    expect(post.mock.calls).toEqual([["start"], ["start"]]);
    current();
    expect(post.mock.calls.at(-1)).toEqual(["stop"]);
  } finally {
    vi.useRealTimers();
  }
});
