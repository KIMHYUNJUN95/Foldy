// N1 — 예전 16종 알림도 새 카탈로그 키를 같이 담는다(`payload.eventKey`, 24a §6). `payload.event` 는 그대로 둔다(화면이 읽음).
// 버그 신고 알림은 공용 엔진(enqueueNotification)으로 — 받는 사람 판정 한 곳(운영자 · 정지 멤버 뺌).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ enqueued: [] as Record<string, unknown>[], result: null as Record<string, unknown> | null }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ marker: "service" }) }));
vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: async (_s: unknown, input: Record<string, unknown>) => {
    state.enqueued.push(input);
    return state.result ?? { status: "queued", created: 1, failed: 0, pushQueued: 0, pushFailed: 0, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null };
  },
}));

import { createNotification, notifyBugReportCreated, notifyTaskParticipants } from "@/lib/notifications/create";

const client = { marker: "caller" } as never;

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
  state.result = null;
});

// N3 — createNotification 도 공용 엔진으로(회사 끔 · 개인 끔 · 요약 · 푸시 켬). 받는 사람 = 부른 쪽 한 명, dedupe 키는 받은 그대로.
describe("createNotification — 공용 엔진 어댑터(N3)", () => {
  it("받는 사람 한 명 · 예전 dedupe 키 그대로 · href · source 그대로 엔진에 넘긴다", async () => {
    const r = await createNotification(client, {
      ...base,
      dedupeKey: "task_due_soon:t-1:u-1:2026-12-13",
      type: "task_updated",
      payload: { taskId: "t-1" },
    });
    expect(r).toEqual({ created: true, id: null, failed: false });
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      organizationId: "org-1",
      recipientUserIds: ["u-1"],
      href: "/mobile/attendance",
      sourceType: "attendance",
      sourceId: "s-1",
      dedupeKey: "task_due_soon:t-1:u-1:2026-12-13",
      dedupeKeyExact: true,
    });
  });

  it("회사 끔 · 개인 끔(엔진이 건너뜀)은 created false · failed false", async () => {
    state.result = { status: "skipped", reason: "suppressed" };
    expect(await createNotification(client, { ...base, type: "attendance_activity", payload: {} })).toEqual({
      created: false,
      id: null,
      failed: false,
    });
  });

  it("이미 보냄(중복, created 0)은 failed 아님", async () => {
    state.result = { status: "queued", created: 0, failed: 0, pushQueued: 0, pushFailed: 0, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null };
    expect(await createNotification(client, { ...base, type: "attendance_activity", payload: {} })).toEqual({
      created: false,
      id: null,
      failed: false,
    });
  });

  it("쓰기 실패는 failed: true", async () => {
    state.result = { status: "failed", reason: "insert_failed", failed: 1, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null, incidentId: null };
    expect(await createNotification(client, { ...base, type: "attendance_activity", payload: {} })).toEqual({
      created: false,
      id: null,
      failed: true,
    });
  });
});

describe("createNotification — payload.eventKey", () => {
  it("예전 종류 + event 로 새 키를 정하고 event 는 그대로", async () => {
    await createNotification(client, {
      ...base,
      type: "attendance_activity",
      payload: { event: "open_session_reminder", subjectUserId: "u-1" },
    });
    expect(state.enqueued[0]).toMatchObject({
      eventKey: "attendance.missing_clock_out",
      payload: { event: "open_session_reminder", subjectUserId: "u-1" },
    });
  });

  it("이미 eventKey 가 있으면 그 키로", async () => {
    await createNotification(client, {
      ...base,
      type: "attendance_activity",
      payload: { event: "abnormal_session", eventKey: "attendance.abnormal_session" },
    });
    expect(state.enqueued[0]?.eventKey).toBe("attendance.abnormal_session");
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
    state.result = { status: "failed", reason: "insert_failed", failed: 2, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null, incidentId: null };
    await notifyBugReportCreated({ reportId: "b-2", reportTitle: "비밀 제목", organizationId: "org-1", actorUserId: "u-actor" });
    state.result = { status: "queued", created: 1, failed: 0, pushQueued: 0, pushFailed: 1, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null };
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

describe("여러 사람 알림(예전 직접 알림) — 공용 엔진으로(N3)", () => {
  it("한 번에 넘기고, 작업자 본인 · 중복은 빼며, dedupe 는 예전처럼 `기본:사람`(엔진이 붙임)", async () => {
    await notifyTaskParticipants(client, {
      organizationId: "org-1",
      taskId: "t-1",
      recipientUserIds: ["u-a", "u-actor", "u-b", "u-a"],
      actorUserId: "u-actor",
      type: "task_updated",
      dedupeBase: "task_comment:c-1",
      payload: { event: "comment_added", taskId: "t-1" } as never,
    });
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      organizationId: "org-1",
      recipientUserIds: ["u-a", "u-b"],
      actorUserId: "u-actor",
      href: "/mobile/tasks/t-1",
      sourceType: "task",
      sourceId: "t-1",
      dedupeKey: "task_comment:c-1",
      dedupeKeyExact: false,
    });
  });

  it("받는 사람이 작업자 본인뿐이면 엔진을 부르지 않는다", async () => {
    await notifyTaskParticipants(client, {
      organizationId: "org-1",
      taskId: "t-1",
      recipientUserIds: ["u-actor"],
      actorUserId: "u-actor",
      type: "task_updated",
      dedupeBase: "task_comment:c-2",
      payload: { event: "comment_added", taskId: "t-1" } as never,
    });
    expect(state.enqueued).toHaveLength(0);
  });

  const fanOut = () =>
    notifyTaskParticipants(client, {
      organizationId: "org-1",
      taskId: "t-1",
      recipientUserIds: ["u-a"],
      actorUserId: "",
      type: "task_overdue",
      dedupeBase: "task_overdue:t-1",
      payload: { event: "overdue", taskId: "t-1" } as never,
    });

  it("결과를 돌려준다 — 이미 보냄(dedupe, 만든 것 0 · 실패 0)은 실패 아님", async () => {
    state.result = { status: "queued", created: 0, failed: 0, pushQueued: 0, pushFailed: 0, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null };
    expect(await fanOut()).toEqual({ created: 0, failed: false, delivered: true });
  });

  it("엔진 실패 · 알림 줄 쓰기 실패는 failed true", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    state.result = { status: "failed", reason: "insert_failed", failed: 1, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null, incidentId: null };
    expect(await fanOut()).toEqual({ created: 0, failed: true, delivered: false });
    state.result = { status: "queued", created: 1, failed: 1, pushQueued: 0, pushFailed: 0, plan: { recipients: [{ userId: "u-1" }] }, incidentKey: null };
    expect(await fanOut()).toEqual({ created: 1, failed: true, delivered: false });
    errors.mockRestore();
  });
});
