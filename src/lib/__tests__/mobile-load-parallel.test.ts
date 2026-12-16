import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import MobileTasksPage from "@/app/mobile/tasks/page";

const mocks = vi.hoisted(() => ({
  names: vi.fn(async () => ({})),
  tasks: vi.fn(async () => []),
  enabled: vi.fn(() => true),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(to); } }));
vi.mock("@/components/tasks/tasks-workspace", () => ({ TasksWorkspace: () => null }));
vi.mock("@/components/shell/mobile-shell", () => ({ MobileShell: () => null }));
vi.mock("@/components/shell/split-list", () => ({ SplitList: () => null }));
vi.mock("@/components/shared/live-refresh", () => ({ LiveRefresh: () => null }));
vi.mock("@/lib/live-sources", () => ({ taskLiveSources: () => [] }));
vi.mock("@/lib/field-activity", () => ({ getFieldActivities: () => [] }));
vi.mock("@/lib/i18n", () => ({ getDictionary: () => ({ tasks: {} }) }));
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: () => ({}) }));
vi.mock("@/lib/onboarding", () => ({ getOnboardingState: () => ({ status: "ready" }) }));
vi.mock("@/lib/projects", () => ({ getVisibleProjects: () => [] }));
vi.mock("@/config/features", () => ({ sessionHasFeature: mocks.enabled }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: () => ({ organization: { id: "company" }, user: { id: "viewer", preferredLanguage: "ja" } }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/tasks", () => ({
  getVisibleTasks: mocks.tasks,
  getShareableUsers: () => [], getOccurrenceStates: () => [], getOccurrenceOrders: () => [],
  getTaskCompletions: () => [], canManageAnyTask: () => false, tokyoToday: () => "2026-12-16",
}));
vi.mock("@/lib/buildings/catalog", () => ({ getSessionBuildingNames: mocks.names }));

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
