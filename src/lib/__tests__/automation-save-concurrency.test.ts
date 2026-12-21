import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 자동화 설정 저장 — 동시에 저장해도 남의 변경을 덮지 않는다(2026-12-03 점검 4d) · 이미 켜진 이벤트형을 다시 켜도
 * 읽은 자리(event_cursor)를 되돌리지 않는다(점검 4e).
 * 도메인 계약: docs/product/36-automation-control.md 「점검 수정(2026-12-03)」.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type Job = Record<string, unknown>;
type Call = { table: string; method: string; payload?: Record<string, unknown>; filters: Array<[string, unknown]> };

const state = vi.hoisted(() => ({
  /** loadJobs 가 차례로 돌려줄 줄(마지막 것이 계속). */
  jobs: [] as Job[],
  jobsReads: 0,
  /** automation_jobs 조건부 update 가 차례로 고칠 줄 수(마지막 것이 계속). */
  updateRows: [] as number[],
  updates: 0,
  calls: [] as Call[],
  enabled: false,
}));

const baseJob = (over: Job = {}): Job => ({
  enabled: state.enabled,
  enabledAt: null,
  eventCursor: null,
  lastDoneOn: null,
  nextWakeAt: null,
  retryUntil: "10:00",
  sendTime: "08:00",
  settings: { channels: [], excludedProperties: [], resend: { debounceMinutes: 10, enabled: false, maxPerDay: 3, until: "18:00" } },
  stored: true,
  updatedAt: "2026-12-03T00:00:00.000Z",
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  ...over,
});

vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: async () => ({
    ok: true,
    session: { capabilities: ["automation.manage", "ops_admin.access"], organization: { id: "org" }, user: { id: "u" } },
  }),
}));
vi.mock("@/lib/ops-admin", () => ({ canAccessOpsAdmin: () => true }));
vi.mock("@/lib/automation/channels", () => ({ listAutomationChannels: () => [{ key: "OPS", last4: "abcd", valid: true }] }));
vi.mock("@/lib/automation/data", () => ({
  loadAssignees: vi.fn(),
  loadAssigneesForModel: vi.fn(),
  loadAutomationBuildings: vi.fn(),
  loadCleaningListModel: vi.fn(),
  loadCleaningRoomOptions: vi.fn(),
  loadDestinations: async () => new Proxy({}, { get: () => [{ channelKey: "OPS", locales: ["ko"] }] }),
  loadJobs: async () => {
    const job = state.jobs[Math.min(state.jobsReads, state.jobs.length - 1)] ?? baseJob();
    state.jobsReads += 1;
    return new Proxy({}, { get: () => job });
  },
  loadPropertyLabeler: vi.fn(),
  withLocalizedCodes: vi.fn(),
}));
vi.mock("@/lib/automation/runner", () => ({ buildPreview: vi.fn(), sendJobNow: vi.fn() }));
vi.mock("@/lib/cleaning-assign/extra-room", () => ({ checkAddExtraRoom: vi.fn(), removeExtraRoom: vi.fn() }));
vi.mock("@/actions/cleaning-assign-guards", () => ({ changed: vi.fn() }));
vi.mock("@/lib/supabase/service", () => {
  const chain = (table: string) => {
    const call: Call = { filters: [], method: "select", table };
    const node: Record<string, unknown> = {};
    for (const method of ["update", "upsert", "insert", "delete"]) {
      node[method] = (payload?: Record<string, unknown>) => {
        call.method = method;
        call.payload = payload;
        state.calls.push(call);
        return node;
      };
    }
    node.eq = (column: string, value: unknown) => {
      call.filters.push([column, value]);
      return node;
    };
    for (const method of ["in", "select", "is"]) node[method] = () => node;
    node.then = (resolve: (value: unknown) => void) => {
      if (table === "automation_jobs" && call.method === "update" && call.filters.some(([column]) => column === "updated_at")) {
        const rows = state.updateRows[Math.min(state.updates, state.updateRows.length - 1)] ?? 1;
        state.updates += 1;
        return resolve({ data: Array.from({ length: rows }, () => ({ job_key: "x" })), error: null });
      }
      return resolve({ data: [{ job_key: "x" }], error: null });
    };
    return node;
  };
  return { getSupabaseServiceClient: () => ({ from: chain }) };
});

