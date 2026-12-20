import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { calendarViewport } from "@/components/calendar/mobile-calendar-view";

vi.mock("@/components/calendar/building-picker", () => ({ BuildingPicker: () => null }));
vi.mock("@/components/shell/split-list", () => ({ useIsTablet: () => false }));

const source = (path: string) => readFileSync("src/components/" + path, "utf8");

describe("모바일 화면 회전", () => {
  it("스크롤이 없어도 폭을 늘리면 보이는 날짜 범위를 갱신한다", () => {
    expect(calendarViewport(616, 0, 350, 460, 31, 100)).toMatchObject({ first: 14, last: 20 });
    expect(calendarViewport(616, 0, 804, 246, 31, 100)).toMatchObject({ first: 14, last: 30 });
    expect(calendarViewport(1, 0, 108, 180, 31, 0)).toMatchObject({ first: 0, last: 1, end: 0 });
  });
  it("객실 수에 관계없이 화면 가까이 있는 줄만 계산한다", () => {
    const area = calendarViewport(0, 480, 350, 240, 30, 1000);
    expect([area.start, area.end]).toEqual([9, 16]);
    expect(calendarViewport(0, 480, 350, 240, 30, 12).end).toBe(12);
  });
  it("짧은 화면에서 예약표가 없어지거나 판매표의 측정 높이가 덮이지 않는다", () => {
    expect(source("calendar/mobile-calendar.css")).toMatch(/\.mcw-grid\s*\{\s*max-height: max\(180px/);
    expect(source("calendar/mobile-calendar-view.tsx")).not.toContain("100dvh - 24rem");
    expect(source("mobile/ops/mobile-ops-calendar.css")).not.toMatch(/\.mops-grid\s*\{[^}]*min-height: 340px/);
  });
  it("좁은 날짜 창의 7열과 스크롤 중 닫기 방지 규칙을 유지한다", () => {
    const css = source("shell/date-picker-sheet.css");
    expect(css).toContain("repeat(7, minmax(0, 1fr))");
    expect(css).toContain("width: min(44px, 100%)");
    expect(source("shell/bottom-sheet.tsx")).toContain("overflow-y-auto overscroll-y-contain");
    expect(source("shell/use-sheet-drag-dismiss.ts")).toContain("sheet!.scrollTop > 0");
  });
});

it("시간 선택 휠은 회전해도 44px 단위와 선택 행의 중심을 유지한다", () => {
  const css = source("attendance/attendance.css");
  const wheel = source("attendance/time-picker-sheet.tsx");
  const step = Number(wheel.match(/const ITEM_H = (\d+)/)?.[1]);
  const heights = [...css.matchAll(/--wheel-height: (\d+)px/g)].map((m) => Number(m[1]));
  expect(heights.map((h) => h / step)).toEqual([5, 3]);
  expect(css).toContain(`calc((var(--wheel-height) - ${step}px) / 2)`);
  expect(wheel.match(/className="drum__pad"/g)).toHaveLength(2);
});

it("당김 도중 입력 취소와 앱 숨김은 당김을 해제하고 새로고침하지 않는다", () => {
  const shell = source("shell/mobile-shell.tsx");
  expect(shell.includes("onTouchCancel={cancelPull}")).toBe(true);
  expect(shell).toContain('onPointerCancel={handlePointerCancel}');
  expect(shell).toContain('window.addEventListener("pagehide", onHide)');
  expect(shell).toContain('document.addEventListener("visibilitychange", onVisibility)');
  expect(shell).toContain("if (e.touches.length !== 1) return cancelPull()");
  const reset = shell.slice(shell.indexOf("const cancelPull ="), shell.indexOf("function handleTouchStart"));
  expect(reset).toContain("paintPull(surfaceRef.current, pullIndicator.current, 0, false)");
  expect(reset).toContain("pullDistanceRef.current = 0");
  expect(reset).toContain("setReadyToRefresh(false)")
  expect(reset).toContain("stopPullRate()");
  expect(reset).not.toContain("router.refresh()");
});
