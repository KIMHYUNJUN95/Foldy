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
