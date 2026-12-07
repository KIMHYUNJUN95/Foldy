import { describe, expect, it } from "vitest";
import {
  LEGACY_BOTTOM_TAB_IDS,
  customizableBottomNavItems,
  canSeeMobileNavItem,
  mergeSectionBadges,
  mobileSectionMenuIdForPath,
  mobileSectionTabLabels,
  mobileSidebarNavigation,
  normalizeBottomNavTabIds,
  presentMobileNavItems,
  resolveBottomNavItems,
  resolveMobileSection,
  sanitizeBottomNavTabIds,
  type NavigationItem,
} from "@/config/navigation";

const staff = { capabilities: [] as string[], enabledFeatures: [] };

describe("메뉴 합치기 0-H — 예전 하단 탭 id", () => {
  it("board → announcements, 중복 제거 · 순서 유지", () => {
    expect(normalizeBottomNavTabIds(["board", "announcements", "tasks"])).toEqual(["announcements", "tasks"]);
    expect(normalizeBottomNavTabIds(["home", "board", "calendar"])).toEqual(["home", "announcements", "calendar"]);
  });

  it("예전 id 는 모두 지금 고를 수 있는 메뉴로 간다", () => {
    const ids = new Set<string>(customizableBottomNavItems.map((item) => item.id));
    for (const [legacy, next] of Object.entries(LEGACY_BOTTOM_TAB_IDS)) {
      expect(ids.has(legacy)).toBe(false);
      expect(ids.has(next)).toBe(true);
    }
  });

  it("저장된 탭 읽기 · 저장 정리 모두 바꿔 읽는다(DB 는 그대로)", () => {
    expect(resolveBottomNavItems(["board", "announcements", "home"]).map((item) => item.id)).toEqual([
      "announcements",
      "home",
    ]);
    expect(sanitizeBottomNavTabIds(["board", "home", "board"])).toEqual(["announcements", "home"]);
  });

  it("탭 편집 후보 · 사이드 메뉴에 게시판 줄이 없다", () => {
    const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
    expect(ids(customizableBottomNavItems)).not.toContain("board");
    expect(ids(mobileSidebarNavigation)).not.toContain("board");
  });
});

describe("메뉴 합치기 0-H — 화면 탭 줄", () => {
  it("공지 · 게시판 둘 다 보이면 탭 줄 + 합친 이름(ko · ja · en)", () => {
    const ko = resolveMobileSection("announcements", staff, "ko");
    expect(ko.title).toBe("공지 · 게시판");
    expect(ko.tabs.map((tab) => [tab.id, tab.href, tab.label])).toEqual([
      ["announcements", "/mobile/announcements", "공지"],
      ["board", "/mobile/board", "게시판"],
    ]);
    expect(resolveMobileSection("announcements", staff, "ja").title).toBe("お知らせ・掲示板");
    expect(resolveMobileSection("announcements", staff, "en").tabs.map((tab) => tab.label)).toEqual(["Notices", "Board"]);
  });

  it("빈 새 회사(기능 스위치 · 권한 없음)에서도 탭 줄이 보인다 — 공지 · 게시판은 스위치 대상이 아님", () => {
    expect(resolveMobileSection("announcements", null, "ko").tabs).toHaveLength(2);
  });

  it("게시판 화면 주소는 「공지 · 게시판」 메뉴에 속한다", () => {
    expect(mobileSectionMenuIdForPath("/mobile/board")).toBe("announcements");
    expect(mobileSectionMenuIdForPath("/mobile/board/abc/edit")).toBe("announcements");
    expect(mobileSectionMenuIdForPath("/mobile/boardx")).toBeNull();
    expect(mobileSectionMenuIdForPath("/mobile/cleaning")).toBeNull();
  });

  it("메뉴 숫자는 공지 + 게시판, 다른 키는 그대로", () => {
    expect(mergeSectionBadges({ announcements: 2, board: 3, cleaning: 1 }, staff)).toEqual({
      announcements: 5,
      board: 3,
      cleaning: 1,
    });
    expect(mergeSectionBadges({ board: 4 }, staff)).toMatchObject({ announcements: 4 });
    const none = { cleaning: 1 };
    expect(mergeSectionBadges(none, staff)).toBe(none);
  });
});

// ── 2/4 손님 메시지 | 피드백 ──────────────────────────────────────────
const fullAccess = { capabilities: ["guest_messages.view", "guest_messages.manage"], enabledFeatures: [] };
// 알바(손님 메시지 권한 없음) · 빈 새 회사(권한 · 켜진 기능 없음)는 같은 판정 — 피드백만.
const partTimer = { capabilities: ["cleaning.view"] as string[], enabledFeatures: [] };
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
const byId = (items: readonly NavigationItem[], id: string) => items.find((item) => item.id === id);

