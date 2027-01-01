import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

/**
 * 모바일 고장 신고 처리(`updateMaintenanceHandling`) — 본체를 `maintenance-handling-ops.ts` 로 옮기기 전에
 * 웹 액션의 겉모습(결과 · 쓰는 칸 · 활동 로그 · 알림 예약 · 다시 그리기)을 고정한다(2027-01-02, planning/23a §7-30).
 * 옮긴 뒤에도 이 시험은 **그대로** 통과해야 한다. 실제 DB 는 부르지 않는다(가짜 Supabase).
 */

const ORG = "org-1";
const USER = "11111111-1111-4111-8111-111111111111";
const REPORT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const READ_AT = "2026-11-10T01:00:00.000Z";

const state = vi.hoisted(() => ({
  can: true,
  session: true,
  logs: [] as Record<string, unknown>[],
  urgentClose: [] as unknown[],
  resolved: [] as unknown[],
  revalidated: [] as string[],
  order: [] as string[],
  ownUrl: true,
}));

let fake = createFakeSupabase({});
let beforeUpdate: (() => void) | null = null;

function client() {
  return {
    ...fake.client,
    from(table: string) {
      const builder = fake.client.from(table) as unknown as Record<string, (...args: unknown[]) => unknown>;
      const originalUpdate = builder.update;
      builder.update = (value: unknown) => {
        const hook = beforeUpdate;
        beforeUpdate = null;
        hook?.();
        // 가짜 표는 읽은 행을 참조로 돌려준다 — 쓰기 전에 새 객체로 갈아 끼워, 코드가 들고 있는 「읽은 행」이 쓰기로 바뀌지 않게 한다(실제 DB 와 같게).
        if (fake.tables.maintenance_reports?.[0]) replaceRow({});
        return originalUpdate(value);
      };
      return builder;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void state.revalidated.push(path) }));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => client(),
  getSessionSupabaseClient: async () => client(),
}));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () =>
    state.session ? { capabilities: [], organization: { id: ORG }, user: { id: USER, name: "처리자", role: "field_manager" } } : null,
}));
vi.mock("@/lib/maintenance-access", () => ({ canHandleMaintenance: async () => state.can }));
vi.mock("@/lib/storage-url-guard", () => ({ isOwnStoragePublicUrl: () => state.ownUrl }));
vi.mock("@/lib/activity-log", () => ({
  logActivityAfterResponse: async (entry: Record<string, unknown>) => {
    state.order.push("log");
    state.logs.push(entry);
  },
}));
vi.mock("@/lib/notifications/maintenance-urgent", () => ({
  scheduleMaintenanceUrgentClose: (input: unknown) => void state.urgentClose.push(input),
}));
vi.mock("@/lib/notifications/sources/maintenance-resolved", () => ({
  maintenanceBecameResolved: (before: string, after: string) => before !== "closed" && after === "closed",
  scheduleMaintenanceResolved: (input: unknown) => {
    state.order.push("resolved");
    state.resolved.push(input);
  },
}));

const { updateMaintenanceHandling } = await import("@/app/mobile/requests/maintenance/actions");

function row(patch: Record<string, unknown> = {}) {
  return {
    completed_at: null,
    completed_by: null,
    completed_by_admin: false,
    id: REPORT,
    issue_title: "에어컨 고장",
    organization_id: ORG,
    resolution_image_urls: ["earlier"],
    resolution_memo: null,
    status: "open",
    updated_at: READ_AT,
    ...patch,
  };
}

function replaceRow(patch: Record<string, unknown>) {
  fake.tables.maintenance_reports[0] = { ...fake.tables.maintenance_reports[0], ...patch };
}

const input = { memo: " 고침 ", reportId: REPORT, resolutionImageUrls: ["new-1"], status: "closed" as const };

beforeEach(() => {
  beforeUpdate = null;
  Object.assign(state, { can: true, session: true, ownUrl: true });
  for (const list of [state.logs, state.urgentClose, state.resolved, state.revalidated, state.order]) list.length = 0;
  fake = createFakeSupabase({ maintenance_reports: [row()] });
});

