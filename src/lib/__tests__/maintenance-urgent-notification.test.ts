// ★ 급한 수리 알림(N2) — 엔진 입력(카탈로그 키 · 건물 범위 · 개인 정보 없는 payload · 사건 키)과 닫기.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  enqueued: [] as unknown[],
  closed: [] as unknown[],
}));

vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: async (_service: unknown, input: unknown) => {
    state.enqueued.push(input);
    return { status: "queued" };
  },
  closeNotificationIncident: async (_service: unknown, input: unknown) => {
    state.closed.push(input);
    return true;
  },
}));
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: async () => ({
    lookup: (label: string) => (label === "건물A" ? { id: "b-1" } : null),
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import { catalogEntry } from "@/lib/notifications/catalog";
import { closeMaintenanceUrgentIncident, notifyMaintenanceUrgent } from "@/lib/notifications/maintenance-urgent";

beforeEach(() => {
  state.enqueued = [];
  state.closed = [];
});

describe("급한 수리 알림", () => {
  it("카탈로그 줄이 저장할 종류를 갖는다(N1 의 no_storage 해소)", () => {
    expect(catalogEntry("maintenance.urgent")?.legacyType).toBe("maintenance_urgent");
  });

  it("건물 id 로 범위를 걸고, payload 에는 건물 · 방만 싣는다", async () => {
    await notifyMaintenanceUrgent({} as never, {
      organizationId: "org-1",
      maintenanceId: "m-1",
      actorUserId: "u-1",
      propertyName: "건물A",
      roomLabel: "201",
      isBuildingOnly: false,
    });
    expect(state.enqueued).toEqual([
      {
        organizationId: "org-1",
        eventKey: "maintenance.urgent",
        actorUserId: "u-1",
        buildingId: "b-1",
        href: "/mobile/requests/maintenance/m-1",
        sourceType: "maintenance_report",
        sourceId: "m-1",
        dedupeKey: "maintenance_urgent:m-1",
        payload: { maintenanceId: "m-1", buildingName: "건물A", roomLabel: "201", isBuildingOnly: false },
      },
    ]);
  });

  it("모르는 건물이면 범위 없이(모든 담당자)", async () => {
    await notifyMaintenanceUrgent({} as never, {
      organizationId: "org-1",
      maintenanceId: "m-2",
      actorUserId: "u-1",
      propertyName: "없는 건물",
      roomLabel: "-",
      isBuildingOnly: true,
    });
    expect((state.enqueued[0] as { buildingId: unknown }).buildingId).toBeNull();
  });

  it("닫기는 같은 회사 · 같은 원본의 사건 키로", async () => {
    await closeMaintenanceUrgentIncident({} as never, { organizationId: "org-1", maintenanceId: "m-1" });
    expect(state.closed).toEqual([{ organizationId: "org-1", eventKey: "maintenance.urgent", sourceId: "m-1" }]);
  });
});
