import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  caps: { orgCapMicroUsd: 50_000_000, platformCapMicroUsd: 500_000_000 } as { orgCapMicroUsd: number; platformCapMicroUsd: number } | "throw",
}));
vi.mock("@/lib/guest-messages/ai-assist-server", () => ({
  assistCapReached: async () => false,
  guestAiCapsFor: async () => {
    if (state.caps === "throw") throw new Error("caps");
    return state.caps;
  },
}));

import { reserveYuraRun } from "@/lib/ai/run-budget";

/** 「유라에게 묻기」 Y2 — 유라 예약(보호선 · 하루 한도). DB 함수의 답을 그대로 가른다. 문서 51b §5-1. */

const ORG = "00000000-0000-4000-8000-00000000000a";
const USER = "10000000-0000-4000-8000-000000000001";
const RUN = "40000000-0000-4000-8000-000000000001";
// 도쿄 2026-12-22 08:00 = 뉴욕 2026-12-21 18:00
const NOW = new Date("2026-12-21T23:00:00.000Z");

type RpcResult = { data: unknown; error: { code: string } | null };
function service(result: RpcResult, timezone: string | null | "fail" = "Asia/Tokyo") {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const orgQuery = {
    eq: () => orgQuery,
    maybeSingle: async () => (timezone === "fail" ? { data: null, error: { code: "57014" } } : { data: { timezone }, error: null }),
    select: () => orgQuery,
  };
  const client = {
    from: () => orgQuery,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ args, name });
      return result;
    },
  };
  return { calls, client: client as never };
}
const input = { kind: "yura_chat" as const, now: NOW, organizationId: ORG, reserveMicroUsd: 80_000, userId: USER };

beforeEach(() => {
  state.caps = { orgCapMicroUsd: 50_000_000, platformCapMicroUsd: 500_000_000 };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("유라 예약", () => {
  it("줄이 생기면 그 id 를 준다 — 사람 · 종류 · 한도 · 회사 날짜의 하루 시작을 DB 함수에 넘긴다", async () => {
    const { calls, client } = service({ data: { run_id: RUN }, error: null });
    expect(await reserveYuraRun(client, input)).toEqual({ ok: true, runId: RUN });
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("yura_run_reserve");
    expect(calls[0].args).toMatchObject({
      p_day_start: "2026-12-21T15:00:00.000Z",
      p_kind: "yura_chat",
      p_org_cap_micro_usd: 50_000_000,
      p_organization_id: ORG,
      p_platform_cap_micro_usd: 500_000_000,
      p_reserve_micro_usd: 80_000,
      p_user_id: USER,
    });
  });

  it("하루의 시작은 회사 시간대 기준이다", async () => {
    const { calls, client } = service({ data: { run_id: RUN }, error: null }, "America/New_York");
    await reserveYuraRun(client, input);
    expect(calls[0].args.p_day_start).toBe("2026-12-21T05:00:00.000Z");
  });

  it("회사 시간대를 읽지 못하거나 값이 이상하면 플랫폼 기본 시간대로 센다", async () => {
    for (const tz of ["fail", "Mars/Olympus", null] as const) {
      const { calls, client } = service({ data: { run_id: RUN }, error: null }, tz);
      expect((await reserveYuraRun(client, input)).ok).toBe(true);
      expect(calls[0].args.p_day_start).toBe("2026-12-21T15:00:00.000Z");
    }
  });

  it.each(["yura_guard_reached", "yura_daily_reached", "cap_reached", "not_member"] as const)("DB 가 %s 로 거절하면 그 이유 그대로", async (reason) => {
    const { client } = service({ data: { reason }, error: null });
    expect(await reserveYuraRun(client, input)).toEqual({ ok: false, reason });
  });

  it("회사 한도가 0 이면 DB 를 부르지 않고 cap_zero", async () => {
    state.caps = { orgCapMicroUsd: 0, platformCapMicroUsd: 500_000_000 };
    const { calls, client } = service({ data: { run_id: RUN }, error: null });
    expect(await reserveYuraRun(client, input)).toEqual({ ok: false, reason: "cap_zero" });
    expect(calls).toEqual([]);
  });

  it("DB 오류 · 모르는 답 · 한도 읽기 실패는 failed — 통과로 보지 않는다", async () => {
    expect(await reserveYuraRun(service({ data: null, error: { code: "57014" } }).client, input)).toEqual({ ok: false, reason: "failed" });
    expect(await reserveYuraRun(service({ data: { reason: "something_new" }, error: null }).client, input)).toEqual({ ok: false, reason: "failed" });
    expect(await reserveYuraRun(service({ data: null, error: null }).client, input)).toEqual({ ok: false, reason: "failed" });
    expect(await reserveYuraRun(service({ data: { run_id: "not-a-uuid" }, error: null }).client, input)).toEqual({ ok: false, reason: "failed" });
    state.caps = "throw";
    expect(await reserveYuraRun(service({ data: { run_id: RUN }, error: null }).client, input)).toEqual({ ok: false, reason: "failed" });
  });
});
