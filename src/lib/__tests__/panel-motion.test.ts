import { expect, it } from "vitest";
import { panelMotion } from "@/lib/panel-motion";

it("남은 거리와 속도를 반영해 짧은 이동과 빠른 이동을 조절한다", () => {
  const slow = panelMotion(200, 0.5, 400);
  const [, y] = slow.easing.slice(13, -1).split(",").map(Number);
  expect(y / 0.28 * 200 / slow.duration).toBeCloseTo(0.5);
  expect(panelMotion(200, 2, 400).duration).toBeLessThan(slow.duration);
  expect(panelMotion(30, 0, 400).duration).toBeLessThan(slow.duration);
  expect(panelMotion(0, 50, 400).duration).toBe(150);
  expect(panelMotion(900, -1, 420)).toEqual(panelMotion(900, 0, 420));
});
