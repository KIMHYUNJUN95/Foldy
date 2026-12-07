import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock("@/lib/org-storage", () => ({
  clearOrgScopedStorage: () => void h.calls.push("clearOrgScopedStorage"),
}));
vi.mock("@/lib/nav-cache", () => ({
  purgeNavCaches: async () => {
    await Promise.resolve();
    h.calls.push("purgeNavCaches");
  },
}));

import { finishOrgSwitch } from "@/lib/org-switch-client";

describe("finishOrgSwitch — 회사가 바뀐 뒤 화면 정리", () => {
  beforeEach(() => {
    h.calls = [];
  });

  it("회사별 저장값 지우기 → 화면 저장본 지우기(끝날 때까지 기다림) → 전체 이동 순서", async () => {
    await finishOrgSwitch("/mobile", (href) => void h.calls.push(`navigate:${href}`));
    expect(h.calls).toEqual(["clearOrgScopedStorage", "purgeNavCaches", "navigate:/mobile"]);
  });

  it("이동 함수를 안 주면 location.assign", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    await finishOrgSwitch("/admin");
    expect(assign).toHaveBeenCalledWith("/admin");
    vi.unstubAllGlobals();
  });
});
