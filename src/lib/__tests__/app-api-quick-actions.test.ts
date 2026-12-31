// 빠른 실행 — 웹 시트와 앱(`/me`)이 쓰는 한 곳의 판정(`visibleMobileQuickActions`).
import { describe, expect, it } from "vitest";

import { mobileQuickActions, visibleMobileQuickActions } from "@/config/navigation";

const ids = (capabilities: string[]) => visibleMobileQuickActions(capabilities).map((action) => action.id);

describe("visibleMobileQuickActions", () => {
  it.each([
    ["청소 배정", ["cleaning.assign"]],
    ["청소 작업", ["cleaning.work"]],
    ["둘 다", ["cleaning.work", "cleaning.assign"]],
  ])("%s 권한이면 청소까지 네 칸", (_name, capabilities) => {
    expect(ids(capabilities)).toEqual(["cleaning", "maintenance", "lostItem", "order"]);
  });

  it("청소 권한이 없으면 나머지 세 칸 — 다른 권한은 상관없다", () => {
    expect(ids([])).toEqual(["maintenance", "lostItem", "order"]);
    expect(ids(["guest_messages.view", "cleaning.other"])).toEqual(["maintenance", "lostItem", "order"]);
  });

  it("청소 주소 — 배정 권한이 있으면 현황판, 청소 작업만이면 오늘 내 방(2026-12-31 결정 2)", () => {
    const href = (capabilities: string[]) => visibleMobileQuickActions(capabilities).find((action) => action.id === "cleaning")?.href;
    expect(href(["cleaning.assign"])).toBe("/mobile/cleaning");
    expect(href(["cleaning.work", "cleaning.assign"])).toBe("/mobile/cleaning");
    expect(href(["cleaning.work"])).toBe("/mobile/shift/today");
    // 다른 칸의 주소는 권한과 상관없다.
    for (const capabilities of [[], ["cleaning.work"], ["cleaning.assign"]]) {
      expect(visibleMobileQuickActions(capabilities).filter((action) => action.id !== "cleaning").map((action) => action.href)).toEqual([
        "/mobile/maintenance/new",
        "/mobile/lost-found/new",
        "/mobile/orders/new",
      ]);
    }
  });

  it("주소는 모두 앱이 여는 /mobile 화면이다", () => {
    for (const capabilities of [["cleaning.work"], ["cleaning.assign"]]) for (const action of visibleMobileQuickActions(capabilities)) expect(action.href).toMatch(/^\/mobile\//);
    for (const action of mobileQuickActions) expect(action.href).toMatch(/^\/mobile\//);
  });
});
