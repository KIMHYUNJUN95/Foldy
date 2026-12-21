import { expect, it } from "vitest";
import { sheetMotionForRequest, sheetRelease } from "@/components/shell/use-sheet-drag-dismiss";

it("짧은 플릭과 멈춘 뒤 놓기를 구분한다", () => {
  expect(sheetRelease(400, 0, 25, 1, 10, false)).toMatchObject({ dismiss: true, velocity: 1 });
  expect(sheetRelease(400, 0, 25, 1, 130, false)).toMatchObject({ dismiss: false, velocity: 0 });
  expect(sheetRelease(400, 0, 150, 1, 130, false)).toMatchObject({ dismiss: true, velocity: 0 });
});

it("다시 잡은 시트는 실제 위치에서 복귀하며 취소 시 속도를 버린다", () => {
  expect(sheetRelease(400, 100, -20, -1, 10, false)).toMatchObject({ offset: 80, dismiss: false, velocity: -1 });
  expect(sheetRelease(400, 0, 160, -1, 10, false).dismiss).toBe(false);
  expect(sheetRelease(400, 0, 160, 1, 10, true)).toMatchObject({ dismiss: false, velocity: 0 });
});

it("막힌 끌기와 취소한 끌기 뒤에 누른 일반 닫기는 손짓을 이어받지 않는다", () => {
  const flick = sheetRelease(400, 0, 50, 2, 10, false);
  expect(sheetMotionForRequest(flick, "drag")).toBe(flick);
  expect(sheetMotionForRequest(flick, null)).toMatchObject({ dismiss: false, velocity: 0 });
  expect(sheetMotionForRequest(flick, "tap")).toBeNull();
  const cancel = sheetRelease(400, 0, 180, 1, 10, true);
  expect(sheetMotionForRequest(cancel, null)).toBe(cancel);
  expect(sheetMotionForRequest(cancel, "tap")).toBeNull();
});
