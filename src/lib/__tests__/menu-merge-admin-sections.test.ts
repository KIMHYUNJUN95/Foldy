import { describe, expect, it } from "vitest";
import {
  adminNavigation,
  adminSectionMenuIdForPath,
  adminSectionTitle,
  canSeeAdminNavItem,
  getNavigationLabel,
  mergeAdminSectionBadges,
  mobileNavBugs,
  presentAdminNavItem,
  resolveAdminSectionTabs,
} from "@/config/navigation";
import { navigationPageTitle } from "@/config/navigation";

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
const owner = { capabilities: ["board.moderate", "guest_messages.view"] as string[], enabledFeatures: [] };
const partTimer = { capabilities: ["cleaning.view"] as string[], enabledFeatures: [] };
const moderatorOnly = { capabilities: ["board.moderate"] as string[], enabledFeatures: [] };
const messagesOnly = { capabilities: ["guest_messages.view"] as string[], enabledFeatures: [] };
// 오늘 막 가입한 빈 회사의 첫 사람 — 권한 키 · 켜진 기능 없음.
const emptyCompany = { capabilities: [] as string[], enabledFeatures: [] };
const item = (id: string) => adminNavigation.find((entry) => entry.id === id)!;

describe("메뉴 합치기 0-H 4/4 — PC 공지사항·게시판", () => {
  it("사이드바에서 게시판 신고 · 고객 피드백 줄이 빠지고, 공지 줄 이름은 「공지사항·게시판」(ko · ja · en)", () => {
    expect(ids(adminNavigation)).not.toContain("board-reports");
    expect(ids(adminNavigation)).not.toContain("complaints");
    expect(getNavigationLabel(item("announcements"), "ko")).toBe("공지사항·게시판");
    expect(getNavigationLabel(item("announcements"), "ja")).toBe("お知らせ・掲示板");
    expect(getNavigationLabel(item("announcements"), "en")).toBe("Notices & Board");
  });

  it("게시판 신고 탭은 board.moderate 가 있는 사람에게만 — 없으면 탭 줄 없음(알바 · 빈 새 회사 · 세션 없음)", () => {
    expect(resolveAdminSectionTabs("announcements", owner, "ko").map((tab) => [tab.id, tab.href, tab.label])).toEqual([
      ["announcements", "/admin/announcements", "공지"],
      ["board-reports", "/admin/board-reports", "게시판 신고"],
    ]);
    expect(resolveAdminSectionTabs("announcements", moderatorOnly, "ja").map((tab) => tab.label)).toEqual([
      "お知らせ",
      "掲示板の報告",
    ]);
    for (const session of [partTimer, emptyCompany, messagesOnly, null]) {
      expect(resolveAdminSectionTabs("announcements", session, "ko")).toEqual([]);
      expect(canSeeAdminNavItem(item("announcements"), session)).toBe(true);
      // 탭이 숨어도 메뉴 이름 · 주소는 그대로(공지가 첫 탭).
      expect(presentAdminNavItem(item("announcements"), session).href).toBe("/admin/announcements");
      expect(adminSectionTitle("announcements", session, "ko")).toBe("공지사항·게시판");
    }
  });

  it("게시판 신고 주소(하위 포함)는 「공지사항·게시판」 줄로", () => {
    expect(adminSectionMenuIdForPath("/admin/board-reports")).toBe("announcements");
    expect(adminSectionMenuIdForPath("/admin/announcements")).toBe("announcements");
    expect(adminSectionMenuIdForPath("/admin/announcements/abc")).toBe("announcements");
    expect(adminSectionMenuIdForPath("/admin/board-reportsx")).toBeNull();
  });
});

describe("메뉴 합치기 0-H 4/4 — PC 고객 메시지 | 피드백", () => {
  it("메시지 권한이 있으면 메시지 | 피드백 탭(ko · ja · en), 줄은 고객 메시지 그대로", () => {
    expect(resolveAdminSectionTabs("messages", messagesOnly, "ko").map((tab) => [tab.id, tab.href, tab.label])).toEqual([
      ["messages", "/admin/messages", "메시지"],
      ["ai-replies", "/admin/ai-replies", "AI 응대 관리"],
      ["complaints", "/admin/complaints", "피드백"],
    ]);
    expect(resolveAdminSectionTabs("messages", owner, "ja").map((tab) => tab.label)).toEqual(["メッセージ", "AI応答管理", "ゲストの声"]);
    expect(resolveAdminSectionTabs("messages", owner, "en").map((tab) => tab.label)).toEqual(["Messages", "AI Response Management", "Feedback"]);
    const shown = presentAdminNavItem(item("messages"), owner);
    expect(shown.href).toBe("/admin/messages");
    expect(getNavigationLabel(shown, "ko")).toBe("고객 메시지");
    expect(adminSectionTitle("messages", owner, "en")).toBe("Guest Messages");
  });

  it("메시지 권한이 없으면(알바 · 빈 새 회사 · 세션 없음) 줄은 「고객 피드백」 → /admin/complaints, 탭 줄 없음", () => {
    for (const session of [partTimer, emptyCompany, moderatorOnly, null]) {
      expect(canSeeAdminNavItem(item("messages"), session)).toBe(true);
      expect(resolveAdminSectionTabs("messages", session, "ko")).toEqual([]);
      const shown = presentAdminNavItem(item("messages"), session);
      // id 는 그대로 — 활성 표시 · 숫자 키가 한 id 로 맞는다.
      expect(shown.id).toBe("messages");
      expect(shown.href).toBe("/admin/complaints");
      expect(getNavigationLabel(shown, "ko")).toBe("고객 피드백");
      expect(getNavigationLabel(shown, "ja")).toBe("ゲストフィードバック");
      expect(adminSectionTitle("messages", session, "en")).toBe("Guest Feedback");
    }
  });

  it("피드백 주소(하위 포함)는 「고객 메시지」 줄로", () => {
    expect(adminSectionMenuIdForPath("/admin/complaints")).toBe("messages");
    expect(adminSectionMenuIdForPath("/admin/messages")).toBe("messages");
    expect(adminSectionMenuIdForPath("/admin/complaintsx")).toBeNull();
    expect(adminSectionMenuIdForPath("/admin/ai-replies")).toBe("messages");
  });
});