describe("메뉴 합치기 0-H 2/4 — 손님 메시지 | 피드백", () => {
  it("피드백 줄은 사이드 메뉴 · 탭 편집 후보에서 빠지고, 예전 complaints 탭은 messages 로", () => {
    expect(ids(mobileSidebarNavigation)).not.toContain("complaints");
    expect(ids(customizableBottomNavItems)).not.toContain("complaints");
    expect(normalizeBottomNavTabIds(["complaints", "messages", "home"])).toEqual(["messages", "home"]);
    expect(sanitizeBottomNavTabIds(["home", "complaints"])).toEqual(["home", "messages"]);
  });

  it("전체 권한 — 줄은 「손님 메시지」 → 메시지, 탭 줄 둘(ko · ja · en)", () => {
    const row = byId(presentMobileNavItems(mobileSidebarNavigation, fullAccess), "messages");
    expect(row?.href).toBe("/mobile/messages");
    expect(row?.glyph).toBeUndefined();
    const ko = resolveMobileSection("messages", fullAccess, "ko");
    expect(ko.title).toBe("손님 메시지");
    expect(ko.tabs.map((tab) => [tab.id, tab.href, tab.label])).toEqual([
      ["messages", "/mobile/messages", "메시지"],
      ["complaints", "/mobile/complaints", "피드백"],
    ]);
    expect(resolveMobileSection("messages", fullAccess, "ja").tabs.map((tab) => tab.label)).toEqual(["メッセージ", "ゲストの声"]);
    expect(resolveMobileSection("messages", fullAccess, "en").title).toBe("Guest messages");
  });

  it("알바(guest_messages.view 없음) — 줄은 남고 피드백으로 간다 · 탭 줄 숨김 · 제목은 화면 이름", () => {
    expect(canSeeMobileNavItem({ id: "messages" }, partTimer)).toBe(true);
    const row = byId(presentMobileNavItems(mobileSidebarNavigation, partTimer), "messages");
    expect(row?.href).toBe("/mobile/complaints");
    expect(row?.label.ko).toBe("게스트 피드백");
    expect(row?.shortLabel?.ko).toBe("피드백");
    expect(row?.glyph).toBe("complaints");
    expect(resolveMobileSection("messages", partTimer, "ko")).toEqual({ title: null, tabs: [] });
    // 메시지 화면으로 가는 메뉴 줄이 어디에도 없다(서랍 · 레일 · 사이드바 · 하단 탭 · 탭 편집 후보).
    for (const list of [mobileSidebarNavigation, customizableBottomNavItems, resolveBottomNavItems(["messages"])]) {
      expect(presentMobileNavItems(list, partTimer).map((item) => item.href)).not.toContain("/mobile/messages");
    }
  });

  it("빈 새 회사 · 세션 없음도 피드백 하나로 보인다", () => {
    const empty = { capabilities: [] as string[], enabledFeatures: [] };
    expect(byId(presentMobileNavItems(mobileSidebarNavigation, empty), "messages")?.href).toBe("/mobile/complaints");
    expect(byId(presentMobileNavItems(mobileSidebarNavigation, null), "messages")?.href).toBe("/mobile/complaints");
    expect(resolveMobileSection("messages", empty, "ko").tabs).toEqual([]);
  });

  it("예전 하단 탭 complaints — 메시지를 못 봐도 사라지지 않고 피드백으로 간다", () => {
    const partTabs = presentMobileNavItems(resolveBottomNavItems(["home", "complaints"]), partTimer);
    expect(partTabs.map((item) => [item.id, item.href])).toEqual([
      ["home", "/mobile"],
      ["messages", "/mobile/complaints"],
    ]);
    const fullTabs = presentMobileNavItems(resolveBottomNavItems(["complaints"]), fullAccess);
    expect(fullTabs.map((item) => [item.id, item.href])).toEqual([["messages", "/mobile/messages"]]);
  });

  it("메뉴 숫자 — 보이는 탭 숫자만(못 보는 메시지 숫자는 지운다)", () => {
    expect(mergeSectionBadges({ messages: 3, complaints: 2 }, fullAccess)).toMatchObject({ messages: 5 });
    expect(mergeSectionBadges({ messages: 3 }, fullAccess)).toMatchObject({ messages: 3 });
    const part = mergeSectionBadges({ messages: 3, complaints: 2, home: 1 }, partTimer);
    expect(part).toMatchObject({ messages: 2, home: 1 });
    expect("messages" in mergeSectionBadges({ messages: 3 }, partTimer)).toBe(false);
  });

  it("피드백 화면 주소는 「손님 메시지」 메뉴, 서랍 검색은 탭 이름으로도", () => {
    expect(mobileSectionMenuIdForPath("/mobile/complaints")).toBe("messages");
    expect(mobileSectionMenuIdForPath("/mobile/complaints/reviews/abc")).toBe("messages");
    expect(mobileSectionMenuIdForPath("/mobile/messages/abc")).toBe("messages");
    expect(mobileSectionTabLabels("messages", fullAccess).map((label) => label.ko)).toEqual(["메시지", "피드백"]);
    // 알바는 보이는 탭 이름만 — 「메시지」로 찾아도 피드백 줄이 나오지 않는다.
    expect(mobileSectionTabLabels("messages", partTimer).map((label) => label.ko)).toEqual(["피드백"]);
    expect(mobileSectionTabLabels("home", fullAccess)).toEqual([]);
  });
});
