import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { currentBeds24Credential } from "@/lib/beds24/credential-context";

/**
 * 0-C-2b-1 — 예약 보정 라우트가 대상마다 돈다. env 대상은 자격 범위 밖이지만 **기본 회사로 회사 범위를 묶는다**
 * (회사 지정 없이 돌면 「확인 못 함」 다시 읽기가 다른 회사 예약을 env 토큰으로 조회 · 취소한다),
 * 연결 대상은 그 연결 범위 안 · 그 회사로 고정. 한 대상이 실패해도 다음 대상은 돈다(207 multi_target).
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ORG_C = "cccccccc-0000-4000-8000-000000000003";
const CONN_B = "0c2b1000-0000-4000-8000-00000000000b";
const CONN_C = "0c2b1000-0000-4000-8000-00000000000c";

const state = vi.hoisted(() => ({
  calls: [] as Array<{ org: string | undefined; credential: string | null }>,
  rechecks: [] as Array<{ org: string | undefined; credential: string | null; allowed?: readonly string[] }>,
  /** 「확인 못 함」 표시가 붙은 예약 — 회사마다. 회사 지정 없이 부르면 모든 회사 것이 나온다(실제 loadMarkedBookings 와 같은 규칙). */
  marked: [] as Array<{ organizationId: string; bookingId: string }>,
  touched: [] as Array<{ organizationId: string; bookingId: string }>,
  plan: null as unknown,
  blocks: [] as Array<{ org: string | undefined; credential: string | null }>,
  failFor: null as string | null,
  events: [] as Array<{ organizationId: string | null; httpStatus: number; modes: string[] }>,
  /** 대상 하나의 보정이 쓰는 시간(ms) — performance.now 흉내 시계를 민다. */
  spendMs: {} as Record<string, number>,
  clock: 0,
  cooldownFor: null as string | null,
  /** 연결마다 숙소 다시 보기 결과(없으면 그대로 보임). */
  propertyRecheck: {} as Record<string, unknown>,
  propertyRechecks: [] as Array<{ org: string; integration: string; credential: string | null }>,
  backfillAllowed: [] as Array<{ org: string | undefined; allowed: string[] | undefined }>,
  blockScopes: [] as Array<{ org: string | undefined; only: string[] | undefined }>,
  deadlines: [] as Array<{ step: string; deadlineMs: number | undefined }>,
  timeBudgetFor: null as string | null,
  streakLookups: [] as Array<string | null>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/beds24/webhook-events", () => ({
  recordBeds24ReconciliationEvent: async (p: { organizationId?: string | null; httpStatus: number; extraModes?: string[] }) => {
    state.events.push({ organizationId: p.organizationId ?? null, httpStatus: p.httpStatus, modes: p.extraModes ?? [] });
  },
  countReconcileTimeBudgetStreak: async (_s: unknown, organizationId: string | null) => {
    state.streakLookups.push(organizationId);
    return 3;
  },
}));
vi.mock("@/lib/beds24/sync-locks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/sync-locks")>()),
  getBeds24Cooldown: async () => {
    const active = state.cooldownFor !== null && currentBeds24Credential()?.integrationId === state.cooldownFor;
    return { active, reason: active ? "rate_limit" : null, remainingSec: active ? 60 : 0, until: null };
  },
}));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveBeds24ReservationTargets: async () =>
    state.plan ?? {
      targets: [
        { kind: "env", organizationId: HOME },
        { kind: "integration", organizationId: ORG_B, integrationId: CONN_B },
        { kind: "integration", organizationId: ORG_C, integrationId: CONN_C },
      ],
      skipped: [],
    },
  beds24IntegrationCredential: (organizationId: string, integrationId: string, options?: { deadlineMs?: number }) => (state.deadlines.push({ step: `credential:${organizationId}`, deadlineMs: options?.deadlineMs }), {
    organizationId,
    integrationId,
    baseUrl: "https://beds24.test/v2",
    resolveToken: async () => ({ ok: true, token: "never-printed" }),
  }),
  recheckBeds24TargetProperties: async (organizationId: string, integrationId: string, deadlineMs?: number) => {
    state.deadlines.push({ step: `recheck:${organizationId}`, deadlineMs });
    state.propertyRechecks.push({ org: organizationId, integration: integrationId, credential: currentBeds24Credential()?.integrationId ?? null });
    return state.propertyRecheck[integrationId] ?? { ok: true, allowedPropertyIds: null, missingPropertyIds: [] };
  },
}));
vi.mock("@/lib/beds24/reservations-backfill", () => ({
  backfillBeds24Reservations: async (
    _s: unknown,
    options: { organizationId?: string; allowedExternalPropertyIds?: string[]; deadlineMs?: number },
  ) => {
    state.deadlines.push({ step: `backfill:${options.organizationId}`, deadlineMs: options.deadlineMs });
    state.calls.push({ org: options.organizationId, credential: currentBeds24Credential()?.integrationId ?? null });
    state.backfillAllowed.push({ org: options.organizationId, allowed: options.allowedExternalPropertyIds });
    if (state.failFor && options.organizationId === state.failFor) throw new Error("boom");
    state.clock += state.spendMs[options.organizationId ?? ""] ?? 0;
    if (state.timeBudgetFor && options.organizationId === state.timeBudgetFor) {
      return { partial: true, fetchedRows: 0, incremental: true, skipped: ["reservations:partial-time-budget", "reservations:time_budget"] };
    }
    return { partial: false, fetchedRows: 1, incremental: true };
  },
}));
vi.mock("@/lib/beds24/room-blocks-sync", () => ({
  syncBeds24RoomBlocks: async (_s: unknown, options: { organizationId?: string; externalPropertyIds?: string[] }) => {
    state.blocks.push({ org: options.organizationId, credential: currentBeds24Credential()?.integrationId ?? null });
    state.blockScopes.push({ org: options.organizationId, only: options.externalPropertyIds });
    return { ok: true };
  },
}));
vi.mock("@/lib/beds24/unverified-recheck", () => ({
  recheckUnverifiedBeds24Reservations: async (
    _s: unknown,
    options: { organizationId?: string; allowedExternalPropertyIds?: readonly string[] },
  ) => {
    state.rechecks.push({
      org: options.organizationId,
      credential: currentBeds24Credential()?.integrationId ?? null,
      ...(options.allowedExternalPropertyIds ? { allowed: options.allowedExternalPropertyIds } : {}),
    });
    const picked = state.marked.filter((m) => !options.organizationId || m.organizationId === options.organizationId);
    state.touched.push(...picked);
    return { candidates: picked.length, cleared: 0, cancelled: 0, unavailable: 0, leftoverMarked: 0, unknownProperty: 0, stoppedReason: null };
  },
  unverifiedRecheckBudgetMs: () => 15_000,
  unverifiedRecheckBudgetUntilMs: () => 15_000,
  UNVERIFIED_RECHECK_ROUTE_DEADLINE_MS: 45_000,
}));

