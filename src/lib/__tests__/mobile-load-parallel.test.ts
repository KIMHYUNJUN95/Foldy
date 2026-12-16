import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import MobileLayout from "@/app/mobile/layout";
import MobileRequestsPage from "@/app/mobile/requests/page";
import MobileTasksPage from "@/app/mobile/tasks/page";

const mocks = vi.hoisted(() => ({
  names: vi.fn(async () => ({})),
  tasks: vi.fn(async () => []),
  enabled: vi.fn(() => true),
  inCompany: vi.fn(() => true),
  catalog: vi.fn(async () => ({})),
  hasDocument: vi.fn(async () => true),
  lostItems: vi.fn(async () => []),
  maintenance: vi.fn(async () => []),
  orders: vi.fn(async () => []),
  rooms: vi.fn(async () => []),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(to); } }));
vi.mock("@/components/tasks/tasks-workspace", () => ({ TasksWorkspace: () => null }));
vi.mock("@/components/shell/mobile-shell", () => ({ MobileShell: () => null }));
vi.mock("@/components/shell/split-list", () => ({ SplitList: () => null }));
vi.mock("@/components/shared/live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/live-sources", () => ({ taskLiveSources: () => [], requestLiveSources: () => [], notificationLiveSources: () => [] }));
vi.mock("@/lib/field-activity", () => ({ getFieldActivities: () => [] }));
vi.mock("@/components/mobile/app-splash", () => ({ AppSplash: () => null }));
vi.mock("@/components/checkin-call/staff-call-host", () => ({ StaffCallHost: () => null }));
vi.mock("@/components/identity/identity-fill-prompt", () => ({ IdentityFillPrompt: () => null }));
vi.mock("@/components/shell/image-fade-in", () => ({ ImageFadeIn: () => null }));
vi.mock("@/components/shell/resume-refresh", () => ({ ResumeRefresh: () => null }));
vi.mock("@/components/shared/building-names", () => ({ BuildingNamesProvider: () => null }));
vi.mock("@/components/requests/requests-filter-view", () => ({ RequestsFilterView: () => null }));
vi.mock("@/components/requests/requests-section-head", () => ({ RequestsSectionHead: () => null }));
vi.mock("@/config/navigation", () => ({ resolveMobileSection: () => ({ tabs: [] }) }));
vi.mock("@/lib/staff-documents/server", () => ({ hasCurrentIdDocument: mocks.hasDocument }));
vi.mock("@/lib/lost-found", () => ({ getOrgLostItems: mocks.lostItems }));
vi.mock("@/lib/maintenance-reports", () => ({ getOrgMaintenanceReports: mocks.maintenance }));
vi.mock("@/lib/order-requests", () => ({ getOrgOrderRequests: mocks.orders }));
vi.mock("@/lib/rooms", () => ({ getActiveRoomCatalogServer: mocks.rooms }));
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: () => ({}) }));
vi.mock("@/lib/onboarding", () => ({ getOnboardingState: () => ({ status: "ready" }) }));
vi.mock("@/lib/projects", () => ({ getVisibleProjects: () => [] }));
vi.mock("@/config/features", () => ({ sessionHasFeature: mocks.enabled }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: () => ({ capabilities: [], organization: { id: "company" }, user: { id: "viewer", preferredLanguage: "ja" } }),
  hasOrganizationContext: mocks.inCompany,
}));
vi.mock("@/lib/tasks", () => ({
  getVisibleTasks: mocks.tasks,
  getShareableUsers: () => [], getOccurrenceStates: () => [], getOccurrenceOrders: () => [],
  getTaskCompletions: () => [], canManageAnyTask: () => false, tokyoToday: () => "2026-12-16",
}));
vi.mock("@/lib/buildings/catalog", () => ({
  getSessionBuildingNames: mocks.names,
  getSessionBuildingCatalog: mocks.catalog,
  toClientBuildingCatalog: (catalog: unknown) => catalog,
}));

it("기능이 꺼져 있으면 건물과 할 일을 읽지 않는다", async () => {
  mocks.enabled.mockReturnValueOnce(false);
  const before = [mocks.names.mock.calls.length, mocks.tasks.mock.calls.length];
  await expect(MobileTasksPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("/mobile");
  expect([mocks.names.mock.calls.length, mocks.tasks.mock.calls.length]).toEqual(before);
});

it("건물 이름이 늦어도 할 일 조회를 시작한다", async () => {
  let release!: () => void;
  mocks.names.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({}); }));
  const before = mocks.tasks.mock.calls.length;
  const page = MobileTasksPage({ searchParams: Promise.resolve({}) });
  await new Promise(resolve => setTimeout(resolve, 0));
  const started = mocks.tasks.mock.calls.length > before;
  release();
  await page;
  expect(started).toBe(true);
  expect(mocks.names).toHaveBeenCalledWith(expect.objectContaining({ organization: { id: "company" } }), "ja");
});

it("홈에서 건물 순서와 표시 이름에 같은 카탈로그를 쓴다", () => {
  const page = readFileSync("src/app/mobile/page.tsx", "utf8");
  expect(page.match(/getSessionBuildingCatalog\(session\)/g)).toHaveLength(1);
  expect(page.includes("getSessionBuildingNames(")).toBe(false);
  expect(page).toMatch(/Promise\.all\(\[[^\]]*getSessionBuildingCatalog\(session\)/);
});

it("건물 조회가 늦어도 모바일 첫 화면에서 사용자 서류 유무 확인을 시작한다", async () => {
  let release!: () => void;
  mocks.catalog.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({}); }));
  mocks.hasDocument.mockClear().mockRejectedValueOnce(new Error("offline"));
  const layout = MobileLayout({ children: null });
  await new Promise(resolve => setTimeout(resolve, 0));
  const started = mocks.hasDocument.mock.calls.slice();
  release();
  await layout;
  expect(started).toEqual([["company", "viewer"]]);
});

it("건물 이름을 기다리지 않고 분실물·수리·주문·객실을 읽는다", async () => {
  let release!: () => void;
  mocks.names.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({}); }));
  const queries = [mocks.lostItems, mocks.maintenance, mocks.orders, mocks.rooms];
  queries.forEach(query => query.mockClear());
  const page = MobileRequestsPage({ searchParams: Promise.resolve({}) });
  await new Promise(resolve => setTimeout(resolve, 0));
  const started = queries.map(query => query.mock.calls.length);
  release();
  await page;
  expect(started).toEqual([1, 1, 1, 1]);
});

it("회사 없는 세션에서 서류 조회와 요청 목록 조회를 건너뛴다", async () => {
  mocks.inCompany.mockReturnValue(false);
  mocks.hasDocument.mockClear();
  mocks.names.mockClear();
  mocks.lostItems.mockClear();
  try {
    await MobileLayout({ children: null });
    await expect(MobileRequestsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("/mobile/unavailable");
    expect(mocks.hasDocument).not.toHaveBeenCalled();
    expect(mocks.names).not.toHaveBeenCalled();
    expect(mocks.lostItems).not.toHaveBeenCalled();
  } finally {
    mocks.inCompany.mockReturnValue(true);
  }
});
