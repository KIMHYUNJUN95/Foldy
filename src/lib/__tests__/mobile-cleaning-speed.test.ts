import { afterEach, expect, it, vi } from "vitest";
import { boardNeedsClock, watchBoardClock, type BoardViewRow } from "@/components/mobile/cleaning-board/cleaning-board-view";
import { groupBoardRows } from "@/lib/cleaning-board";

vi.mock("@/actions/cleaning-assign-room", () => ({}));

const row: BoardViewRow = {
  roomKey: "1", propertyName: "A", roomLabel: "1", kind: "progress", startedAt: "2026-12-16T00:00:00Z",
  partial: null, completedAt: null, people: [], elapsedMinutes: 5, arrivingGuests: null,
  hasTurnover: false, usualHeadcount: 1, canAdd: false, editable: false, brief: "", info: "",
};

it("현재 목록에서 시간이 흐르는 방만 시계를 쓴다", () => {
  const rows: BoardViewRow[] = [row, { ...row, kind: "done" }, { ...row, kind: "waiting" }, { ...row, kind: "open" }];
  for (const filter of ["all", "progress", "done", "waiting", "open"] as const) {
    expect(boardNeedsClock(groupBoardRows(rows, filter))).toBe(filter === "all" || filter === "progress");
  }
  expect(boardNeedsClock(groupBoardRows([{ ...row, partial: { done: 1, need: 2 } }, { ...row, startedAt: null }], "all"))).toBe(false);
  expect(boardNeedsClock([])).toBe(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("다시 표시하면 즉시 시각을 읽고 숨기거나 구독을 풀면 갱신하지 않는다", () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", doc);
  const update = vi.fn();
  const stop = watchBoardClock(update);
  expect(update).toHaveBeenLastCalledWith(Date.now());
  vi.advanceTimersByTime(30_000);
  expect(update).toHaveBeenCalledTimes(2);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(90_000);
  expect(update).toHaveBeenCalledTimes(2);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(update).toHaveBeenLastCalledWith(Date.now());
  stop();
  expect(vi.getTimerCount()).toBe(0);
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(update).toHaveBeenCalledTimes(3);
});
