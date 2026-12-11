// N1 — 예전 16종 알림도 새 카탈로그 키를 같이 담는다(`payload.eventKey`, 24a §6). `payload.event` 는 그대로 둔다(화면이 읽음).
// 버그 신고 알림은 공용 엔진(enqueueNotification)으로 — 받는 사람 판정 한 곳(운영자 · 정지 멤버 뺌).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ enqueued: [] as Record<string, unknown>[], result: null as Record<string, unknown> | null }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ marker: "service" }) }));
vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: async (_s: unknown, input: Record<string, unknown>) => {
    state.enqueued.push(input);
    return state.result ?? { status: "queued", created: 1, failed: 0, pushQueued: 0, pushFailed: 0, plan: {}, incidentKey: null };
  },
}));

import { createNotification, notifyBugReportCreated } from "@/lib/notifications/create";

function fakeInsert() {
  const inserted: Record<string, unknown>[] = [];
  const client = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { select: () => ({ single: async () => ({ data: { id: "n-1" }, error: null }) }) };
      },
    }),
  } as never;
  return { inserted, client };
}

const base = {
  organizationId: "org-1",
  recipientUserId: "u-1",
  href: "/mobile/attendance",
  sourceType: "attendance",
  sourceId: "s-1",
  dedupeKey: "k",
};

beforeEach(() => {
  state.enqueued = [];
});

describe("createNotification — 쓰기 실패", () => {
  it("DB 오류(중복 아님)는 failed: true — 이미 보낸 것(중복)과 구분, 로그엔 종류 · 오류 코드만", async () => {
    const client = {
      from: () => ({
        insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "22P02", message: "invalid input u-1" } }) }) }),
      }),
    } as never;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await createNotification(client, { ...base, dedupeKey: "attendance_open_reminder:u-1:2026-12-11", type: "attendance_activity", payload: {} });
    const logged = errors.mock.calls.map((c) => JSON.stringify(c)).join("\n");
    errors.mockRestore();
    expect(r).toEqual({ created: false, id: null, failed: true });
    expect(logged).toContain("22P02");
    expect(logged).not.toContain("u-1");
  });

  it("중복(23505)은 failed 아님", async () => {
    const client = {
      from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "23505", message: "dup" } }) }) }) }),
    } as never;
    expect(await createNotification(client, { ...base, type: "attendance_activity", payload: {} })).toEqual({ created: false, id: null, failed: false });
  });
});

describe("createNotification — payload.eventKey", () => {
  it("예전 종류 + event 로 새 키를 붙이고 event 는 그대로", async () => {
    const f = fakeInsert();
    await createNotification(f.client, {
      ...base,
      type: "attendance_activity",
      payload: { event: "open_session_reminder", subjectUserId: "u-1" },
    });
    expect(f.inserted[0]?.payload).toEqual({
      event: "open_session_reminder",
      subjectUserId: "u-1",
      eventKey: "attendance.missing_clock_out",
    });
  });

  it("이미 eventKey 가 있으면 덮어쓰지 않는다", async () => {
    const f = fakeInsert();
    await createNotification(f.client, {
      ...base,
      type: "attendance_activity",
      payload: { event: "abnormal_session", eventKey: "custom.key" },
    });
    expect((f.inserted[0]?.payload as { eventKey: string }).eventKey).toBe("custom.key");
  });
});

describe("notifyBugReportCreated — 공용 엔진으로", () => {
  it("bug_report.created 사건 하나로 넣고, 올린 사람은 엔진이 뺀다", async () => {
    await notifyBugReportCreated({
      reportId: "b-1",
      reportTitle: "버튼이 안 눌려요",
      organizationId: "org-1",
      actorUserId: "u-actor",
      actorName: "김",
    });
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      organizationId: "org-1",
      eventKey: "bug_report.created",
      actorUserId: "u-actor",
      href: "/mobile/bugs/b-1",
      sourceType: "bug_report",
      sourceId: "b-1",
      dedupeKey: "bug_report_created:b-1",
      payload: { reportId: "b-1", reportTitle: "버튼이 안 눌려요", event: "created", actorUserId: "u-actor", actorName: "김" },
    });
  });
});

describe("notifyBugReportCreated — 보내기 결과를 버리지 않는다", () => {
  it("쓰기 실패(failed) · 푸시 대기열 실패면 키와 수만 남긴다(내용 · 사람 id 없음)", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    state.result = { status: "failed", reason: "insert_failed", failed: 2, plan: {}, incidentKey: null, incidentId: null };
    await notifyBugReportCreated({ reportId: "b-2", reportTitle: "비밀 제목", organizationId: "org-1", actorUserId: "u-actor" });
    state.result = { status: "queued", created: 1, failed: 0, pushQueued: 0, pushFailed: 1, plan: {}, incidentKey: null };
    await notifyBugReportCreated({ reportId: "b-3", reportTitle: "비밀 제목", organizationId: "org-1", actorUserId: "u-actor" });
    state.result = null;
    expect(errors).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("bug_report.created");
    expect(logged).not.toContain("비밀 제목");
    expect(logged).not.toContain("u-actor");
    errors.mockRestore();
  });
});
