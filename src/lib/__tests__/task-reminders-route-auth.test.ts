import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 할 일 리마인더 주소 — 비밀값은 Authorization: Bearer 헤더로만(?secret= 은 기록에 남는다). */
const state = vi.hoisted(() => ({
  runs: 0,
  idRuns: [] as string[],
  taskRuns: [] as string[],
  marked: [] as string[],
  done: new Set<string>(),
  taskStepMs: 0,
  taskFailed: 0,
  idThrows: false,
  orgs: [{ organizationId: "org-1", timezone: "Asia/Tokyo", today: "2026-12-13", referenceMinutes: 480 }] as {
    organizationId: string;
    timezone: string;
    today: string;
    referenceMinutes: number;
  }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/auth/unconfirmed-signup-cleanup", () => ({ cleanupUnconfirmedSignups: async () => ({}) }));
vi.mock("@/lib/staff-documents/retention", () => ({ cleanupExpiredIdDocuments: async () => ({}), cleanupOrphanIdUploads: async () => ({}) }));
vi.mock("@/lib/notifications/id-document-reminders", () => ({
  runIdDocumentExpiryReminders: async (_s: unknown, o: { organizationId: string }) => {
    state.idRuns.push(o.organizationId);
    if (state.idThrows) throw new Error("id document reminders: memberships XX000");
    return { scanned: 0, due: 0, created: 0, failed: 0 };
  },
}));
vi.mock("@/lib/notifications/scheduled-orgs", async () => {
  const actual = await vi.importActual<typeof import("@/lib/notifications/scheduled-orgs")>("@/lib/notifications/scheduled-orgs");
  return {
    runScheduledOrgs: actual.runScheduledOrgs,
    loadScheduledOrgs: async () => state.orgs,
    loadScheduledRunsDone: async (_s: unknown, job: string) =>
      new Set([...state.done].filter((k) => k.startsWith(`${job}|`)).map((k) => k.slice(job.length + 1))),
    markScheduledRunDone: async (_s: unknown, job: string, org: { organizationId: string; today: string }) => {
      state.marked.push(`${job}|${org.organizationId}:${org.today}`);
      state.done.add(`${job}|${org.organizationId}:${org.today}`);
    },
    pruneScheduledRuns: async () => ({ checked: true }),
  };
});
vi.mock("@/lib/notifications/task-reminders", () => ({
  runTaskReminders: async (_s: unknown, o: { organizationId: string }) => {
    state.runs += 1;
    state.taskRuns.push(o.organizationId);
    if (state.taskStepMs) vi.setSystemTime(Date.now() + state.taskStepMs);
    return { scanned: 0, dueSoonTasks: 0, overdueTasks: 0, notificationsAttempted: 0, failed: state.taskFailed };
  },
}));

import { GET } from "@/app/api/tasks/reminders/route";

beforeEach(() => {
  process.env.CRON_SECRET = "cron-test-secret";
  state.runs = 0;
  state.idRuns = [];
  state.taskRuns = [];
  state.marked = [];
  state.done = new Set();
  state.taskStepMs = 0;
  state.taskFailed = 0;
  state.idThrows = false;
  state.orgs = [{ organizationId: "org-1", timezone: "Asia/Tokyo", today: "2026-12-13", referenceMinutes: 480 }];
  vi.useRealTimers();
});

const call = () =>
  GET(new NextRequest("http://localhost/api/tasks/reminders", { headers: { authorization: "Bearer cron-test-secret" } }));

describe("할 일 리마인더 주소 인증", () => {
  it("주소의 ?secret= 은 받지 않는다", async () => {
    const res = await GET(new NextRequest("http://localhost/api/tasks/reminders?secret=cron-test-secret"));
    expect(res.status).toBe(403);
    expect(state.runs).toBe(0);
  });
  it("Bearer 헤더면 돈다", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/tasks/reminders", { headers: { authorization: "Bearer cron-test-secret" } }),
    );
    expect(res.status).toBe(200);
    expect(state.runs).toBe(1);
  });
});

describe("하루 정리 호출(daily-maintenance)", () => {
  it("cleanup 호출은 정리만 — 알림(할 일 · 재류카드)은 매시 틱이 맡아 다시 계산하지 않는다", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/tasks/reminders?cleanup=1", { headers: { authorization: "Bearer cron-test-secret" } }),
    );
    expect(res.status).toBe(200);
    expect(state.runs).toBe(0);
    const body = (await res.json()) as { tasks: { error?: string }; idDocumentExpiry: { error?: string } };
    expect(body.tasks.error).toBe("skipped_cleanup_run");
    expect(body.idDocumentExpiry.error).toBe("skipped_cleanup_run");
  });
});