describe("모바일 고장 처리 — 저장", () => {
  it("완료로 바꾸면 메모 · 사진(이어 붙이기) · 완료 시각 · 처리자를 쓰고 로그 → 알림 순으로 남긴다", async () => {
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: true });
    const saved = fake.tables.maintenance_reports[0];
    expect(saved.status).toBe("closed");
    expect(saved.resolution_memo).toBe("고침");
    expect(saved.resolution_image_urls).toEqual(["earlier", "new-1"]);
    expect(saved.completed_by).toBe(USER);
    expect(saved.completed_by_admin).toBe(false);
    expect(typeof saved.completed_at).toBe("string");

    expect(state.urgentClose).toEqual([{ organizationId: ORG, maintenanceId: REPORT }]);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({
      organizationId: ORG,
      actorUserId: USER,
      actorName: "처리자",
      feature: "maintenance",
      action: "maintenance.handle",
      targetType: "maintenance_reports",
      targetId: REPORT,
      targetLabel: "에어컨 고장",
      changes: [{ field: "status", before: "open", after: "closed" }],
      metadata: { photos_added: 1 },
    });
    expect(state.resolved).toEqual([{ organizationId: ORG, maintenanceId: REPORT, actorUserId: USER }]);
    expect(state.order).toEqual(["log", "resolved"]);
    expect(state.revalidated).toEqual([`/mobile/requests/maintenance/${REPORT}`, "/mobile/requests", "/admin/maintenance"]);
  });

  it("상태는 그대로 두고 메모만 고치면 급한 알림 · 완료 알림을 건드리지 않고 완료 칸도 쓰지 않는다", async () => {
    expect(await updateMaintenanceHandling({ ...input, resolutionImageUrls: [], status: "open" })).toEqual({ ok: true });
    const saved = fake.tables.maintenance_reports[0];
    expect(saved.completed_at).toBeNull();
    expect(saved.resolution_image_urls).toEqual(["earlier"]);
    expect(state.urgentClose).toEqual([]);
    expect(state.resolved).toEqual([]);
    expect(state.logs[0]).toMatchObject({ changes: [], metadata: { photos_added: 0 } });
  });

  it("끝난 건을 다시 열면 완료 시각 · 처리자를 지운다", async () => {
    fake = createFakeSupabase({ maintenance_reports: [row({ status: "closed", completed_at: READ_AT, completed_by: "someone" })] });
    expect(await updateMaintenanceHandling({ ...input, resolutionImageUrls: [], status: "open" })).toEqual({ ok: true });
    expect(fake.tables.maintenance_reports[0].completed_at).toBeNull();
    expect(fake.tables.maintenance_reports[0].completed_by).toBeNull();
  });
});

describe("모바일 고장 처리 — 거절", () => {
  it("로그인 안 했거나 권한 키가 없으면 forbidden, 아무것도 쓰지 않는다", async () => {
    state.session = false;
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: false, error: "forbidden" });
    state.session = true;
    state.can = false;
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: false, error: "forbidden" });
    expect(fake.tables.maintenance_reports[0].status).toBe("open");
    expect(state.logs).toEqual([]);
  });

  it("id · 상태 · 사진 주소가 이상하면 invalid", async () => {
    expect(await updateMaintenanceHandling({ ...input, reportId: "x" })).toEqual({ ok: false, error: "invalid" });
    expect(await updateMaintenanceHandling({ ...input, status: "nope" as never })).toEqual({ ok: false, error: "invalid" });
    expect(await updateMaintenanceHandling({ ...input, resolutionImageUrls: ["1", "2", "3", "4", "5", "6"] })).toEqual({ ok: false, error: "invalid" });
    state.ownUrl = false;
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: false, error: "invalid" });
  });

  it("다른 회사 신고는 not_found", async () => {
    replaceRow({ organization_id: "org-2" });
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: false, error: "not_found" });
    expect(fake.tables.maintenance_reports[0].status).toBe("open");
  });

  it("합친 사진이 5장을 넘으면 too_many_photos", async () => {
    replaceRow({ resolution_image_urls: ["a", "b", "c", "d", "e"] });
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: false, error: "too_many_photos" });
  });

  it("화면에서 본 상태와 다르면 conflict", async () => {
    expect(await updateMaintenanceHandling({ ...input, expectedStatus: "in_progress" as never })).toEqual({ ok: false, error: "conflict" });
  });

  it("읽은 뒤 다른 사람이 사진을 올렸으면 덮어쓰지 않고 conflict, 로그 · 알림 없음", async () => {
    beforeUpdate = () => replaceRow({ resolution_image_urls: ["earlier", "other"], updated_at: "2026-11-10T01:00:05.000Z" });
    expect(await updateMaintenanceHandling(input)).toEqual({ ok: false, error: "conflict" });
    expect(fake.tables.maintenance_reports[0].resolution_image_urls).toEqual(["earlier", "other"]);
    expect(state.logs).toEqual([]);
    expect(state.resolved).toEqual([]);
  });
});
