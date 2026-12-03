import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { currentBeds24Credential } from "@/lib/beds24/credential-context";
import type { GuestMessagesTarget } from "@/lib/beds24/sync-targets";
import type { ReconcileResult } from "@/lib/guest-messages/reconcile";

/**
 * 0-C-2b-1 — 손님 메시지 보정 조회를 대상마다. env 대상은 기본 회사로 떨어뜨리고, 연결 대상은 그 연결의 자격 범위 안에서
 * 그 연결 회사로만. 하나가 던져도 다음 대상은 돈다. 예전 BEDS24_DEFAULT_ORGANIZATION_ID 는 읽지 않는다.
 */

vi.mock("server-only", () => ({}));

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ORG_C = "cccccccc-0000-4000-8000-000000000003";
const CONN_B = "0c2b1000-0000-4000-8000-00000000000b";
const CONN_C = "0c2b1000-0000-4000-8000-00000000000c";

const state = vi.hoisted(() => ({
  targets: [] as unknown[],
  calls: [] as Array<{ orgs: string[]; credential: string | null; baseUrl: unknown }>,
  throwFor: null as string | null,
  deadlines: [] as Array<number | undefined>,
  clock: 0,
  spendMs: {} as Record<string, number>,
}));

vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveGuestMessagesTargets: vi.fn(async () => ({ targets: state.targets, skipped: [{ organizationId: ORG_C, reason: "no_connection" }] })),
  beds24IntegrationCredential: (organizationId: string, integrationId: string) => ({
    organizationId,
    integrationId,
    baseUrl: "https://beds24.test/v2",
    resolveToken: async () => ({ ok: true, token: "never-printed" }),
  }),
}));

function result(org: string, inserted: number, over: Partial<ReconcileResult> = {}): ReconcileResult {
  return {
    attempted: true,
    skipped: null,
    pages: 1,
    fetched: inserted,
    stoppedEarly: null,
    creditsRemaining: 500,
    organizations: { [org]: { inserted, merged: 0 } },
    otherOrganization: 0,
    noOrganization: 0,
    organizationMismatch: 0,
    failedBookings: 0,
    assumedUtcTimes: 0,
    ...over,
  };
}

vi.mock("@/lib/guest-messages/reconcile", () => ({
  reconcileGuestMessages: vi.fn(
    async (orgs: string[], deps: { baseUrl?: unknown; deadlineMs?: number }) => {
    const credential = currentBeds24Credential();
    state.calls.push({ orgs, credential: credential?.integrationId ?? null, baseUrl: deps.baseUrl });
    state.deadlines.push(deps.deadlineMs);
    state.clock += state.spendMs[orgs[0]] ?? 0;
    if (state.throwFor && orgs.includes(state.throwFor)) throw new Error("boom");
    return result(orgs[0], orgs[0] === HOME ? 2 : 1, { creditsRemaining: orgs[0] === HOME ? 900 : 300 });
  }),
  isReconcileFailure: () => false,
}));

import { mergeReconcileResults, reconcileGuestMessagesByTarget } from "@/lib/guest-messages/reconcile-targets";

const supabase = {} as never;

beforeEach(() => {
  vi.restoreAllMocks();
  // 돌아가며 순서(0-C-2b-2)의 회전 수 0 — 계획 순서 그대로.
  vi.spyOn(Date, "now").mockReturnValue(0);
  vi.spyOn(performance, "now").mockImplementation(() => state.clock);
  state.calls = [];
  state.deadlines = [];
  state.clock = 0;
  state.spendMs = {};
  state.throwFor = null;
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", ORG_C);
});
afterAll(() => {
  vi.unstubAllEnvs();
});

