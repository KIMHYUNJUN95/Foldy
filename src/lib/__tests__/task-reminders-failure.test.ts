// N3 다시 검사 — 할 일 알림 크론은 읽기 실패 · 넣기 실패를 `failed` 로 돌려준다(크론 라우트가 끝남 표시를 하지 않게).
// 이미 보냄(dedupe)은 실패가 아니다.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  errorTable: null as string | null,
  featureOk: true,
  sendFailed: false,
  sends: 0,
}));

vi.mock("@/lib/features", () => ({
  filterOrganizationsWithFeature: async (_s: unknown, _f: string, ids: string[]) =>
    state.featureOk ? { ok: true, enabled: new Set(ids) } : { ok: false },
}));
vi.mock("@/lib/notifications/create", () => ({
  notifyTaskParticipants: async () => {
    state.sends += 1;
    return { created: 0, failed: state.sendFailed };
  },
}));

import { runTaskReminders } from "@/lib/notifications/task-reminders";

const ORG = "org-1";
const rows: Record<string, unknown[]> = {
  tasks: [
    {
      id: "t-1",
      organization_id: ORG,
      title: "x",
      due_at: "2026-12-10T01:00:00Z",
      scheduled_date: null,
      recurrence_rule: null,
      status: "open",
    },
  ],
  task_participants: [{ task_id: "t-1", user_id: "u-1" }],
  task_occurrence_state: [],
};

function fakeClient() {
  return {
    from(table: string) {
      const result = () =>
        state.errorTable === table ? { data: null, error: { code: "XX000" } } : { data: rows[table] ?? [], error: null };
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "not", "in", "is", "lt", "eq", "gte", "order", "range"]) chain[m] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(result()).then(resolve, reject);
      return chain;
    },
  } as never;
}

const run = () =>
  runTaskReminders(fakeClient(), { organizationId: ORG, timezone: "Asia/Tokyo", today: "2026-12-13" });

beforeEach(() => {
  state.errorTable = null;
  state.featureOk = true;
  state.sendFailed = false;
  state.sends = 0;
});

describe("runTaskReminders — 실패 신호", () => {
  it("다 보냈거나 이미 보냄이면 failed 0", async () => {
    const r = await run();
    expect(r).toMatchObject({ overdueTasks: 1, failed: 0 });
    expect(state.sends).toBe(1);
  });

  it("후보 읽기 실패 → failed", async () => {
    state.errorTable = "tasks";
    expect((await run()).failed).toBeGreaterThan(0);
  });

  it("기능 스위치 읽기 실패 → failed", async () => {
    state.featureOk = false;
    expect((await run()).failed).toBeGreaterThan(0);
  });

  it("참여자 읽기 실패 → failed · 보내지 않음", async () => {
    state.errorTable = "task_participants";
    expect((await run()).failed).toBeGreaterThan(0);
    expect(state.sends).toBe(0);
  });

  it("알림 넣기 실패 → failed", async () => {
    state.sendFailed = true;
    expect((await run()).failed).toBe(1);
  });
});
