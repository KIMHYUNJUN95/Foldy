import { afterEach, expect, it, vi } from "vitest";
import { scheduleTextZoom } from "@/lib/resume-text-zoom";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("combines rapid resumes, ignores stale settings and cancels on exit", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  const applied: number[] = [];
  let count = 0;
  const zoom = scheduleTextZoom(async current => {
    const id = ++count;
    await new Promise(resolve => setTimeout(resolve, 50));
    if (current()) applied.push(id);
  });
  zoom.resume();
  zoom.resume();
  await vi.advanceTimersByTimeAsync(32);
  expect(count).toBe(1);
  await vi.advanceTimersByTimeAsync(68);
  expect(applied).toEqual([2]);
  zoom.resume();
  await vi.advanceTimersByTimeAsync(16);
  zoom.dispose();
  await vi.runAllTimersAsync();
  expect(count).toBe(2);
});
