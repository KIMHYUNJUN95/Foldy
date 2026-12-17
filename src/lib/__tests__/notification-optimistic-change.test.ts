// 알림함 지우기 · 모두 읽음 — 접힘(280ms)보다 서버 실패가 먼저 와도 줄이 되돌아온다(2026-12-17).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createReadAllRuns, runOptimisticChange } from "@/lib/notifications/optimistic-change";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(serverMs: number, ok: boolean, delayMs = 280) {
  const removed = new Set<string>();
  const ended: string[] = [];
  const done = runOptimisticChange({
    delayMs,
    settle: () => void removed.add("a"),
    commit: () => new Promise((resolve) => setTimeout(() => resolve({ ok }), serverMs)),
    rollback: () => {
      removed.delete("a");
      ended.push("rollback");
    },
    done: () => ended.push("done"),
  });
  return { removed, ended, done };
}

describe("runOptimisticChange", () => {
  it.each([
    ["접히기 전", 100, 280],
    ["접힌 뒤", 500, 280],
    ["움직임 줄이기(0ms)", 100, 0],
  ])("실패가 %s에 와도 줄이 남는다", async (_name, serverMs, delayMs) => {
    const { removed, ended, done } = setup(serverMs, false, delayMs);
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect([...removed]).toEqual([]);
    expect(ended).toEqual(["rollback"]);
  });

  it.each([100, 500])("성공하면 접힌 뒤 빠진다(서버 %dms)", async (serverMs) => {
    const { removed, ended, done } = setup(serverMs, true);
    await vi.advanceTimersByTimeAsync(279);
    expect(removed.size).toBe(0);
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect([...removed]).toEqual(["a"]);
    expect(ended).toEqual(["done"]);
  });
});

describe("createReadAllRuns — 「더 보기」를 기다리는 동안 누른 「모두 읽음」", () => {
  it("성공하면 늦게 온 줄도 읽음(답의 순서와 상관없이)", () => {
    const a = createReadAllRuns();
    const arrivedA = a.watch();
    a.begin().done();
    expect(arrivedA(["x"])).toEqual(["x"]);

    const b = createReadAllRuns();
    const arrivedB = b.watch();
    const run = b.begin();
    expect(arrivedB(["x"])).toEqual(["x"]);
    run.done();
  });

  it("먼저 실패했으면 늦게 온 줄은 서버 값 그대로", () => {
    const runs = createReadAllRuns();
    const arrived = runs.watch();
    expect(runs.begin().fail()).toEqual([]);
    expect(arrived(["x"])).toEqual([]);
  });

  it("줄이 먼저 온 뒤 실패하면 그 줄도 되돌릴 목록에 있다", () => {
    const runs = createReadAllRuns();
    const arrived = runs.watch();
    const run = runs.begin();
    expect(arrived(["x", "y"])).toEqual(["x", "y"]);
    expect(run.fail()).toEqual(["x", "y"]);
  });

  it("「모두 읽음」이 끝나기 전에 「더 보기」를 눌러도 같다", () => {
    const runs = createReadAllRuns();
    const run = runs.begin();
    const arrived = runs.watch();
    expect(arrived(["x"])).toEqual(["x"]);
    expect(run.fail()).toEqual(["x"]);
  });

  it("이미 끝난 「모두 읽음」 뒤에 읽어 온 줄은 건드리지 않고, 한 번 성공했으면 다음 실패가 되돌리지 않는다", () => {
    const runs = createReadAllRuns();
    runs.begin().done();
    expect(runs.watch()(["x"])).toEqual([]);

    const arrived = runs.watch();
    runs.begin().done();
    const second = runs.begin();
    expect(arrived(["y"])).toEqual(["y"]);
    expect(second.fail()).toEqual([]);
  });
});
