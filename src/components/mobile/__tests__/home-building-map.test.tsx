import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TEST_BUILDING_CATALOG as catalog } from "@/lib/__tests__/fixtures/building-catalog";
import type { AppSession } from "@/lib/session";
import { HomeBuildingMap } from "../home-building-map";

const calls = vi.hoisted(() => ({ source: vi.fn(), cleaning: vi.fn(), build: vi.fn() }));
vi.mock("@/lib/admin-building-map", () => ({
  fetchBuildingMapSource: calls.source, buildDashboardBuildingMap: calls.build,
}));
vi.mock("@/lib/cleaning", () => ({
  getCleaningOperatingDateKey: () => "2026-12-18", getCleaningSessionsForDate: calls.cleaning,
}));
vi.mock("@/components/admin/dashboard-building-map", () => ({
  DashboardBuildingMap: ({ mobile }: { mobile: boolean }) => <div data-mobile={mobile} />,
}));

const session: AppSession = {
  supportMode: null, organization: { id: "org-test", name: "Test" }, capabilities: ["admin_web.access"], user: { preferredLanguage: "ko" } as AppSession["user"],
};
const props = { session, catalog, buildingLabels: {} };
beforeEach(() => vi.clearAllMocks());

it("권한, 소속 회사, 활성 건물를 확인하기 전에는 예약과 배정을 읽지 않는다", async () => {
  await expect(HomeBuildingMap({ ...props, session: { ...session, capabilities: [] } })).resolves.toBeNull();
  await expect(HomeBuildingMap({ ...props, session: { ...session, organization: { ...session.organization, id: "" } } })).resolves.toBeNull();
  await expect(HomeBuildingMap({ ...props, catalog: { ...catalog, list: [], all: [] } })).resolves.toBeNull();
  expect(calls.source).not.toHaveBeenCalled();
  expect(calls.cleaning).not.toHaveBeenCalled();
});

it("동일 세션과 영업일을 사용하고 모바일 경로로 표시한다", async () => {
  const property = catalog.list.find(b => b.location)?.canonicalName;
  calls.build.mockReturnValueOnce({ buildings: [{ property }], feed: [] });
  const card = await HomeBuildingMap({ ...props, catalog: { ...catalog, all: catalog.all.map(b => ({ ...b, location: null })) } });
  expect(calls.source).toHaveBeenCalledWith(session, "2026-12-18");
  expect(calls.cleaning).toHaveBeenCalledWith(session, "2026-12-18");
  expect(renderToStaticMarkup(card)).toContain('data-mobile="true"');
});

it("표시할 건물이 없거나 조회에 실패하면 카드만 숨긴다", async () => {
  calls.build.mockReturnValueOnce({ buildings: [], feed: [] });
  await expect(HomeBuildingMap(props)).resolves.toBeNull();
  calls.source.mockRejectedValueOnce(new Error("offline"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(HomeBuildingMap(props)).resolves.toBeNull();
  } finally {
    warn.mockRestore();
  }
});
