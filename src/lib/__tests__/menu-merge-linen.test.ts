import { describe, expect, it } from "vitest";
import {
  LEGACY_BOTTOM_TAB_IDS,
  adminNavigation,
  adminSectionMenuIdForPath,
  customizableBottomNavItems,
  mergeSectionBadges,
  mobileSectionMenuIdForPath,
  mobileSectionTabLabels,
  mobileSidebarNavigation,
  normalizeBottomNavTabIds,
  resolveAdminSectionTabs,
  resolveBottomNavItems,
  resolveMobileSection,
  sanitizeBottomNavTabIds,
} from "@/config/navigation";

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
const partTimer = { capabilities: ["cleaning.view"] as string[], enabledFeatures: [] };
const empty = { capabilities: [] as string[], enabledFeatures: [] };

describe("메뉴 합치기 0-H 3/4 — 모바일 요청 | 리넨", () => {
  it("리넨 반납 줄은 사이드 메뉴 · 탭 편집 후보에서 빠지고, 예전 하단 탭 linen-return 은 requests 로(DB 는 그대로)", () => {
    expect(LEGACY_BOTTOM_TAB_IDS["linen-return"]).toBe("requests");
    expect(ids(mobileSidebarNavigation)).not.toContain("linen-return");
    expect(ids(customizableBottomNavItems)).not.toContain("linen-return");
    expect(normalizeBottomNavTabIds(["linen-return", "requests", "home"])).toEqual(["requests", "home"]);
    expect(sanitizeBottomNavTabIds(["home", "linen-return"])).toEqual(["home", "requests"]);
    expect(ids(resolveBottomNavItems(["linen-return", "home"]))).toEqual(["requests", "home"]);
  });

  it("요청 화면 탭 줄 끝 「리넨」(ko · ja · en) — 리넨은 권한 · 기능 스위치가 없어 알바 · 빈 새 회사도 본다", () => {
    for (const session of [partTimer, empty, null]) {
      const ko = resolveMobileSection("requests", session, "ko");
      expect(ko.tabs.map((tab) => [tab.id, tab.href])).toEqual([
        ["requests", "/mobile/requests"],
        ["linen-return", "/mobile/linen-return"],
      ]);
      expect(ko.tabs[1].label).toBe("리넨");
    }
    expect(resolveMobileSection("requests", empty, "ja").tabs[1].label).toBe("リネン");
    expect(resolveMobileSection("requests", empty, "en").tabs[1].label).toBe("Linen");
  });

  it("리넨 화면 주소(하위 화면 포함)는 「요청」 메뉴에 속한다", () => {
    for (const path of [
      "/mobile/linen-return",
      "/mobile/linen-return/list",
      "/mobile/linen-return/new",
      "/mobile/linen-return/ledger",
      "/mobile/linen-return/record/abc",
      "/mobile/linen-return/record/abc/edit",
    ]) {
      expect(mobileSectionMenuIdForPath(path)).toBe("requests");
    }
    expect(mobileSectionMenuIdForPath("/mobile/linen-returnx")).toBeNull();
  });

  it("요청 메뉴 숫자 = 처리할 요청만 — 오늘 리넨 기록 수(알림용)는 더하지 않는다", () => {
    expect(mergeSectionBadges({ requests: 2, "linen-return": 3, cleaning: 1 }, partTimer)).toMatchObject({
      requests: 2,
      cleaning: 1,
    });
    expect(mergeSectionBadges({ "linen-return": 4 }, partTimer).requests).toBeUndefined();
  });

  it("서랍 검색 — 탭 이름 「리넨」과 예전 이름 「린넨」 · 「반품」(ja · en 도)으로 요청 줄을 찾는다", () => {
    const terms = mobileSectionTabLabels("requests", partTimer).flatMap((t) => [t.ko, t.ja, t.en]);
    for (const q of ["리넨", "린넨", "반품", "リネン", "返却", "linen", "return"]) {
      expect(terms.some((term) => term.toLowerCase().includes(q))).toBe(true);
    }
  });
});

describe("메뉴 합치기 0-H 3/4 — PC 비품·리넨 관리", () => {
  it("사이드바 줄은 「비품·리넨 관리」(ko · ja · en), 리넨 반납 줄은 없다", () => {
    expect(ids(adminNavigation)).not.toContain("linen-return");
    const orders = adminNavigation.find((item) => item.id === "orders");
    expect(orders?.label).toEqual({ ko: "비품·리넨 관리", ja: "備品・リネン管理", en: "Supplies & Linen" });
  });

  it("주문 | 리넨 반납 탭 — 둘 다 권한 · 스위치 없이 보인다(ko · ja · en)", () => {
    expect(resolveAdminSectionTabs("orders", empty, "ko")).toEqual([
      { id: "orders", href: "/admin/orders", label: "주문" },
      { id: "linen-return", href: "/admin/linen-return", label: "리넨 반납" },
    ]);
    expect(resolveAdminSectionTabs("orders", null, "ja").map((tab) => tab.label)).toEqual(["注文", "リネン返却"]);
    expect(resolveAdminSectionTabs("orders", null, "en").map((tab) => tab.label)).toEqual(["Orders", "Linen Returns"]);
  });

  it("두 주소 모두 「비품·리넨 관리」 줄에 속한다", () => {
    expect(adminSectionMenuIdForPath("/admin/orders")).toBe("orders");
    expect(adminSectionMenuIdForPath("/admin/linen-return")).toBe("orders");
    expect(adminSectionMenuIdForPath("/admin/linen-returnx")).toBeNull();
    expect(adminSectionMenuIdForPath("/admin/cleaning")).toBeNull();
  });
});
