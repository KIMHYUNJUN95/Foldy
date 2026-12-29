import { afterEach, expect, it, vi } from "vitest";
import MobileHomePage from "@/app/mobile/page";

const mocks = vi.hoisted(() => ({
  allowed: vi.fn(() => true),
  read: vi.fn(() => new Promise(resolve => setTimeout(resolve, 120))),
  badge: vi.fn(() => new Promise(resolve => setTimeout(() => resolve({ cleaning: 2, notifications: 1 }), 80))),
}));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: () => ({ organization: { id: "company" }, user: { id: "viewer", preferredLanguage: "ko" } }),
  hasOrganizationContext: mocks.allowed,
}));
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: mocks.badge }));
vi.mock("@/lib/home", () => ({
  getHomeActiveCleaningSession: mocks.read, getHomeCheckInOutReservations: mocks.read, getHomeTodayActivity: mocks.read,
}));
vi.mock("@/lib/attendance-sessions", () => ({ readCurrentOpenSession: mocks.read }));
vi.mock("@/lib/announcements", () => ({ getHomeImportantAnnouncement: mocks.read }));
vi.mock("@/lib/buildings/catalog", () => ({ getSessionBuildingCatalog: mocks.read }));
vi.mock("@/components/shared/platform-notice-slot", () => ({ HomeNoticeBands: () => null, loadHomeBands: () => null }));
vi.mock("@/components/shell/mobile-shell", () => ({ MobileShell: () => null }));
vi.mock("@/components/shared/beds24-live-refresh", () => ({ Beds24LiveRefresh: () => null }));
vi.mock("@/components/shared/live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/components/mobile/home-building-map", () => ({ HomeBuildingMap: () => null }));
vi.mock("@/components/mobile/home-checkinout", () => ({ HomeCheckInOut: () => null }));
vi.mock("@/components/announcements/announcement-popup", () => ({ AnnouncementPopup: () => null }));

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

it("홈은 배지보다 본문이 늦어도 본문 조회를 먼저 시작하고 셸을 독립적으로 반환한다", async () => {
  vi.useFakeTimers();
  const page = MobileHomePage();
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.badge).toHaveBeenCalledOnce();
  expect(mocks.read).toHaveBeenCalledTimes(6);
  await vi.advanceTimersByTimeAsync(80);
  expect((await page).props.badges).toEqual({ cleaning: 2, notifications: 1 });
  expect(vi.getTimerCount()).toBe(6);
  await vi.advanceTimersByTimeAsync(40);
  expect(vi.getTimerCount()).toBe(0);
});

it("회사 확인이 안 되면 본문과 배지 모두 읽지 않는다", async () => {
  mocks.allowed.mockReturnValueOnce(false);
  await expect(MobileHomePage()).rejects.toThrow("NEXT_REDIRECT");
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.badge).not.toHaveBeenCalled();
});