import { POST } from "@/app/api/beds24/reconcile/route";

function request() {
  return new NextRequest("https://foldy.test/api/beds24/reconcile", { method: "POST", headers: { authorization: "Bearer cron-test" } });
}

beforeEach(() => {
  // 돌아가며 순서(0-C-2b-2)의 회전 수 0 — 계획 순서 그대로.
  vi.spyOn(Date, "now").mockReturnValue(0);
  vi.spyOn(performance, "now").mockImplementation(() => state.clock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  state.events = [];
  state.spendMs = {};
  state.clock = 0;
  state.cooldownFor = null;
  state.propertyRecheck = {};
  state.propertyRechecks = [];
  state.backfillAllowed = [];
  state.blockScopes = [];
  state.deadlines = [];
  state.calls = [];
  state.blocks = [];
  state.rechecks = [];
  state.marked = [];
  state.touched = [];
  state.plan = null;
  state.failFor = null;
  state.timeBudgetFor = null;
  state.streakLookups = [];
});

describe("예약 보정 라우트 — 시간 몫으로 끊긴 연속 횟수(마지막 수정 작은 4)", () => {
  it("시간 몫으로 끊긴 대상만 연속 횟수를 세어 응답에 timeBudgetStreak 로 남긴다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.timeBudgetFor = ORG_B;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = (await (await POST(request())).json()) as { targets: Array<{ organizationId: string; timeBudgetStreak?: number }> };
    expect(state.streakLookups).toEqual([ORG_B]);
    expect(body.targets.find((t) => t.organizationId === ORG_B)?.timeBudgetStreak).toBe(3);
    expect(body.targets.find((t) => t.organizationId === HOME)?.timeBudgetStreak).toBeUndefined();
    expect(errors.mock.calls.some((c) => String(c[0]).includes("time budget streak"))).toBe(true);
  });
});