import { saveAutomationJob, setAutomationEnabled } from "@/actions/ops-automation";

const settings = { channels: [], excludedProperties: [], resend: { debounceMinutes: 10, enabled: false, maxPerDay: 3, until: "18:00" } };
const fields = (over: Record<string, unknown> = {}) => ({
  destinations: [{ channelKey: "OPS", locales: ["ko"] }],
  retryUntil: "10:00",
  sendTime: "08:00",
  settings,
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  ...over,
});
const jobWrites = () => state.calls.filter((call) => call.table === "automation_jobs" && call.method !== "select");

beforeEach(() => {
  state.jobs = [baseJob()];
  state.jobsReads = 0;
  state.updateRows = [1];
  state.updates = 0;
  state.calls = [];
  state.enabled = false;
});

describe("saveAutomationJob — 읽은 버전일 때만 쓴다", () => {
  it("설정 줄은 읽은 updated_at 을 조건으로 고친다(upsert 로 덮지 않는다)", async () => {
    const result = await saveAutomationJob({ ...fields({ sendTime: "07:00" }), base: fields(), jobKey: "cleaning_list" } as never);
    expect(result.ok).toBe(true);
    const [write] = jobWrites();
    expect(write.method).toBe("update");
    expect(write.filters).toContainEqual(["updated_at", "2026-12-03T00:00:00.000Z"]);
  });

  it("그 사이 다른 사람이 저장했으면(0줄) 다시 읽어 합쳐서 쓴다 — 상대 칸은 남고 내 칸이 얹힌다", async () => {
    state.jobs = [baseJob(), baseJob({ retryUntil: "11:30", updatedAt: "2026-12-03T00:05:00.000Z" })];
    state.updateRows = [0, 1];
    const result = await saveAutomationJob({ ...fields({ sendTime: "07:00" }), base: fields(), jobKey: "cleaning_list" } as never);
    expect(result).toMatchObject({ ok: true, saved: { retryUntil: "11:30", sendTime: "07:00" } });
    const writes = jobWrites().filter((call) => call.method === "update");
    expect(writes).toHaveLength(2);
    expect(writes[1].filters).toContainEqual(["updated_at", "2026-12-03T00:05:00.000Z"]);
    expect(writes[1].payload).toMatchObject({ retry_until: "11:30", send_time: "07:00" });
  });

  it("다시 해도 계속 밀리면 conflict, 받는 곳은 건드리지 않는다", async () => {
    state.updateRows = [0];
    const result = await saveAutomationJob({ ...fields({ sendTime: "07:00" }), base: fields(), jobKey: "cleaning_list" } as never);
    expect(result).toEqual({ error: "conflict", ok: false });
    expect(state.calls.some((call) => call.table === "automation_destinations")).toBe(false);
  });

  it("줄이 아직 없으면 넣는다(insert) — 조건 없는 upsert 는 쓰지 않는다", async () => {
    state.jobs = [baseJob({ stored: false, updatedAt: null })];
    expect((await saveAutomationJob({ ...fields(), base: fields(), jobKey: "cleaning_list" } as never)).ok).toBe(true);
    expect(jobWrites().map((call) => call.method)).toEqual(["insert"]);
  });
});

describe("setAutomationEnabled — 사건형 키는 받지 않는다(0-I ① — 알림 채널이 맡는다)", () => {
  it.each(["cancel_alert", "same_day_alert", "failure_alert"])("%s 는 invalid — 아무것도 쓰지 않는다", async (jobKey) => {
    state.jobs = [baseJob({ enabled: false })];
    expect(await setAutomationEnabled(jobKey, true)).toEqual({ error: "invalid", ok: false });
    expect(jobWrites()).toEqual([]);
  });

  it("시각형은 켜도 event_cursor 를 쓰지 않는다", async () => {
    state.jobs = [baseJob({ enabled: false })];
    expect((await setAutomationEnabled("cleaning_list", true)).ok).toBe(true);
    expect(jobWrites()[0].payload).not.toHaveProperty("event_cursor");
  });
});
