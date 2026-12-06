import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("no env in tests");
  },
}));

import {
  PRICE_JOB_STALE_WAIT_MS,
  planPriceJobOrganizations,
  queuedPriceJobOrganizations,
  runNextScopedPriceJob,
  type ScopedPriceJobDeps,
} from "@/lib/beds24/price-job-targets";
import type { PriceJobOutcome } from "@/lib/beds24/price-job-worker";

/**
 * 0-C-2b-2 ⑨ — 가격 작업 워커는 작업의 회사 자격 안에서만 Beds24 를 부른다.
 *  - 크론 · 킥(회사 지정 없음)은 대기 작업이 있는 회사를 오래된 순으로 돌며, 그 회사 자격 범위 안에서 그 회사 작업만 집는다.
 *  - 한 회사가 쿨다운 · 잠금이면 다음 회사로 넘어간다(바쁜 회사 하나가 다른 회사를 막지 않는다).
 *  - 연결이 없는 회사 작업은 env 토큰으로 보내지 않고 건너뛴다.
 */

const sent = (jobId: string): PriceJobOutcome => ({
  ran: true,
  jobId,
  status: "completed",
  coalescedJobIds: [],
  succeeded: 1,
  failed: 0,
});

function deps(over: Partial<ScopedPriceJobDeps> & { scopes: Record<string, string | null> }) {
  const calls: Array<{ org: string; scope: string }> = [];
  const d: ScopedPriceJobDeps = {
    queuedOrganizations: async () => ["a", "b"],
    organizationState: async (org) =>
      over.scopes[org] === null || over.scopes[org] === undefined ? { kind: "none", reason: "no_connection" } : { kind: "ready" },
    dropJobs: async () => {},
    expireStaleJobs: async () => 0,
    withOrganization: async (org, fn) => {
      const scope = over.scopes[org];
      if (scope === null || scope === undefined) return { ok: false, reason: "no_connection" };
      return { ok: true, value: await fn() };
    },
    runForOrganization: async (org) => {
      calls.push({ org, scope: over.scopes[org] ?? "none" });
      return sent(`job-${org}`);
    },
    ...over,
  };
  return { d, calls };
}

describe("0-C-2b-2 ⑨ runNextScopedPriceJob", () => {
  it("회사를 지정하면 그 회사만, 그 회사 자격 범위 안에서 돈다", async () => {
    const { d, calls } = deps({ scopes: { a: "integration:a1", b: "env" } });
    const outcome = await runNextScopedPriceJob({ organizationId: "b" }, d);
    expect(outcome).toMatchObject({ ran: true, jobId: "job-b" });
    expect(calls).toEqual([{ org: "b", scope: "env" }]);
  });

  it("앞 회사가 쿨다운이면 다음 회사 작업을 보낸다", async () => {
    const { d, calls } = deps({
      scopes: { a: "integration:a1", b: "integration:b1" },
      runForOrganization: async (org) => {
        calls.push({ org, scope: "x" });
        return org === "a" ? { ran: false, reason: "cooldown" } : sent("job-b");
      },
    });
    expect(await runNextScopedPriceJob({}, d)).toMatchObject({ ran: true, jobId: "job-b" });
    expect(calls.map((c) => c.org)).toEqual(["a", "b"]);
  });

  it("연결이 없는 회사는 건너뛰고(보내지 않음) 다음 회사로", async () => {
    const { d, calls } = deps({ scopes: { a: null, b: "env" } });
    expect(await runNextScopedPriceJob({}, d)).toMatchObject({ ran: true, jobId: "job-b" });
    expect(calls.map((c) => c.org)).toEqual(["b"]);
  });

  it("아무 회사도 못 돌면 마지막 이유 — 연결이 없으면 no_connection, 대기가 없으면 empty", async () => {
    expect(await runNextScopedPriceJob({}, deps({ scopes: { a: null, b: null } }).d)).toEqual({
      ran: false,
      reason: "no_connection",
    });
    expect(
      await runNextScopedPriceJob({}, deps({ scopes: {}, queuedOrganizations: async () => [] }).d),
    ).toEqual({ ran: false, reason: "empty" });
  });

  it("쿨다운 · 잠금 이유는 empty 보다 앞선다(왜 안 도는지 보이게)", async () => {
    const { d } = deps({
      scopes: { a: "env", b: "integration:b1" },
      runForOrganization: async (org) => (org === "a" ? { ran: false, reason: "lock_busy" } : { ran: false, reason: "empty" }),
    });
    expect(await runNextScopedPriceJob({}, d)).toEqual({ ran: false, reason: "lock_busy" });
  });
});