describe("예약 보정 라우트 — 대상 몫을 안쪽까지(수정 E)", () => {
  it("숙소 다시 보기 · 예약 보정에 그 대상의 마감을 넘긴다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    await POST(request());
    expect(state.deadlines.length).toBeGreaterThanOrEqual(5);
    const work = state.deadlines.filter((d) => !d.step.startsWith("credential:"));
    for (const d of work) expect(Number.isFinite(d.deadlineMs)).toBe(true);
    expect(state.deadlines.map((d) => d.step)).toContain(`recheck:${ORG_B}`);
    // 세 번째 수정 · 중간 — 대상을 도는 연결 자격(토큰 refresh)도 그 대상 몫을 안다(쿨다운만 보는 건너뛰기 확인은 DB 만 읽어 몫 없음).
    for (const org of [ORG_B, ORG_C]) {
      expect(state.deadlines.some((d) => d.step === `credential:${org}` && Number.isFinite(d.deadlineMs))).toBe(true);
    }
  });
});

describe("예약 보정 라우트 — 대상마다", () => {
  it("env 는 자격 범위 밖 · 기본 회사로 회사 범위, 연결은 범위 안 · 그 회사로", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.calls).toEqual([
      { org: HOME, credential: null },
      { org: ORG_B, credential: CONN_B },
      { org: ORG_C, credential: CONN_C },
    ]);
    expect(state.blocks).toEqual(state.calls);
    const body = (await response.json()) as { mode: string; targets: Array<{ kind: string; integrationId: string | null }> };
    expect(body.mode).toBe("multi_target");
    expect(body.targets.map((t) => t.integrationId)).toEqual([null, CONN_B, CONN_C]);
    expect(state.rechecks).toEqual(state.calls);
    expect(JSON.stringify(body)).not.toContain("never-printed");
  });

  it("한 연결이 실패해도 다음 연결은 돈다 → 207", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.failFor = ORG_B;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await POST(request());
    spy.mockRestore();
    expect(response.status).toBe(207);
    expect(state.calls.map((c) => c.org)).toEqual([HOME, ORG_B, ORG_C]);
    const body = (await response.json()) as { ok: boolean; targets: Array<{ status: number }> };
    expect(body.ok).toBe(false);
    expect(body.targets.map((t) => t.status)).toEqual([200, 500, 200]);
  });

  it("env 대상은 다른 회사의 「확인 못 함」 예약을 건드리지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = { targets: [{ kind: "env", organizationId: HOME }], skipped: [] };
    state.marked = [
      { organizationId: HOME, bookingId: "1001" },
      { organizationId: ORG_B, bookingId: "2002" },
    ];
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.touched).toEqual([{ organizationId: HOME, bookingId: "1001" }]);
  });

  it("아무것도 안 돌았는데 건너뜀이 있으면 초록이 아니다(207 · ok:false)", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = { targets: [], skipped: [{ organizationId: HOME, integrationId: CONN_B, reason: "needs_reconnect" }] };
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(await response.json()).toMatchObject({ ok: false, mode: "no_targets" });
  });

  it("돌았어도 건너뛴 대상이 있으면 207 · ok:false", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = {
      targets: [{ kind: "env", organizationId: HOME }],
      skipped: [{ organizationId: ORG_B, integrationId: CONN_B, reason: "needs_reconnect" }],
    };
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect((await response.json()) as { ok: boolean }).toMatchObject({ ok: false });
  });

  it("대상도 건너뜀도 없으면(Beds24 안 씀) 200 그대로", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = { targets: [], skipped: [] };
    const response = await POST(request());
    expect(response.status).toBe(200);
  });
});

