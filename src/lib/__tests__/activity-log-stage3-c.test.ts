import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * 활동 로그 3단계 C — 할 일 · 청소 · 체크인 · 리넨(docs/product/57 §7).
 * 기록 쓰기(`@/lib/activity-log`)는 가짜로 바꿔 「무엇을 남기나」만 본다 — 개인 할 일 제외 · 일괄은 한 줄 · 민감 값 없음.
 */
const state = vi.hoisted(() => ({
  logged: [] as Record<string, unknown>[],
  session: null as null | { organization: { id: string }; user: { id: string }; capabilities: string[] },
  checkin: null as unknown,
  publicDb: null as unknown,
  cleaningDb: null as unknown,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity-log", () => ({
  logActivityAfterResponse: vi.fn(async (entry: Record<string, unknown>) => {
    state.logged.push(entry);
  }),
  logActivity: vi.fn(async (entry: Record<string, unknown>) => {
    state.logged.push(entry);
    return true;
  }),
}));
vi.mock("@/lib/session", () => ({
  hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id !== "platform",
}));
vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: vi.fn(async () => (state.session ? { ok: true, session: state.session } : { ok: false, status: 401 })),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    schema: () => state.checkin,
    from: (table: string) => (state.publicDb as { from: (t: string) => unknown }).from(table),
  }),
}));

vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => state.cleaningDb }));
vi.mock("@/lib/cleaning-assign/live", () => ({ signalCleaningAssignChange: async () => {} }));
vi.mock("@/lib/cleaning", async (load) => ({
  ...(await load<typeof import("@/lib/cleaning")>()),
  canAccessMobileCleaning: () => true,
  getCleaningOperatingDateKey: () => "2026-12-07",
}));

import { markCheckinStayVerified } from "@/actions/checkin/stays";
import { renameCheckinDevice, issueCheckinEnrollmentCode } from "@/actions/checkin/devices";
import { saveCheckinPropertySettings, setCheckinStaffCallEnabled } from "@/actions/checkin/settings";
import { completeSessionCore } from "@/lib/cleaning-session-ops";
import { logTaskActivity, logTaskBulkActivity, taskEditChanges, type TaskEditSnapshot } from "@/lib/task-activity";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(900);
const USER = uuid(800);
const STAY = uuid(1);
const DEVICE = uuid(31);
const actor = { organization: { id: ORG }, user: { id: USER, name: "담당자" } };

function seed() {
  state.checkin = createFakeSupabase({
    stays: [{ id: STAY, organization_id: ORG, property_key: "arakicho_a", status: "checked_in", verified_at: null, lead_name: "LUCAS MOREAU", checkin_code: "482913" }],
    audit_log: [],
    enrollment_codes: [],
    property_settings: [],
    devices: [{ id: DEVICE, organization_id: ORG, property_key: "arakicho_a", name: "로비", token_hash: "hash", registered_at: "t", last_seen_at: null, revoked_at: null }],
  }).client;
  state.publicDb = createFakeSupabase({ profiles: [{ id: USER, name: "담당자" }] }).client;
}

beforeEach(() => {
  state.logged = [];
  state.session = { organization: { id: ORG }, user: { id: USER }, capabilities: ["checkin.view", "checkin.documents", "checkin.manage"] };
  seed();
});

const base: TaskEditSnapshot = {
  title: "수건 채우기",
  dueAt: null,
  scheduledDate: "2026-12-07",
  timeLabel: null,
  priority: "normal",
  recurrenceRule: null,
  description: "본문",
  tags: ["a"],
  imageCount: 1,
};

describe("할 일 — 바뀐 칸", () => {
  it("값을 그릴 수 있는 칸만 changes, 본문 · 태그 · 반복은 이름만", () => {
    const result = taskEditChanges(base, {
      title: "수건 채우기 2",
      scheduledDate: "2026-12-08",
      priority: "urgent",
      imageCount: 3,
      description: "다른 본문",
      tags: ["a", "b"],
      recurrenceRule: "FREQ=DAILY",
    });
    expect(result.changes).toEqual([
      { field: "title", before: "수건 채우기", after: "수건 채우기 2" },
      { field: "due_date", before: "2026-12-07", after: "2026-12-08" },
      { field: "priority", before: "normal", after: "urgent" },
      { field: "photos", before: 1, after: 3 },
    ]);
    expect(result.fieldsChanged).toEqual(["repeat", "description", "tags"]);
    expect(JSON.stringify(result)).not.toContain("다른 본문");
  });

  it("건드리지 않은 칸 · 같은 값은 비어 있다", () => {
    expect(taskEditChanges(base, { title: base.title, priority: "normal" })).toEqual({ changes: [], fieldsChanged: [] });
  });

  it("마감 시각(dueAt)은 도쿄 날짜로 비교한다", () => {
    const result = taskEditChanges({ ...base, scheduledDate: null, dueAt: "2026-12-07T14:59:00Z" }, { dueAt: "2026-12-07T15:00:00Z" });
    expect(result.changes).toEqual([{ field: "due_date", before: "2026-12-07", after: "2026-12-08" }]);
  });
});

