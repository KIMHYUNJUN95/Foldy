import { afterEach, expect, it, vi } from "vitest";
import { createVisibleBatcher } from "../live-visible-batcher";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(["hidden", "offline", "reconnect"])("실시간 읽기 대기 중 %s이면 온라인 복귀까지 보류한다", (reason) => {
  vi.useFakeTimers();
  const page = { visibilityState: "visible" };
  const network = { onLine: true };
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", network);
  const flush = vi.fn();
  const catchUp = vi.fn();
  const b = createVisibleBatcher({ flush, catchUp });
  b.add(["1"], true);
  if (reason === "offline") network.onLine = false;
  else {
    page.visibilityState = "hidden";
    b.onHidden();
    if (reason === "reconnect") b.onReconnect();
  }
  vi.advanceTimersByTime(900);
  expect(flush).not.toHaveBeenCalled();
  expect(catchUp).not.toHaveBeenCalled();
  network.onLine = true;
  page.visibilityState = "visible";
  if (reason === "offline") b.onReconnect();
  b.onVisible();
  vi.advanceTimersByTime(900);
  expect(flush).toHaveBeenCalledTimes(reason === "hidden" ? 1 : 0);
  expect(catchUp).toHaveBeenCalledTimes(reason === "hidden" ? 0 : 1);
  if (reason === "hidden") expect(flush).toHaveBeenCalledWith(["1"]);
  b.dispose();
});
