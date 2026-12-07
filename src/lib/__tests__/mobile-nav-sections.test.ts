import { describe, expect, it } from "vitest";
import {
  LEGACY_BOTTOM_TAB_IDS,
  customizableBottomNavItems,
  mergeSectionBadges,
  mobileSectionMenuIdForPath,
  mobileSidebarNavigation,
  normalizeBottomNavTabIds,
  resolveBottomNavItems,
  resolveMobileSection,
  sanitizeBottomNavTabIds,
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
    expect(mobileSectionMenuIdForPath("/mobile/requests")).toBeNull();
  });

  it("메뉴 숫자는 공지 + 게시판, 다른 키는 그대로", () => {
    expect(mergeSectionBadges({ announcements: 2, board: 3, requests: 1 })).toEqual({
      announcements: 5,
      board: 3,
      requests: 1,
    });
    expect(mergeSectionBadges({ board: 4 })).toMatchObject({ announcements: 4 });
    const none = { requests: 1 };
    expect(mergeSectionBadges(none)).toBe(none);
  });
});
