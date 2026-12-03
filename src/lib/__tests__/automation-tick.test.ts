import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 자동화 1분 틱(2026-12-03 점검) — 재시도 대기 존중(4a) · 멈춘 회사 건너뛰기 · 시스템 점검 10분 주기(락) ·
 * 운영 경보 채널은 지정한 회사만 · Slack 에 DB 오류 원문을 싣지 않음.
 * 도메인 계약: docs/product/36-automation-control.md 「점검 수정(2026-12-03)」.
 */

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
type Call = { table: string; method: string; payload?: Row; filters: Array<[string, string, unknown]> };

const state = vi.hoisted(() => ({
  jobs: [] as Row[],
  orgs: [] as Row[],
  calls: [] as Call[],
  locks: [] as string[],
  healthLockFree: true,
  healthOrgs: [] as string[],
  posted: [] as string[],
  destinationsRead: 0,
  throwOnDestinations: null as string | null,
}));

vi.mock("@/lib/beds24/sync-locks", () => ({
  acquireBeds24Lock: async (_supabase: unknown, name: string) => {
    state.locks.push(name);
    if (name === "automation_health" && !state.healthLockFree) return { acquired: false, lockId: null, reason: "busy" };
    return { acquired: true, lockId: `${name}-id` };
  },
  releaseBeds24Lock: async () => undefined,
}));
vi.mock("@/lib/automation/health", () => ({
  collectHealthAlerts: async (_supabase: unknown, organizationId: string) => {
    state.healthOrgs.push(organizationId);
    return [];
  },
}));
// 운영 경보 자리는 회사별 받는 곳(slack/destination)이 고른다 — 여기서는 기본 회사(env 웹훅)만 갈 곳이 있다고 본다.
vi.mock("@/lib/automation/channels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/automation/channels")>();
  const { isPlatformHomeOrganization } = await import("@/lib/platform-home");
  return {
    ...actual,
    hasOpsAlertRoute: async (organizationId: string) =>
      isPlatformHomeOrganization(organizationId) && !!process.env.SLACK_OPS_ALERT_WEBHOOK_URL,
    postOpsAlert: async (_organizationId: string, text: string) => {
      state.posted.push(text);
      return { ok: true };
    },
  };
});

function fakeClient() {
  const from = (table: string) => {
    const call: Call = { filters: [], method: "select", table };
    const node: Record<string, unknown> = {};
    for (const method of ["insert", "update", "upsert", "delete"]) {
      node[method] = (payload?: Row) => {
        call.method = method;
        call.payload = payload;
        return node;
      };
    }
    for (const op of ["eq", "in", "lt", "gte", "lte", "gt", "neq", "is"]) {
      node[op] = (column: string, value: unknown) => {
        call.filters.push([op, column, value]);
        return node;
      };
    }
    for (const method of ["select", "order", "limit", "or", "range", "single", "maybeSingle"]) node[method] = () => node;
    node.then = (resolve: (value: unknown) => void, reject: (error: unknown) => void) => {
      state.calls.push(call);
      if (table === "automation_destinations" && call.method === "select") {
        state.destinationsRead += 1;
        if (state.throwOnDestinations) return reject(new Error(state.throwOnDestinations));
      }
      if (call.method === "insert") return resolve({ data: { id: `run-${state.calls.length}` }, error: null });
      if (call.method !== "select") return resolve({ data: [], error: null });
      if (table === "automation_jobs") {
        const org = call.filters.find(([, column]) => column === "organization_id")?.[2];
        return resolve({ data: org ? state.jobs.filter((row) => row.organization_id === org) : state.jobs, error: null });
      }
      if (table === "organizations") {
        const status = call.filters.find(([, column]) => column === "status")?.[2];
        return resolve({ data: state.orgs.filter((row) => !status || row.status === status), error: null });
      }
      return resolve({ data: [], error: null });
    };
    return node;
  };
  return { from } as never;
}

import { runAutomationTick } from "@/lib/automation/runner";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const jobRow = (over: Row = {}): Row => ({
  enabled: true,
  enabled_at: null,
  event_cursor: null,
  job_key: "daily_report",
  last_done_on: null,
  next_wake_at: null,
  organization_id: ORG,
  retry_until: "10:00",
  send_time: "08:00",
  settings: {},
  updated_at: "2026-12-01T00:00:00Z",
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  ...over,
});

// 2026-12-03(목) 08:33 도쿄 — 10분 배수가 아닌 분.
const NOW = new Date("2026-12-02T23:33:00Z");