describe("reconcileGuestMessagesByTarget", () => {
  it("env 는 기본 회사 범위, 연결은 그 연결 범위 안 · 그 회사로만(손님 메시지는 기본 회사로 떨어뜨리지 않음)", async () => {
    state.targets = [
      { kind: "env", organizationIds: [HOME], fallbackOrganizationId: HOME },
      { kind: "integration", organizationId: ORG_B, integrationId: CONN_B, use: "guest_messages" },
    ] satisfies GuestMessagesTarget[];
    const run = await reconcileGuestMessagesByTarget([HOME, ORG_B, ORG_C], { supabase });
    expect(state.calls).toEqual([
      { orgs: [HOME], credential: null, baseUrl: undefined },
      { orgs: [ORG_B], credential: CONN_B, baseUrl: "https://beds24.test/v2" },
    ]);
    expect(run.failedTargets).toBe(0);
    expect(run.skipped).toEqual([{ organizationId: ORG_C, reason: "no_connection" }]);
    expect(run.result.organizations).toEqual({
      [HOME]: { inserted: 2, merged: 0 },
      [ORG_B]: { inserted: 1, merged: 0 },
      [ORG_C]: { inserted: 0, merged: 0 },
    });
    expect(run.result.pages).toBe(2);
    expect(run.result.creditsRemaining).toBe(300);
    expect(run.result.skipped).toBeNull();
    // 범위가 끝나면 자격은 남지 않는다
    expect(currentBeds24Credential()).toBeUndefined();
  });

  it("한 연결이 던져도 다음 연결은 돈다 · 실패 수로 남긴다", async () => {
    state.targets = [
      { kind: "integration", organizationId: ORG_B, integrationId: CONN_B, use: "guest_messages" },
      { kind: "integration", organizationId: ORG_C, integrationId: CONN_C, use: "primary" },
    ] satisfies GuestMessagesTarget[];
    state.throwFor = ORG_B;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const run = await reconcileGuestMessagesByTarget([ORG_B, ORG_C], { supabase });
    spy.mockRestore();
    expect(state.calls.map((c) => c.credential)).toEqual([CONN_B, CONN_C]);
    expect(run.failedTargets).toBe(1);
    expect(run.result.organizations[ORG_C]).toEqual({ inserted: 1, merged: 0 });
  });

  it("대상이 없으면 missing_env 건너뜀(지금 확인하기 화면의 「연결 안 됨」)", async () => {
    state.targets = [];
    const run = await reconcileGuestMessagesByTarget([ORG_C], { supabase });
    expect(state.calls).toEqual([]);
    expect(run.result.skipped).toBe("missing_env");
  });
});

describe("0-C-2b-2 ⑧ 손님 메시지 보정 — 대상마다 시간 몫 · 돌아가며 순서", () => {
  const three = [
    { kind: "env", organizationIds: [HOME], fallbackOrganizationId: HOME },
    { kind: "integration", organizationId: ORG_B, integrationId: CONN_B, use: "guest_messages" },
    { kind: "integration", organizationId: ORG_C, integrationId: CONN_C, use: "primary" },
  ] satisfies GuestMessagesTarget[];

  it("대상마다 자기 마감(몫)을 받는다 — 남은 시간을 남은 대상 수로 나눔", async () => {
    state.targets = three;
    await reconcileGuestMessagesByTarget([HOME, ORG_B, ORG_C], { supabase });
    // 앞 대상이 시간을 안 썼으면 남은 45초를 남은 둘이 나눈다.
    expect(state.deadlines).toEqual([15_000, 22_500, 45_000]);
  });

  it("15분마다 시작 대상이 한 칸씩 밀린다", async () => {
    state.targets = three;
    vi.spyOn(Date, "now").mockReturnValue(15 * 60 * 1000 + 5);
    await reconcileGuestMessagesByTarget([HOME, ORG_B, ORG_C], { supabase });
    expect(state.calls.map((c) => c.orgs[0])).toEqual([ORG_B, ORG_C, HOME]);
  });

  it("앞 대상이 시간을 다 쓰면 뒤 대상은 돌지 않고 timeBudgetSkipped 로 남는다(실패로 세지 않음)", async () => {
    state.targets = three;
    state.spendMs[HOME] = 41_000;
    const run = await reconcileGuestMessagesByTarget([HOME, ORG_B, ORG_C], { supabase });
    expect(state.calls.map((c) => c.orgs[0])).toEqual([HOME]);
    expect(run.failedTargets).toBe(0);
    expect(run.timeBudgetSkipped).toEqual([ORG_B, ORG_C]);
  });
});

describe("mergeReconcileResults", () => {
  it("모두 건너뛰면 첫 건너뜀 · 토큰 실패는 하나라도 있으면 남긴다", () => {
    expect(mergeReconcileResults([HOME], [result(HOME, 0, { skipped: "cooldown" }), result(ORG_B, 0, { skipped: "paused" })]).skipped).toBe(
      "cooldown",
    );
    expect(mergeReconcileResults([HOME], [result(HOME, 1), result(ORG_B, 0, { skipped: "token" })]).skipped).toBe("token");
    expect(mergeReconcileResults([HOME], [result(HOME, 1), result(ORG_B, 0, { skipped: "cooldown" })]).skipped).toBeNull();
  });
});
