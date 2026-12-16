import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveRefreshScheduler, createRouterLiveScheduler } from "@/lib/live-refresh-schedule";

/**
 * 실시간 갱신 스케줄 (2026-10-29) — 신호가 몰려도 한 번, 숨은 탭은 미뤘다가, 오래 가려졌거나 다시 붙으면 따라잡기.
 * 화면 쪽은 `src/components/shared/live-refresh.tsx`.
 */
describe("createLiveRefreshScheduler", () => {
  let now = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("61초 뒤 오프라인 복귀는 직접 콜백만 실행하고 연결 뒤 기본 갱신을 한 번 합친다", () => {
    const network = { onLine: false };
    vi.stubGlobal("navigator", network);
    const router = { refresh: vi.fn() };
    const custom = vi.fn();
    const defaults = [createRouterLiveScheduler(router), createRouterLiveScheduler(router)];
    const all = [...defaults, createRouterLiveScheduler(router, () => custom)];
    all.forEach(s => s.onHidden());
    vi.advanceTimersByTime(61_000);
    all.forEach(s => s.onVisible());
    vi.advanceTimersByTime(650);
    expect(custom).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
    network.onLine = true;
    defaults.forEach(s => s.onReconnect());
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    all.forEach(s => s.dispose());
  });

  it.each([300, 610])("%ims 대기 중 숨겨지면 짧은 복귀에도 갱신한다", delay => {
    const router = { refresh: vi.fn() };
    const s = createRouterLiveScheduler(router);
    s.onSignal(true);
    vi.advanceTimersByTime(delay);
    s.onHidden();
    vi.advanceTimersByTime(700);
    expect(router.refresh).not.toHaveBeenCalled();
    s.onVisible();
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    s.dispose();
  });

  it("합치는 도중 연결이 끊기고 숨은 동안 복구되면 표시할 때까지 기다린다", () => {
    const network = { onLine: true };
    vi.stubGlobal("navigator", network);
    const router = { refresh: vi.fn() };
    const s = createRouterLiveScheduler(router);
    s.onSignal(true);
    vi.advanceTimersByTime(610);
    network.onLine = false;
    vi.advanceTimersByTime(20);
    expect(router.refresh).not.toHaveBeenCalled();
    s.onHidden();
    network.onLine = true;
    s.onReconnect();
    vi.advanceTimersByTime(650);
    expect(router.refresh).not.toHaveBeenCalled();
    s.onVisible();
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    s.dispose();
  });

  it("합치는 동안 재연결 신호가 오면 다시 예약하고 해제한 구독은 실행하지 않는다", () => {
    const router = { refresh: vi.fn() };
    const s = createRouterLiveScheduler(router);
    s.onSignal(true);
    vi.advanceTimersByTime(610);
    s.onReconnect();
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    s.onReconnect();
    vi.advanceTimersByTime(610);
    s.onHidden();
    s.dispose();
    s.onVisible();
    s.onReconnect();
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("앱 복귀 때 같은 라우터만 합치고 직접 갱신과 다음 신호는 유지한다", () => {
    const router = { refresh: vi.fn() };
    const other = { refresh: vi.fn() };
    const custom = vi.fn();
    const schedulers = [
      createRouterLiveScheduler(router),
      createRouterLiveScheduler(router),
      createRouterLiveScheduler(other),
      createRouterLiveScheduler(router, () => custom),
    ];
    schedulers.forEach(s => s.onHidden());
    vi.advanceTimersByTime(61_000);
    schedulers.forEach(s => s.onVisible());
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(other.refresh).toHaveBeenCalledTimes(1);
    expect(custom).toHaveBeenCalledTimes(1);
    schedulers[0].onReconnect();
    vi.advanceTimersByTime(650);
    expect(router.refresh).toHaveBeenCalledTimes(2);
    schedulers.forEach(s => s.dispose());
  });

  it("대기 중 구독 해제는 해당 요청만 거둔다", () => {
    const router = { refresh: vi.fn() };
    const first = createRouterLiveScheduler(router);
    const second = createRouterLiveScheduler(router);
    first.onReconnect();
    second.onReconnect();
    vi.advanceTimersByTime(600);
    first.dispose();
    vi.advanceTimersByTime(50);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    second.onReconnect();
    vi.advanceTimersByTime(600);
    second.dispose();
    vi.advanceTimersByTime(50);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  function make() {
    const refresh = vi.fn();
    const s = createLiveRefreshScheduler({ refresh, now: () => now });
    return { refresh, s };
  }

  it("debouncesBurst — 보이는 상태의 신호 5번은 600ms 뒤 한 번", () => {
    const { refresh, s } = make();
    for (let i = 0; i < 5; i += 1) s.onSignal(true);
    vi.advanceTimersByTime(599);
    expect(refresh).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("defersWhileHidden — 숨은 탭은 미뤘다가 보일 때 한 번", () => {
    const { refresh, s } = make();
    s.onHidden();
    s.onSignal(false);
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(0);
    s.onVisible();
    vi.advanceTimersByTime(600);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("catchUpAfterLongHidden — 60초 넘게 가려졌으면 신호 없이도 한 번", () => {
    const { refresh, s } = make();
    s.onHidden();
    now = 61_000;
    s.onVisible();
    vi.advanceTimersByTime(600);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("noCatchUpAfterShortHidden — 잠깐 가려진 탭은 다시 읽지 않는다", () => {
    const { refresh, s } = make();
    s.onHidden();
    now = 10_000;
    s.onVisible();
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(0);
  });

  it("reconnectRefreshes — 다시 붙으면 한 번", () => {
    const { refresh, s } = make();
    s.onReconnect();
    vi.advanceTimersByTime(600);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("dispose 뒤엔 남은 타이머가 돌지 않는다", () => {
    const { refresh, s } = make();
    s.onSignal(true);
    s.dispose();
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(0);
  });
});