describe("메뉴 합치기 0-H 4/4 — PC 메뉴 숫자 합", () => {
  it("AI 응대 관리 탭 숫자(승인 대기)는 탭에만 — 고객 메시지 줄 숫자에 더하지 않는다(묶음 E0)", () => {
    expect(mergeAdminSectionBadges({ messages: 3, "ai-replies": 4 }, owner)).toEqual({ messages: 3, "ai-replies": 4 });
    expect(mergeAdminSectionBadges({ "ai-replies": 4 }, owner)).toEqual({ "ai-replies": 4 });
  });

  it("고객 메시지 줄 숫자 = 이 사람에게 보이는 탭 숫자만, 다른 키는 그대로", () => {
    expect(mergeAdminSectionBadges({ messages: 3, complaints: 2, users: 1 }, owner)).toEqual({
      messages: 5,
      complaints: 2,
      users: 1,
    });
    // 메시지를 못 보면 메시지 숫자는 빠지고 피드백 숫자만.
    expect(mergeAdminSectionBadges({ messages: 3, complaints: 2 }, partTimer)).toEqual({ messages: 2, complaints: 2 });
    // 더할 게 없으면 그 줄 숫자를 지운다.
    expect(mergeAdminSectionBadges({ messages: 3 }, emptyCompany)).toEqual({});
  });

  it("공지사항·게시판 줄 = 공지 + (처리 권한이 있을 때만) 게시판 신고", () => {
    expect(mergeAdminSectionBadges({ "board-reports": 2 }, owner)).toEqual({ "board-reports": 2, announcements: 2 });
    expect(mergeAdminSectionBadges({ "board-reports": 2 }, partTimer)).toEqual({ "board-reports": 2 });
  });

  it("숫자가 없으면 같은 객체 그대로(빈 새 회사)", () => {
    const badges = { users: 1 };
    expect(mergeAdminSectionBadges(badges, emptyCompany)).toBe(badges);
  });
});

describe("메뉴 합치기 0-H 4/4 — 기술 지원 이름", () => {
  it("메뉴 · 화면 제목이 같은 이름(ko · ja · en), id · 주소는 그대로", () => {
    expect(mobileNavBugs.id).toBe("bugs");
    expect(mobileNavBugs.href).toBe("/mobile/bugs");
    expect(getNavigationLabel(mobileNavBugs, "ko")).toBe("기술 지원");
    expect(getNavigationLabel(mobileNavBugs, "ja")).toBe("テクニカルサポート");
    expect(getNavigationLabel(mobileNavBugs, "en")).toBe("Technical Support");
    for (const locale of ["ko", "ja", "en"] as const) {
      expect(navigationPageTitle(mobileNavBugs.href, locale)).toBe(getNavigationLabel(mobileNavBugs, locale));
    }
  });
});

describe("메시지 권한 없이 /admin/messages 주소로 들어오면 피드백으로", () => {
  it("「권한 없음」 화면 대신 /admin/complaints 로 보낸다", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(`${process.cwd()}/src/app/admin/messages/page.tsx`, "utf8");
    expect(src).toMatch(/if \(!session\.capabilities\.includes\("guest_messages\.view"\)\) redirect\("\/admin\/complaints"\);/);
    expect(src).not.toContain("AdminNoAccess");
  });
});

describe("지원 안내 문구가 새 메뉴 이름을 가리킨다", () => {
  it("ko · ja · en", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(`${process.cwd()}/src/lib/legal-content.ts`, "utf8");
    expect(src).toContain("「기술 지원」도");
    expect(src).toContain("「テクニカルサポート」も");
    expect(src).toContain('\\"Technical Support\\" in the app menu');
    expect(src).not.toContain('\\"Bug Report\\"');
  });
});
