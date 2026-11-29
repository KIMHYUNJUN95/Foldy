import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { minuteClockForTest } from "@/components/shared/use-minute-now";

/** 분 시계 — 분 경계 바로 뒤에 한 번 깨고, 구독이 0명이면 타이머를 푼다. 계약: `src/components/shared/use-minute-now.ts`. */

const doc = { visibilityState: "visible", addEventListener: vi.fn(), removeEventListener: vi.fn() };
// 시계는 모듈 상태라 테스트끼리 섞이지 않게 구독을 모아 두고 매번 푼다(앞 테스트가 실패해도).
let offs: Array<() => void> = [];

function subscribe(listener: () => void = vi.fn()): () => void {
  const off = minuteClockForTest.subscribe(listener);
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    off();
  };
  offs.push(once);
  return once;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", doc);
  doc.visibilityState = "visible";
  doc.addEventListener.mockClear();
  doc.removeEventListener.mockClear();
});

afterEach(() => {
  for (const off of offs) off();
  offs = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useMinuteNow 시계", () => {
  it("59.9초에 구독하면 60.03초에 새 분으로 알린다", () => {
    vi.setSystemTime(new Date("2026-11-29T14:01:59.900Z"));
    const listener = vi.fn();
    subscribe(listener);
    const start = minuteClockForTest.currentMinute();

    vi.advanceTimersByTime(129);
    expect(listener).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(minuteClockForTest.currentMinute()).toBe(start + 1);

    // 그 뒤로는 1분마다 한 번.
    vi.advanceTimersByTime(60_000);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("구독이 여럿이어도 타이머는 하나, 0명이 되면 타이머 · 보임 감시를 푼다", () => {
    vi.setSystemTime(new Date("2026-11-29T14:01:10.000Z"));
    const offA = subscribe();
    const offB = subscribe();
    expect(vi.getTimerCount()).toBe(1);
    expect(doc.addEventListener).toHaveBeenCalledTimes(1);

    offA();
    expect(vi.getTimerCount()).toBe(1);
    offB();
    expect(vi.getTimerCount()).toBe(0);
    expect(doc.removeEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });

  it("탭이 다시 보이면 타이머를 기다리지 않고 바로 알린다", () => {
    vi.setSystemTime(new Date("2026-11-29T14:01:10.000Z"));
    const listener = vi.fn();
    subscribe(listener);
    const onVisible = doc.addEventListener.mock.calls.find(([type]) => type === "visibilitychange")?.[1] as () => void;
    expect(onVisible).toBeTypeOf("function");

    // 숨은 탭은 타이머가 늦는다 — 시계만 5분 흐르고 타이머는 아직 안 돈 상태.
    const start = minuteClockForTest.currentMinute();
    vi.setSystemTime(new Date("2026-11-29T14:06:20.000Z"));
    doc.visibilityState = "hidden";
    onVisible();
    expect(listener).not.toHaveBeenCalled();

    doc.visibilityState = "visible";
    onVisible();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(minuteClockForTest.currentMinute()).toBe(start + 5);
    expect(vi.getTimerCount()).toBe(1);
  });
});