describe("할 일 — 기록", () => {
  it("개인 할 일(공유 안 함 · 프로젝트 없음)은 남기지 않는다", async () => {
    await logTaskActivity(actor, { id: uuid(1), title: "내 일", isShared: false, projectId: null }, "task.update");
    expect(state.logged).toEqual([]);
  });

  it("공유 해제처럼 바뀌기 전 상태로 판정할 수 있다", async () => {
    await logTaskActivity(actor, { id: uuid(1), title: "같이", isShared: false, projectId: null }, "task.participants", { auditable: true });
    expect(state.logged).toHaveLength(1);
  });

  it("일괄은 한 줄 + 묶음 키, 개인 할 일은 빠진다", async () => {
    await logTaskBulkActivity(
      actor,
      [
        { id: uuid(1), title: "A", isShared: true, projectId: null },
        { id: uuid(2), title: "B", isShared: false, projectId: uuid(70) },
        { id: uuid(3), title: "비밀", isShared: false, projectId: null },
      ],
      "task.delete",
      { groupKey: "bulk-1" },
    );
    expect(state.logged).toHaveLength(1);
    expect(state.logged[0]).toMatchObject({
      feature: "tasks",
      action: "task.delete",
      groupKey: "bulk-1",
      metadata: { count: 2, task_ids: [uuid(1), uuid(2)] },
    });
    expect(JSON.stringify(state.logged[0])).not.toContain("비밀");
  });
});

describe("체크인 — 민감 값 없이", () => {
  it("확인함 — 건물만, 손님 이름 · 코드 없음", async () => {
    expect(await markCheckinStayVerified(STAY)).toMatchObject({ ok: true, already: false });
    expect(state.logged).toHaveLength(1);
    expect(state.logged[0]).toMatchObject({
      organizationId: ORG,
      actorUserId: USER,
      feature: "checkin",
      action: "checkin.stay_verified",
      targetType: "checkin_stay",
      targetId: STAY,
      targetLabel: "아라키초A",
    });
    const text = JSON.stringify(state.logged[0]);
    expect(text).not.toContain("LUCAS");
    expect(text).not.toContain("482913");
  });

  it("이미 확인된 건은 다시 남기지 않는다", async () => {
    await markCheckinStayVerified(STAY);
    state.logged = [];
    await markCheckinStayVerified(STAY);
    expect(state.logged).toEqual([]);
  });

  it("설정 저장 — 바뀐 칸 이름만, PIN 값 · 약관 글은 없다", async () => {
    const result = await saveCheckinPropertySettings({
      propertyKey: "arakicho_a",
      expectedUpdatedAt: null,
      languages: ["ja", "en"],
      welcomeText: { ja: "ようこそ" },
      termsText: { ko: "비밀 약관 글" },
      requiredFields: [],
      videoSecondsPerGuest: 5,
      supportContacts: { phone: "+81-3-0000-0000" },
      idleSecondsInput: 240,
      idleSecondsDone: 30,
      verificationMethod: "video",
      mrzAutofill: true,
      staffPin: "739104",
    });
    expect(result.ok).toBe(true);
    expect(state.logged).toHaveLength(1);
    const entry = state.logged[0] as { action: string; metadata: { changed: string[]; created: boolean } };
    expect(entry.action).toBe("checkin.settings_update");
    expect(entry.metadata.changed).toContain("staff_pin");
    expect(entry.metadata.created).toBe(true);
    const text = JSON.stringify(entry);
    expect(text).not.toContain("739104");
    expect(text).not.toContain("비밀 약관 글");
    expect(text).not.toContain("+81-3-0000-0000");
  });

  it("직원 통화 켜기 — 켜짐 전 · 후", async () => {
    expect(await setCheckinStaffCallEnabled("arakicho_a", true)).toEqual({ ok: true, enabled: true });
    expect(state.logged[0]).toMatchObject({ action: "checkin.staff_call_setting", changes: [{ field: "enabled", before: false, after: true }] });
  });

  it("등록 코드 발급 — 코드 값은 남기지 않는다", async () => {
    const result = await issueCheckinEnrollmentCode({ propertyKey: "arakicho_a", deviceName: "로비 2" });
    expect(result.ok).toBe(true);
    const code = result.ok ? result.code : "";
    expect(state.logged).toHaveLength(1);
    expect(state.logged[0]).toMatchObject({ action: "checkin.device_code_issue", targetLabel: "로비 2" });
    if (code) expect(JSON.stringify(state.logged[0])).not.toContain(code);
  });

  it("기기 이름 바꾸기 — 다른 회사 기기는 not_found, 기록 없음", async () => {
    state.session = { organization: { id: uuid(901) }, user: { id: USER }, capabilities: ["checkin.manage"] };
    expect(await renameCheckinDevice({ deviceId: DEVICE, name: "새 이름" })).toEqual({ ok: false, errorKey: "not_found" });
    expect(state.logged).toEqual([]);
  });
});

describe("청소 끝내기 — 메모는 있는지만", () => {
  it("끝낸 뒤 한 줄, 메모 본문은 없다", async () => {
    const SESSION = uuid(500);
    state.cleaningDb = createFakeSupabase({
      cleaning_sessions: [
        {
          id: SESSION,
          organization_id: ORG,
          staff_user_id: USER,
          status: "in_progress",
          cleaning_date: "2026-12-07",
          started_at: new Date(Date.now() - 60_000).toISOString(),
          room_label: "아라키초A 101",
          duration_seconds: 60,
        },
      ],
    }).client;
    const result = await completeSessionCore(
      { organization: { id: ORG }, user: { id: USER, name: "담당자", role: "field_staff" } } as unknown as Parameters<typeof completeSessionCore>[0],
      state.cleaningDb as never,
      SESSION,
      "욕실 거울 깨짐",
    );
    expect(result.ok).toBe(true);
    expect(state.logged).toHaveLength(1);
    expect(state.logged[0]).toMatchObject({
      feature: "cleaning",
      action: "cleaning.complete",
      targetType: "cleaning_session",
      targetId: SESSION,
      targetLabel: "아라키초A 101",
      metadata: { room: "아라키초A 101", date: "2026-12-07", has_note: true },
    });
    expect(JSON.stringify(state.logged[0])).not.toContain("거울");
  });
});
