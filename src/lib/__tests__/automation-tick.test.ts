import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 자동화 1분 틱(2026-12-03 점검) — 재시도 대기 존중(4a) · 멈춘 회사 건너뛰기 · 시스템 점검 10분 주기(락) ·
 * 실패 알림은 알림 엔진 사건(`system.automation_failed`)으로 · DB 오류 원문을 싣지 않음.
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
  healthAlerts: [] as Row[],
  enqueueResult: { created: 1 } as Row,
  enqueued: [] as Row[],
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
    return state.healthAlerts;
  },
}));
// 실패 알림 · 시스템 경보는 알림 엔진의 사건으로 넣는다(0-I ①) — 여기서는 무엇을 넣는지만 본다.
vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: async (_service: unknown, input: Row) => {
    state.enqueued.push(input);
    return { status: "queued", created: 1, failed: 0, pushQueued: 0, pushFailed: 0, plan: null, incidentKey: null, incidentId: null, ...state.enqueueResult };
  },
}));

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
    { id: ORG, status: "active", timezone: "Asia/Tokyo" },
    { id: OTHER, status: "active", timezone: "Asia/Tokyo" },
  ];
  state.calls = [];
  state.locks = [];
  state.healthLockFree = true;
  state.healthOrgs = [];
  state.healthAlerts = [];
  state.enqueueResult = { created: 1 };
  state.enqueued = [];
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
  it("받는 직원이 없어도 알림 채널로 나갔으면 보낸 것으로 센다 · 어디로도 안 나갔으면 세지 않는다", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-02T23:36:00Z" })];
    state.healthAlerts = [{ key: "webhook_silent:2026-12-03", kind: "webhook_silent" }];
    const health = async () =>
      (await runAutomationTick(fakeClient(), NOW)).results.find((item) => item.jobKey === "system_health")?.result;
    state.enqueueResult = { status: "skipped", created: 0, channelQueued: 1 };
    expect(await health()).toBe("health:1");
    state.enqueueResult = { status: "queued", created: 0, channelQueued: 0 };
    expect(await health()).toBe("health:0");
    state.enqueueResult = { status: "queued", created: 0 };
    expect(await health()).toBe("health:0");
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
  it("실패는 그 회사의 사건 system.automation_failed 로 넣되 DB 오류 원문은 싣지 않는다", async () => {
    state.jobs = [jobRow()];
    state.throwOnDestinations = 'relation "secret_table" does not exist';
    await runAutomationTick(fakeClient(), NOW);
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      eventKey: "system.automation_failed",
      href: "/admin/ops/automation",
      organizationId: ORG,
      payload: { kind: "error", detail: { kind: "error", jobKey: "daily_report", error: "" } },
      sourceId: ORG,
    });
    expect(JSON.stringify(state.enqueued[0])).not.toContain("secret_table");
  });
  it("회사를 가리지 않는다 — 다른 회사도 자기 회사 사건으로(운영 경보 자리로 대신 보내지 않음)", async () => {
    state.jobs = [jobRow({ organization_id: OTHER })];
    state.throwOnDestinations = "db down";
    await runAutomationTick(fakeClient(), NOW);
    expect(state.enqueued.map((item) => item.organizationId)).toEqual([OTHER]);
    expect(state.calls.some((call) => call.table === "automation_runs" && call.method === "insert" && call.payload?.job_key === "failure_alert")).toBe(false);
  });
  it("같은 실패는 15분에 한 번 — 키 = 내용 지문 + 15분 구간(받는 곳 · 언어 없음)", async () => {
    state.jobs = [jobRow()];
    state.throwOnDestinations = "db down";
    await runAutomationTick(fakeClient(), NOW);
    await runAutomationTick(fakeClient(), new Date(NOW.getTime() + 60_000));
    const keys = state.enqueued.map((item) => String(item.dedupeKey));
    expect(keys[0]).toMatch(/^failure_alert:[0-9a-f]{32}:\d+$/);
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("틱 — 사건형 자동화는 돌리지 않는다(0-I ① — 알림 채널이 맡는다)", () => {
  it("켜 둔 취소 · 당일 예약 · 실패 알림 줄은 예약을 훑지 않고 넘어간다", async () => {
    state.jobs = [jobRow({ job_key: "cancel_alert" }), jobRow({ job_key: "same_day_alert" }), jobRow({ job_key: "failure_alert" })];
    const summary = await runAutomationTick(fakeClient(), NOW);
    expect(summary.results.filter((item) => item.jobKey !== "system_health").map((item) => item.result)).toEqual([
      "channel_event",
      "channel_event",
      "channel_event",
    ]);
    expect(state.calls.some((call) => call.table === "reservations")).toBe(false);
    expect(state.enqueued).toEqual([]);
  });
});

describe("틱 — 마지막 재시도 창을 놓쳤으면 「보내지 못함」 한 번(점검 5)", () => {
  it("창이 지나 rescheduled 로 넘어가는 날, 오늘 못 끝냈으면 하루 한 번 키로 실패 알림", async () => {
    state.jobs = [jobRow({ next_wake_at: "2026-12-03T00:59:00Z" })];
    await runAutomationTick(fakeClient(), new Date("2026-12-03T01:02:00Z"));
    expect(state.enqueued).toHaveLength(1);
    expect(String(state.enqueued[0].dedupeKey)).toMatch(/^failure_alert:.+:2026-12-03$/);
    expect(state.enqueued[0].payload).toMatchObject({ kind: "not_sent" });
  });
  it("오늘 끝낸 날은 알리지 않는다", async () => {
    state.jobs = [jobRow({ last_done_on: "2026-12-03", next_wake_at: "2026-12-03T00:59:00Z" })];
    await runAutomationTick(fakeClient(), new Date("2026-12-03T01:02:00Z"));
    expect(state.enqueued).toEqual([]);
  });
});

describe("틱 — 회사 시간대를 바꾼 뒤(ⓐ 2026-12-22)", () => {
  const LA = "America/Los_Angeles";
  const jobUpdates = () => state.calls.filter((call) => call.table === "automation_jobs" && call.method === "update").map((call) => call.payload);

  it("시간대가 그대로면 저장된 다음 발송 시각을 건드리지 않는다", async () => {
    // 도쿄 12/3 을 끝냄 → 다음은 12/4 08:00 = UTC 12/3 23:00.
    state.jobs = [jobRow({ last_done_on: "2026-12-03", next_wake_at: "2026-12-03T23:00:00.000Z" })];
    const summary = await runAutomationTick(fakeClient(), NOW);
    expect(summary.results.find((item) => item.jobKey === "daily_report")?.result).toBe("skip");
    expect(jobUpdates()).toEqual([]);
  });

  it("옛 시간대로 저장된 다음 발송 시각을 새 시간대로 고쳐 쓰고, 오늘 이미 보낸 날은 다시 보내지 않는다", async () => {
    state.orgs = [{ id: ORG, status: "active", timezone: LA }];
    state.jobs = [jobRow({ last_done_on: "2026-12-03", next_wake_at: "2026-12-03T23:00:00.000Z" })];
    // LA 12/3 08:30 — 새 시간대로는 발송 창 안이지만 12/3 은 끝낸 날.
    const summary = await runAutomationTick(fakeClient(), new Date("2026-12-03T16:30:00Z"));
    expect(summary.results.find((item) => item.jobKey === "daily_report")?.result).toBe("skip");
    expect(state.destinationsRead).toBe(0);
    expect(state.enqueued).toEqual([]);
    // 옛 도쿄 시각(UTC 23:00)을 버린다. 12/3 은 보낸 날이라 정시 발송은 LA 12/4 08:00 이고,
    // 그 전에 「보낸 뒤 변동 확인」(기본 켜짐 · 10분 간격)이 먼저 깬다 — 보낸 날의 보통 흐름과 같다.
    expect(jobUpdates()).toEqual([{ next_wake_at: "2026-12-03T16:40:00.000Z" }]);
  });

  it("아직 안 보낸 날 — 새 시간대의 발송 시각으로 당겨 쓰고, 그 시각 전에는 보내지 않는다", async () => {
    state.orgs = [{ id: ORG, status: "active", timezone: LA }];
    state.jobs = [jobRow({ last_done_on: "2026-12-01", next_wake_at: "2026-12-02T23:00:00.000Z" })];
    // LA 12/2 02:00 — 새 발송 시각 12/2 08:00 PST = UTC 16:00.
    await runAutomationTick(fakeClient(), new Date("2026-12-02T10:00:00Z"));
    expect(state.destinationsRead).toBe(0);
    expect(jobUpdates()).toEqual([{ next_wake_at: "2026-12-02T16:00:00.000Z" }]);
  });

  it("시간대를 읽지 못한 회사는 보내지 않는다(추측한 시각에 내보내지 않는다)", async () => {
    state.orgs = [{ id: ORG, status: "active", timezone: null }];
    state.jobs = [jobRow()];
    const summary = await runAutomationTick(fakeClient(), NOW);
    expect(summary.results.find((item) => item.jobKey === "daily_report")?.result).toBe("no_timezone");
    expect(state.destinationsRead).toBe(0);
    expect(jobUpdates()).toEqual([]);
  });
});
