import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPaneMutationBatcher,
  notifyPaneMutated,
  PANE_QUIET_KEY,
  SPLIT_PANE_BOOT_SCRIPT,
  SPLIT_PANE_MESSAGE,
  SPLIT_PANE_NAME,
  withPaneQuiet,
} from "@/lib/split-pane";

const bag = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  delete bag.window;
});

describe("칸 안 읽기는 「바뀜」을 보내지 않는다(태블릿 2분할 한 번만 읽기)", () => {
  it("읽는 동안만 수가 올라가고 끝나면(실패해도) 내려간다", async () => {
    const win: Record<string, number | undefined> = {};
    bag.window = win;
    let during = -1;
    await withPaneQuiet(async () => {
      during = win[PANE_QUIET_KEY] ?? 0;
    });
    expect(during).toBe(1);
    expect(win[PANE_QUIET_KEY]).toBe(0);
    await expect(withPaneQuiet(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(win[PANE_QUIET_KEY]).toBe(0);
  });

  it("부트 스크립트가 그 수를 보고 건너뛴다", () => {
    expect(SPLIT_PANE_BOOT_SCRIPT).toContain(`!(window.${PANE_QUIET_KEY}>0)`);
  });
});

/** 칸(iframe) 창 흉내 — 부모의 postMessage 를 모은다. 부트 스크립트의 자동 신호 판정도 같은 수를 본다. */
function paneWindow(name = SPLIT_PANE_NAME) {
  const posted: unknown[] = [];
  const parent = { postMessage: (data: unknown) => posted.push(data) };
  const win: Record<string, unknown> = { name, parent, location: { origin: "http://localhost" } };
  bag.window = win;
  /** 부트 스크립트의 판정 그대로 — 조용한 읽기 중이면 자동 신호를 건너뛴다. */
  const autoSignal = () => {
    if (!(((win[PANE_QUIET_KEY] as number | undefined) ?? 0) > 0)) {
      parent.postMessage({ type: SPLIT_PANE_MESSAGE, kind: "mutated" });
    }
  };
  return { win, posted, autoSignal };
}

describe("쓰기 경로는 「바뀜」을 직접 보낸다(조용한 읽기와 겹쳐도 빠지지 않게)", () => {
  it("읽기 대기 중에 나간 쓰기 — 자동 신호는 빠져도 직접 신호가 한 번 간다", async () => {
    const { win, posted, autoSignal } = paneWindow();
    let releaseRead: () => void = () => {};
    const read = withPaneQuiet(() => new Promise<void>((resolve) => (releaseRead = resolve)));
    expect(win[PANE_QUIET_KEY]).toBe(1);
    // 쓰기 요청이 읽기 도중에 나감 → 부트 스크립트는 수가 1이라 건너뛴다.
    autoSignal();
    expect(posted).toHaveLength(0);
    // 쓰기 성공 뒤 직접 신호.
    notifyPaneMutated();
    expect(posted).toEqual([{ type: SPLIT_PANE_MESSAGE, kind: "mutated" }]);
    releaseRead();
    await read;
    expect(win[PANE_QUIET_KEY]).toBe(0);
  });

  it("칸 밖(이름이 다르거나 최상위 창)이면 보내지 않는다", () => {
    const other = paneWindow("other");
    notifyPaneMutated();
    expect(other.posted).toHaveLength(0);
    const top: Record<string, unknown> = { name: SPLIT_PANE_NAME, location: { origin: "http://localhost" } };
    top.parent = top;
    bag.window = top;
    expect(() => notifyPaneMutated()).not.toThrow();
  });

  it("서버(창 없음)에서는 아무것도 안 한다", () => {
    expect(() => notifyPaneMutated()).not.toThrow();
  });
});

describe("받는 쪽은 짧은 간격의 「바뀜」을 한 번으로 합친다", () => {
  it("자동 + 직접 신호가 붙어 와도 목록은 한 번만 다시 읽는다", () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const batcher = createPaneMutationBatcher(run, 250);
      batcher.push();
      vi.advanceTimersByTime(100);
      batcher.push();
      vi.advanceTimersByTime(249);
      expect(run).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(run).toHaveBeenCalledTimes(1);
      // 간격이 벌어진 다음 쓰기는 따로 한 번.
      batcher.push();
      vi.advanceTimersByTime(250);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("떠나면(cancel) 남은 다시 읽기를 하지 않는다", () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const batcher = createPaneMutationBatcher(run, 250);
      batcher.push();
      batcher.cancel();
      vi.advanceTimersByTime(500);
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