describe("0-C-2b-2 수정 A — 틱이 못 돌 회사 작업에 막히지 않는다", () => {
  it("연결 없는 회사 작업은 큐에서 빼고(no_connection), 다시 연결 필요 · 쿨다운은 남기되 세지 않는다", async () => {
    const dropped: Array<[string, string]> = [];
    const { d } = deps({
      scopes: {},
      queuedOrganizations: async () => ["gone", "broken", "busy", "ok"],
      organizationState: async (org) =>
        org === "gone"
          ? { kind: "none", reason: "no_connection" }
          : org === "broken"
            ? { kind: "none", reason: "needs_reconnect" }
            : org === "busy"
              ? { kind: "cooldown" }
              : { kind: "ready" },
      dropJobs: async (org, reason) => {
        dropped.push([org, reason]);
      },
    });
    const plan = await planPriceJobOrganizations(d);
    expect(plan).toEqual({ ready: ["ok"], cooling: ["busy"], waiting: [{ organizationId: "broken", reason: "needs_reconnect" }], dropped: ["gone"] });
    expect(dropped).toEqual([["gone", "no_connection"]]);
  });

  it("다시 연결 필요로 기다리는 회사는 오래된(7일 넘은) 작업만 끝낸다 — 연결 없음 · 쿨다운 · 돌 회사는 건드리지 않는다(마지막 수정 2)", async () => {
    const expired: Array<[string, string]> = [];
    const { d } = deps({
      scopes: {},
      queuedOrganizations: async () => ["gone", "broken", "busy", "ok"],
      organizationState: async (org) =>
        org === "gone"
          ? { kind: "none", reason: "no_connection" }
          : org === "broken"
            ? { kind: "none", reason: "needs_reconnect" }
            : org === "busy"
              ? { kind: "cooldown" }
              : { kind: "ready" },
      expireStaleJobs: async (org, reason) => {
        expired.push([org, reason]);
        return 2;
      },
    });
    await planPriceJobOrganizations(d);
    expect(expired).toEqual([["broken", "needs_reconnect"]]);
    expect(PRICE_JOB_STALE_WAIT_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("돌 회사가 없으면 runForOrganization 을 부르지 않는다(쿨다운이면 cooldown)", async () => {
    const run = vi.fn(async () => sent("x"));
    const { d } = deps({
      scopes: {},
      queuedOrganizations: async () => ["busy"],
      organizationState: async () => ({ kind: "cooldown" }),
      runForOrganization: run,
    });
    expect(await runNextScopedPriceJob({}, d)).toEqual({ ran: false, reason: "cooldown" });
    expect(run).not.toHaveBeenCalled();
  });

  it("미리 고른 회사 목록(organizations)이 있으면 그 회사들만", async () => {
    const { d, calls } = deps({ scopes: { a: "env", b: "integration:b1" } });
    expect(await runNextScopedPriceJob({ organizations: ["b"] }, d)).toMatchObject({ ran: true, jobId: "job-b" });
    expect(calls.map((c) => c.org)).toEqual(["b"]);
  });

  it("대기 회사 고르기는 회사마다 — 한 회사가 앞 200줄을 다 차지해도 다른 회사를 찾는다", async () => {
    const rows = [...Array.from({ length: 250 }, () => "big"), "small", "tiny"];
    const queries: string[][] = [];
    const db = {
      from: () => {
        let excluded: string[] = [];
        let limit = Infinity;
        const chain = {
          select: () => chain,
          or: () => chain,
          order: () => chain,
          not: (_c: string, _op: string, list: string) => ((excluded = list.replace(/[()]/g, "").split(",")), chain),
          limit: (n: number) => ((limit = n), chain),
          then: (resolve: (v: unknown) => unknown) => {
            queries.push(excluded);
            const data = rows.filter((o) => !excluded.includes(o)).slice(0, limit).map((organization_id) => ({ organization_id }));
            return resolve({ data, error: null });
          },
        };
        return chain;
      },
    } as never;
    expect(await queuedPriceJobOrganizations(db)).toEqual(["big", "small", "tiny"]);
    expect(queries[1]).toEqual(["big"]);
  });
});

describe("2026-12-07 — 한 회사의 오류가 다른 회사를 막지 않는다", () => {
  it("a 회사 실행이 던져도 b 회사는 돈다(a 는 로그만)", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const { d, calls } = deps({
      scopes: { a: "integration:a1", b: "integration:b1" },
      runForOrganization: async (org) => {
        calls.push({ org, scope: "x" });
        if (org === "a") throw new Error("previous values read failed");
        return sent(`job-${org}`);
      },
    });
    expect(await runNextScopedPriceJob({}, d)).toMatchObject({ ran: true, jobId: "job-b" });
    expect(calls.map((call) => call.org)).toEqual(["a", "b"]);
    expect(errorLog).toHaveBeenCalled();
    errorLog.mockRestore();
  });

  it("아무 회사도 돌지 못하고 오류가 있었으면 그 오류를 다시 던진다(「지금 보내기」가 실패를 알 수 있게)", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const { d } = deps({
      scopes: { a: "integration:a1" },
      runForOrganization: async () => {
        throw new Error("boom");
      },
    });
    await expect(runNextScopedPriceJob({ organizationId: "a" }, d)).rejects.toThrow("boom");
    errorLog.mockRestore();
  });
});