describe("0-C-2b-2 ⑧ · ⑥ 대상마다 시간 몫 · 돌아가며 순서 · 연결 쿨다운", () => {
  it("실행마다 시작 대상이 밀린다(6시간 한 칸)", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    vi.spyOn(Date, "now").mockReturnValue(6 * 60 * 60 * 1000 + 1);
    await POST(request());
    expect(state.calls.map((c) => c.org)).toEqual([ORG_B, ORG_C, HOME]);
  });

  it("앞 대상이 시간을 다 쓰면 뒤 대상은 돌지 않고 time_budget 으로 남는다 · 응답과 보정 기록에 남긴다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.spendMs[HOME] = 41_000;
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(state.calls.map((c) => c.org)).toEqual([HOME]);
    // 마감을 넘긴 대상은 막힌 날 동기화를 건너뛴다.
    expect(state.blocks).toEqual([]);
    const body = (await response.json()) as { ok: boolean; targets: Array<{ organizationId: string; skipped?: string; timedOut?: boolean }> };
    expect(body.ok).toBe(false);
    expect(body.targets.map((t) => [t.organizationId, t.skipped ?? null, t.timedOut ?? false])).toEqual([
      [HOME, null, true],
      [ORG_B, "time_budget", false],
      [ORG_C, "time_budget", false],
    ]);
    expect(state.events).toEqual([
      { organizationId: HOME, httpStatus: 200, modes: ["timed_out"] },
      // 건너뛴 대상은 「성공」으로 세지 않는다(자동화 관제실 · pg_cron 은 http_status < 400 을 성공으로 본다).
      { organizationId: ORG_B, httpStatus: 503, modes: ["target_skipped", "time_budget"] },
      { organizationId: ORG_C, httpStatus: 503, modes: ["target_skipped", "time_budget"] },
    ]);
  });

  it("쿨다운 중인 연결은 건너뛰고(cooldown) 다른 회사는 돈다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.cooldownFor = CONN_B;
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(state.calls.map((c) => c.org)).toEqual([HOME, ORG_C]);
    const body = (await response.json()) as { targets: Array<{ organizationId: string; skipped?: string }> };
    expect(body.targets.find((t) => t.organizationId === ORG_B)?.skipped).toBe("cooldown");
    expect(state.events).toContainEqual({ organizationId: ORG_B, httpStatus: 429, modes: ["target_skipped", "cooldown"] });
  });
});

describe("0-C-2b-2 ⑦ 연결 대상은 돌기 전에 숙소 다시 보기", () => {
  it("연결 대상만(그 연결 범위 안) 숙소를 다시 본다 — env 는 보지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    await POST(request());
    expect(state.propertyRechecks).toEqual([
      { org: ORG_B, integration: CONN_B, credential: CONN_B },
      { org: ORG_C, integration: CONN_C, credential: CONN_C },
    ]);
  });

  it("못 보는 숙소가 있으면 보이는 숙소로만 보정 · 막힌 날, 「확인 못 함」 다시 읽기는 건너뜀(없음 → 취소 방지) · 기록", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.propertyRecheck[CONN_B] = { ok: true, allowedPropertyIds: ["1"], missingPropertyIds: ["2"] };
    const response = await POST(request());
    expect(state.backfillAllowed.find((c) => c.org === ORG_B)?.allowed).toEqual(["1"]);
    expect(state.blockScopes.find((c) => c.org === ORG_B)?.only).toEqual(["1"]);
    expect(state.rechecks.map((r) => r.org)).toEqual([HOME, ORG_C]);
    const body = (await response.json()) as { targets: Array<{ organizationId: string; missingPropertyIds?: string[] }> };
    expect(body.targets.find((t) => t.organizationId === ORG_B)?.missingPropertyIds).toEqual(["2"]);
    expect(state.events).toContainEqual({ organizationId: ORG_B, httpStatus: 200, modes: ["properties_missing"] });
    // 다른 대상은 좁히지 않는다
    expect(state.backfillAllowed.find((c) => c.org === ORG_C)?.allowed).toBeUndefined();
  });

  it("숙소가 다 보여도 「확인 못 함」 다시 읽기는 그 연결이 보는 숙소로만(수정 작은 6) · env 대상은 좁히지 않음", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.propertyRecheck[CONN_B] = { ok: true, allowedPropertyIds: ["1", "2"], missingPropertyIds: [] };
    await POST(request());
    expect(state.rechecks.find((r) => r.org === ORG_B)?.allowed).toEqual(["1", "2"]);
    expect(state.rechecks.find((r) => r.org === HOME)?.allowed).toBeUndefined();
  });

  it("보이는 숙소가 하나도 없으면 막힌 날 동기화는 부르지 않는다(빈 목록 = 전부로 읽히지 않게)", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.propertyRecheck[CONN_B] = { ok: true, allowedPropertyIds: [], missingPropertyIds: ["1", "2"] };
    await POST(request());
    expect(state.backfillAllowed.find((c) => c.org === ORG_B)?.allowed).toEqual([]);
    expect(state.blocks.map((b) => b.org)).toEqual([HOME, ORG_C]);
  });

  it("숙소 목록을 못 읽으면 그 연결은 이번에 돌지 않는다(쓰지 않음) · 실패로 기록 · 다른 회사는 돈다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.propertyRecheck[CONN_B] = { ok: false, error: "properties_unavailable" };
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(state.calls.map((c) => c.org)).toEqual([HOME, ORG_C]);
    expect(state.events).toContainEqual({ organizationId: ORG_B, httpStatus: 503, modes: ["property_recheck_failed"] });
  });
});
