import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 활동 로그 3단계 A — 판매 캘린더 · 예약 · 손님 메시지 쪽 액션이 **결과가 정해진 뒤** 한 줄을 남기는지,
 * 그리고 글 본문 · 링크 주소 같은 값을 싣지 않는지. 설계: docs/product/57-activity-log.md §5.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const state = vi.hoisted(() => ({
  logs: [] as Array<Record<string, unknown>>,
  responses: {} as Record<string, { data: unknown; error: unknown }>,
  enabled: false,
  destinations: [{ channelKey: "OPS", locales: ["ko"] }] as Array<{ channelKey: string; locales: string[] }>,
  savedReply: { ok: true, reply: { id: "11111111-1111-4111-8111-111111111111", title: "체크인 안내", bodies: { ko: "비밀 본문", ja: "", en: "" }, sortOrder: 10, updatedAt: "2026-12-07T00:00:00.000Z" } } as Record<string, unknown>,
  deleted: { ok: true, title: "체크인 안내" } as Record<string, unknown>,
  toggledRule: { id: "22222222-2222-4222-8222-222222222222", name: "도착 전날 안내", enabled: true } as Record<string, unknown> | null,
}));

vi.mock("@/lib/activity-log", () => ({
  logActivityAfterResponse: vi.fn(async (entry: Record<string, unknown>) => {
    state.logs.push(entry);
  }),
  logActivity: vi.fn(async (entry: Record<string, unknown>) => {
    state.logs.push(entry);
    return true;
  }),
}));

const session = {
  capabilities: ["automation.manage", "ops_admin.access", "guest_messages.manage", "room_links.access"],
  organization: { id: "org-1" },
  user: { id: "user-1", name: "김담당" },
};
vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: async () => ({ ok: true, session }),
  requireAdminSession: async () => session,
}));
vi.mock("@/lib/ops-admin", () => ({ canAccessOpsAdmin: () => true, canViewOpsCalendar: () => true, canAccessRoomLinks: () => true }));
vi.mock("@/lib/room-links", () => ({
  loadBeds24RoomLinkNames: async () => new Map(),
  loadRoomLinkCanonicalBuildings: async () => new Set<string>(),
}));
vi.mock("@/lib/automation/channels", () => ({ listAutomationChannels: async () => [{ key: "OPS", last4: "abcd", valid: true }] }));
vi.mock("@/lib/automation/data", () => ({
  loadAutomationBuildings: async () => [],
  loadAssignees: vi.fn(),
  loadAssigneesForModel: vi.fn(),
  loadCleaningListModel: vi.fn(),
  loadCleaningRoomOptions: vi.fn(),
  loadDestinations: async () => ({ cleaning_list: state.destinations, daily_report: [], same_day_booking: [], cancellation: [] }),
  loadJobs: async () => ({
    cleaning_list: {
      enabled: state.enabled,
      lastDoneOn: null,
      nextWakeAt: null,
      retryUntil: "10:00",
      sendTime: "08:00",
      settings: { channels: [], excludedProperties: [], resend: { debounceMinutes: 10, enabled: false, maxPerDay: 3, until: "18:00" } },
      stored: true,
      updatedAt: "2026-12-03T00:00:00.000Z",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    },
  }),
  loadPropertyLabeler: vi.fn(),
  withLocalizedCodes: vi.fn(),
}));
vi.mock("@/lib/automation/runner", () => ({ buildPreview: vi.fn(), sendJobNow: vi.fn() }));
vi.mock("@/lib/cleaning-assign/extra-room", () => ({ checkAddExtraRoom: vi.fn(), removeExtraRoom: vi.fn() }));
vi.mock("@/actions/cleaning-assign-guards", () => ({ changed: vi.fn() }));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({
  createSavedReply: async () => state.savedReply,
  updateSavedReply: async () => state.savedReply,
  deleteSavedReply: async () => state.deleted,
  reorderSavedReplies: async () => true,
  setResolvedSavedReply: async () => ({ ok: true }),
}));
vi.mock("@/lib/guest-messages/auto-rules-server", () => ({
  createAutoRule: vi.fn(),
  deleteAutoRule: async () => "ok",
  loadAutoRuleSummaries: vi.fn(),
  loadAutoRunsByIds: vi.fn(),
  loadUpcomingAutoRuns: vi.fn(),
  previewAutoRule: vi.fn(),
  setAutoRuleEnabled: async () => state.toggledRule,
  setAutoRunPaused: async () => "ok",
  updateAutoRule: vi.fn(),
}));
vi.mock("@/lib/guest-messages/auto-scheduler", () => ({ runAutoMessagePlanner: async () => undefined }));

/** 표 · 동작별로 답을 고르는 가짜 클라이언트 — `표:동작(:single)` 키, 없으면 빈 성공. */
vi.mock("@/lib/supabase/service", () => {
  const chain = (table: string) => {
    let op = "select";
    let single = false;
    const node: Record<string, unknown> = {};
    for (const method of ["update", "upsert", "insert", "delete"]) {
      node[method] = () => {
        op = method;
        return node;
      };
    }
    for (const method of ["eq", "in", "select", "is", "order", "limit"]) node[method] = () => node;
    for (const method of ["maybeSingle", "single"]) {
      node[method] = () => {
        single = true;
        return node;
      };
    }
    node.then = (resolve: (value: unknown) => void) =>
      resolve(state.responses[`${table}:${op}${single ? ":single" : ""}`] ?? { data: single ? null : [], error: null });
    return node;
  };
  return { getSupabaseServiceClient: () => ({ from: chain, rpc: async () => ({ data: null, error: null }) }) };
});