beforeEach(() => {
  state.jobs = [];
  state.orgs = [
    { id: ORG, status: "active" },
    { id: OTHER, status: "active" },
  ];
  state.calls = [];
  state.locks = [];
  state.healthLockFree = true;
  state.healthOrgs = [];
  state.posted = [];
  state.destinationsRead = 0;
  state.throwOnDestinations = null;
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", ORG);
  vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", "");
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", "https://hooks.slack.com/services/T/B/x");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("틱 — 정시 분기는 재시도 대기 시각을 지킨다(4a)", () => {
  it("발송 창 안이어도 nextWakeAt 이 아직이면 보내지 않는다", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-02T23:36:00Z" })];
    const summary = await runAutomationTick(fakeClient(), NOW);
    expect(summary.results.find((item) => item.jobKey === "daily_report")?.result).toBe("skip");
    expect(state.destinationsRead).toBe(0);
  });
});

describe("틱 — 활성 회사만", () => {
  it("멈춘(suspended) · 보관(archived) 회사의 자동화는 돌리지 않는다", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-02T23:36:00Z" }), jobRow({ next_wake_at: "2026-12-02T23:36:00Z", organization_id: OTHER })];
    state.orgs = [
      { id: ORG, status: "active" },
      { id: OTHER, status: "suspended" },
    ];
    const summary = await runAutomationTick(fakeClient(), NOW);
    expect(summary.results.map((item) => item.organizationId)).not.toContain(OTHER);
    expect(state.healthOrgs).not.toContain(OTHER);
  });
});

describe("틱 — 시스템 점검은 10분 락이 비었을 때(10분 배수 분을 놓쳐도 따라잡는다)", () => {
  it("락을 잡으면 10분 배수가 아닌 분에도 점검한다", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-02T23:36:00Z" })];
    await runAutomationTick(fakeClient(), NOW);
    expect(state.locks).toContain("automation_health");
    expect(state.healthOrgs).toEqual([ORG]);
  });
  it("락이 잡혀 있으면(10분 안에 점검함) 건너뛴다", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-02T23:36:00Z" })];
    state.healthLockFree = false;
    const summary = await runAutomationTick(fakeClient(), new Date("2026-12-02T23:40:00Z"));
    expect(state.healthOrgs).toEqual([]);
    expect(summary.results.some((item) => item.jobKey === "system_health")).toBe(false);
  });
});

describe("틱 — 처리 오류 경보", () => {
  it("지정한 회사는 운영 경보 채널로 보내되 DB 오류 원문은 싣지 않는다", async () => {
    state.jobs = [jobRow()];
    state.throwOnDestinations = 'relation "secret_table" does not exist';
    await runAutomationTick(fakeClient(), NOW);
    expect(state.posted).toHaveLength(1);
    expect(state.posted[0]).not.toContain("secret_table");
  });
  it("다른 회사는 운영 경보 채널로 보내지 않고 건너뜀 줄만 남긴다", async () => {
    state.jobs = [jobRow({ organization_id: OTHER })];
    state.throwOnDestinations = "db down";
    await runAutomationTick(fakeClient(), NOW);
    expect(state.posted).toEqual([]);
    const skip = state.calls.find((call) => call.table === "automation_runs" && call.method === "insert" && call.payload?.status === "skipped");
    expect(skip?.payload).toMatchObject({ job_key: "failure_alert", organization_id: OTHER, reason: "no_route" });
  });
  it("운영 경보 대신 보내기는 같은 사건 15분에 한 번 — 줄을 먼저 잡는다", async () => {
    state.jobs = [jobRow()];
    state.throwOnDestinations = "db down";
    await runAutomationTick(fakeClient(), NOW);
    const claim = state.calls.find((call) => call.table === "automation_runs" && call.method === "insert");
    expect(String(claim?.payload?.dedupe_key ?? "")).toMatch(/^failure_alert:.+:ops$/);
  });
});

describe("틱 — 마지막 재시도 창을 놓쳤으면 「보내지 못함」 한 번(점검 5)", () => {
  it("창이 지나 rescheduled 로 넘어가는 날, 오늘 못 끝냈으면 하루 한 번 키로 실패 알림", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-03T00:59:00Z" })];
    await runAutomationTick(fakeClient(), new Date("2026-12-03T01:02:00Z"));
    expect(state.posted).toHaveLength(1);
    const claim = state.calls.find((call) => call.table === "automation_runs" && call.method === "insert");
    expect(String(claim?.payload?.dedupe_key ?? "")).toMatch(/^failure_alert:.+:2026-12-03:ops$/);
    expect(claim?.payload?.meta).toMatchObject({ failure: "not_sent" });
  });
  it("오늘 끝낸 날은 알리지 않는다", async () => {
    state.jobs = [jobRow({ last_done_on: "2026-12-03", next_wake_at: "2026-12-03T00:59:00Z" })];
    await runAutomationTick(fakeClient(), new Date("2026-12-03T01:02:00Z"));
    expect(state.posted).toEqual([]);
  });
});