describe("밀린 회사 · 반복마다 예산 · 끝남 표시", () => {
  const twoOrgs = () => [
    { organizationId: "org-a", timezone: "Asia/Tokyo", today: "2026-12-13", referenceMinutes: 480 },
    { organizationId: "org-b", timezone: "Asia/Tokyo", today: "2026-12-13", referenceMinutes: 480 },
  ];

  it("할 일 반복이 예산을 다 써도 재류카드 반복은 자기 예산으로 돈다 · 밀린 회사는 다음 틱이 집는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T23:00:00Z"));
    state.orgs = twoOrgs();
    state.taskStepMs = 30_000; // 회사 하나에 30초 → 두 번째 회사는 25초 예산을 넘어 밀린다.

    const first = (await (await call()).json()) as { tasks: { ran: number; deferredOrganizations: number } };
    expect(first.tasks.ran).toBe(1);
    expect(first.tasks.deferredOrganizations).toBe(1);
    expect(state.idRuns.sort()).toEqual(["org-a", "org-b"]);
    const ranFirst = state.taskRuns[0];

    // 다음 매시 틱(창 6시간 안) — 끝난 회사는 건너뛰고 밀린 회사만.
    state.taskRuns = [];
    state.idRuns = [];
    vi.setSystemTime(new Date("2026-12-13T00:00:00Z"));
    const second = (await (await call()).json()) as { tasks: { ran: number; alreadyDone: number; deferredOrganizations: number } };
    expect(state.taskRuns).toHaveLength(1);
    expect(state.taskRuns[0]).not.toBe(ranFirst);
    expect(second.tasks).toMatchObject({ ran: 1, alreadyDone: 1, deferredOrganizations: 0 });
    expect(state.idRuns).toEqual([]);
  });

  it("끝난 (회사, 날짜)는 다시 전부 돌지 않는다 · 손으로 다시 돌리기(organizationId)는 다시 돈다", async () => {
    expect((await call()).status).toBe(200);
    expect(state.marked.sort()).toEqual(["id_document_expiry|org-1:2026-12-13", "task_reminders|org-1:2026-12-13"]);
    await call();
    expect(state.runs).toBe(1);
    await GET(
      new NextRequest("http://localhost/api/tasks/reminders?organizationId=11111111-1111-4111-8111-111111111111", {
        headers: { authorization: "Bearer cron-test-secret" },
      }),
    );
    expect(state.runs).toBe(2);
  });

  it("할 일 읽기 · 넣기 실패(failed > 0)면 끝남 표시 없음 → 다음 틱이 다시 · 이미 보냄(failed 0)은 표시", async () => {
    state.taskFailed = 1;
    await call();
    expect(state.marked).toEqual(["id_document_expiry|org-1:2026-12-13"]);
    await call();
    expect(state.runs).toBe(2);
    state.taskFailed = 0; // 다시 돌아 남은 것은 dedupe 로 건너뜀 — 실패 아님
    await call();
    expect(state.marked).toContain("task_reminders|org-1:2026-12-13");
    await call();
    expect(state.runs).toBe(3);
  });

  it("재류카드 읽기 실패(던짐)면 끝남 표시 없음 → 다음 틱이 다시", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    state.idThrows = true;
    const res = (await (await call()).json()) as { idDocumentExpiry: { failedOrganizations: number } };
    expect(res.idDocumentExpiry.failedOrganizations).toBe(1);
    expect(state.marked).toEqual(["task_reminders|org-1:2026-12-13"]);
    state.idThrows = false;
    await call();
    expect(state.idRuns).toEqual(["org-1", "org-1"]);
    expect(state.marked).toContain("id_document_expiry|org-1:2026-12-13");
    errors.mockRestore();
  });
});