import { setAutomationEnabled } from "@/actions/ops-automation";
import { deleteSavedReplyAction, saveGuestMessageSettings, saveSavedReplyAction } from "@/app/admin/messages/actions";
import { deleteAutoRuleAction, toggleAutoRuleAction } from "@/app/admin/messages/auto-actions";
import { renameManualBuilding } from "@/app/admin/ops/room-links/actions";
import { saveBuildingListingLinkFor } from "@/lib/room-links-write";

const BUILDING_ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  state.logs = [];
  state.responses = {};
  state.enabled = false;
  state.toggledRule = { id: "22222222-2222-4222-8222-222222222222", name: "도착 전날 안내", enabled: true };
});

describe("자동 보내기 켜기/끄기", () => {
  it("실제로 바뀌었을 때만 enabled 전 → 후 한 줄(세션의 회사 · 사람)", async () => {
    state.responses["automation_jobs:update"] = { data: [{ job_key: "cleaning_list" }], error: null };
    expect((await setAutomationEnabled("cleaning_list", true)).ok).toBe(true);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({
      organizationId: "org-1",
      actorUserId: "user-1",
      feature: "settings",
      action: "automation.toggle",
      targetType: "automation_cleaning_list",
      changes: [{ field: "enabled", before: false, after: true }],
    });
  });
  it("저장 실패면 남기지 않는다", async () => {
    state.responses["automation_jobs:update"] = { data: null, error: { code: "XX000" } };
    expect((await setAutomationEnabled("cleaning_list", true)).ok).toBe(false);
    expect(state.logs).toHaveLength(0);
  });
});

describe("정해 둔 문구 · 설정", () => {
  it("만들기 — 제목만, 본문은 싣지 않는다", async () => {
    const result = await saveSavedReplyAction({ title: "체크인 안내", bodies: { ko: "비밀 본문", ja: "", en: "" } });
    expect(result.ok).toBe(true);
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({ feature: "guest_messages", action: "saved_reply.create", targetType: "saved_reply", targetLabel: "체크인 안내" });
    expect(JSON.stringify(state.logs[0])).not.toContain("비밀 본문");
  });
  it("지우기 — 지운 줄의 제목으로", async () => {
    expect((await deleteSavedReplyAction("11111111-1111-4111-8111-111111111111")).ok).toBe(true);
    expect(state.logs[0]).toMatchObject({ action: "saved_reply.delete", targetLabel: "체크인 안내" });
  });
  it("설정 저장 — 크레딧 · 멈춤 기준의 새 값", async () => {
    expect((await saveGuestMessageSettings({ creditReserve: 100, stallHours: 6 })).ok).toBe(true);
    expect(state.logs[0]).toMatchObject({
      action: "guest_message_settings.save",
      changes: [
        { field: "credit_reserve", after: 100 },
        { field: "stall_hours", after: 6 },
      ],
    });
  });
});

describe("자동 안내 규칙", () => {
  it("켜기 — 규칙 이름 · enabled 전 → 후", async () => {
    expect((await toggleAutoRuleAction("22222222-2222-4222-8222-222222222222", true)).ok).toBe(true);
    expect(state.logs[0]).toMatchObject({
      action: "auto_rule.toggle",
      targetLabel: "도착 전날 안내",
      changes: [{ field: "enabled", before: false, after: true }],
    });
  });
  it("없는 규칙이면 남기지 않는다", async () => {
    state.toggledRule = null;
    expect((await toggleAutoRuleAction("22222222-2222-4222-8222-222222222222", true)).ok).toBe(false);
    expect(state.logs).toHaveLength(0);
  });
  it("지우기", async () => {
    expect((await deleteAutoRuleAction("22222222-2222-4222-8222-222222222222")).ok).toBe(true);
    expect(state.logs[0]).toMatchObject({ action: "auto_rule.delete", targetType: "auto_rule" });
  });
});

describe("룸 링크", () => {
  it("직접 추가 건물 이름 바꾸기 — 전 → 후, 같은 이름이면 남기지 않는다", async () => {
    state.responses["room_link_buildings:select:single"] = { data: { id: BUILDING_ID, name: "옛 건물" }, error: null };
    expect((await renameManualBuilding({ id: BUILDING_ID, name: "새 건물" })).ok).toBe(true);
    expect(state.logs[0]).toMatchObject({
      feature: "sales_calendar",
      action: "room_link.building_rename",
      targetType: "room_link_building",
      changes: [{ field: "name", before: "옛 건물", after: "새 건물" }],
      metadata: { building_name: "새 건물" },
    });
    state.logs = [];
    expect((await renameManualBuilding({ id: BUILDING_ID, name: "옛 건물" })).ok).toBe(true);
    expect(state.logs).toHaveLength(0);
  });
  it("건물 링크 저장 — 링크 주소는 싣지 않고 「바뀜」만", async () => {
    state.responses["room_link_buildings:select:single"] = { data: { id: BUILDING_ID, name: "새 건물" }, error: null };
    const result = await saveBuildingListingLinkFor(session as never, {
      building: "",
      manualBuildingId: BUILDING_ID,
      channel: "booking",
      host: "https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/home.html?hotel_id=1234567",
      guest: "",
      memo: "",
      expectedUpdatedAt: null,
    });
    expect(result.ok).toBe(true);
    expect(state.logs[0]).toMatchObject({
      action: "room_link.save",
      targetType: "building_listing_link",
      changes: [{ field: "link", before: null, after: null }],
      metadata: { channel: "booking", building_name: "새 건물" },
    });
    expect(JSON.stringify(state.logs[0])).not.toContain("booking.com");
  });
});
