import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 수정(B · C) — env 토큰(기본 회사 Beds24 계정)으로 조용히 돌아가지 않기.
 *
 * - 회사 범위 고르기가 `none` 이면 부르지 않는다(기본 회사도 — 옮겨 담은 연결이 「다시 연결 필요」면 env 로 가지 않음).
 * - env 분기는 바깥 연결 범위를 비우고 기본 회사 이름으로 돈다(바깥 연결의 잠금 · 토큰이 새지 않게).
 * - env 토큰은 env 범위(runAsBeds24Env) 안에서만 나간다 — 범위 없이 기본 회사 hint 만 있으면 거절(마지막 수정 1a).
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("no db in tests");
  },
}));
vi.mock("next/server", () => ({
  after: () => {
    throw new Error("outside request scope");
  },
}));

import {
  currentBeds24ApiEnv,
  currentBeds24Credential,
  withBeds24Credential,
} from "@/lib/beds24/credential-context";
import { invalidateBeds24EnvAdoptCache, setBeds24EnvAdoptLookupForTests } from "@/lib/beds24/env-adopt-guard";
import { beds24Fetch, currentBeds24CreditScope, isBeds24RefusedResponse, runAsBeds24Env } from "@/lib/beds24/credit-ledger";
import { syncBeds24InventoryMinimumStay } from "@/lib/beds24/inventory-sync";
import {
  ensureBeds24OrganizationScope,
  inBeds24OrganizationScope,
  withBeds24OrganizationCredential,
} from "@/lib/beds24/sync-targets-server";

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
const CONN = "c0ffee00-0000-4000-8000-00000000000a";

const credential = (organizationId: string, integrationId: string) => ({
  organizationId,
  integrationId,
  baseUrl: "https://beds24.test",
  resolveToken: async () => ({ ok: true as const, token: "t" }),
});

/** `organization_integrations` 읽기만 흉내 — 회사로 거른 줄을 돌려준다. */
function db(rows: Array<{ id: string; organization_id: string; purpose: string; status: string }>) {
  return {
    from() {
      const filters: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => ((filters[column] = value), chain),
        neq: () => chain,
        order: () => chain,
        then: (resolve: (value: unknown) => unknown) =>
          resolve({
            data: rows.filter((r) => !filters.organization_id || r.organization_id === filters.organization_id),
            error: null,
          }),
      };
      return chain;
    },
  } as never;
}

const saved = { ...process.env };
beforeEach(() => {
  process.env.PLATFORM_HOME_ORGANIZATION_ID = HOME;
  process.env.BEDS24_API_BASE_URL = "https://beds24.test";
  process.env.BEDS24_API_REFRESH_TOKEN = "env-refresh";
  setBeds24EnvAdoptLookupForTests(async () => false);
});
afterEach(() => {
  process.env = { ...saved };
  setBeds24EnvAdoptLookupForTests(null);
  invalidateBeds24EnvAdoptCache();
});

describe("env 분기는 바깥 연결 범위를 비우고 기본 회사 이름으로", () => {
  it("runAsBeds24Env — 바깥 연결이 있어도 안에서는 연결 없음 · 사용량 회사 = 기본 회사", async () => {
    const seen = await withBeds24Credential(credential(OTHER, CONN), () =>
      runAsBeds24Env(HOME, async () => ({
        integrationId: currentBeds24Credential()?.integrationId ?? null,
        organizationId: currentBeds24CreditScope()?.organizationId ?? null,
      })),
    );
    expect(seen).toEqual({ integrationId: null, organizationId: HOME });
  });

  it("withBeds24OrganizationCredential(env) — 바깥 연결 범위가 새지 않는다", async () => {
    const out = await withBeds24Credential(credential(OTHER, CONN), () =>
      withBeds24OrganizationCredential(db([]), HOME, async () => currentBeds24Credential()?.integrationId ?? null),
    );
    expect(out).toEqual({ ok: true, value: null });
  });
});

describe("inBeds24OrganizationScope — none 이면 부르지 않는다", () => {
  it("연결 없는 다른 회사 → onNone(이유), fn 안 부름", async () => {
    const fn = vi.fn(async () => "ran");
    const out = await inBeds24OrganizationScope(db([]), OTHER, fn, (reason) => `none:${reason}`);
    expect(out).toBe("none:no_connection");
    expect(fn).not.toHaveBeenCalled();
  });

  it("기본 회사라도 옮겨 담은 연결이 「다시 연결 필요」면 env 로 가지 않는다", async () => {
    const fn = vi.fn(async () => "ran");
    const rows = [{ id: CONN, organization_id: HOME, purpose: "reservations", status: "needs_reconnect" }];
    const out = await inBeds24OrganizationScope(db(rows), HOME, fn, (reason) => `none:${reason}`);
    expect(out).toBe("none:needs_reconnect");
    expect(fn).not.toHaveBeenCalled();
  });

  it("기본 회사 + 연결 줄 없음 → env(범위 없이, 기본 회사 이름)", async () => {
    const out = await withBeds24Credential(credential(OTHER, CONN), () =>
      inBeds24OrganizationScope(
        db([]),
        HOME,
        async () => [currentBeds24Credential()?.integrationId ?? null, currentBeds24CreditScope()?.organizationId] as const,
        () => null,
      ),
    );
    expect(out).toEqual([null, HOME]);
  });

  it("연결이 있으면 그 연결 범위", async () => {
    const rows = [{ id: CONN, organization_id: OTHER, purpose: "reservations", status: "connected" }];
    const out = await inBeds24OrganizationScope(db(rows), OTHER, async () => currentBeds24Credential()?.integrationId, () => null);
    expect(out).toBe(CONN);
  });
});

describe("env 범위 밖에서는 env 토큰을 쓰지 않는다(마지막 수정 1a)", () => {
  it("범위 없이 기본 회사 hint 만 → 403, 부르지 않음 · env 범위 안 → 부름(연결 주소 아닌 env 주소)", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const bare = await beds24Fetch("https://beds24.test/bookings", {}, { organizationId: HOME }, fetchImpl as never);
    expect([bare.status, isBeds24RefusedResponse(bare)]).toEqual([403, true]);
    expect(fetchImpl).not.toHaveBeenCalled();
    const scoped = await withBeds24Credential(credential(OTHER, CONN), () =>
      runAsBeds24Env(HOME, async () => {
        const res = await beds24Fetch("https://beds24.test/bookings", {}, {}, fetchImpl as never);
        return { credential: currentBeds24Credential(), baseUrl: currentBeds24ApiEnv()?.baseUrl, status: res.status };
      }),
    );
    expect(scoped).toEqual({ credential: undefined, baseUrl: "https://beds24.test", status: 200 });
  });
});

describe("범위 없이 불리는 공용 동기화도 회사 범위로만(마지막 수정 1a — inventory-sync)", () => {
  it("연결 없는 다른 회사의 최소숙박 동기화 → Beds24 를 부르지 않고 no-scope 로 건너뜀", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const result = await syncBeds24InventoryMinimumStay(OTHER, "P1", db([]));
      expect(result.skipped).toEqual(["inventory:no-scope:no_connection"]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ensureBeds24OrganizationScope — 같은 회사 범위 안이면 다시 고르지 않고, 밖이면 골라 감싼다", async () => {
    const fromSpy = vi.fn();
    const noDb = { from: fromSpy } as never;
    const inEnv = await runAsBeds24Env(HOME, () => ensureBeds24OrganizationScope(noDb, HOME, async () => "same", () => "none"));
    const inConn = await withBeds24Credential(credential(OTHER, CONN), () =>
      ensureBeds24OrganizationScope(noDb, OTHER, async () => currentBeds24Credential()?.integrationId, () => "none"),
    );
    expect([inEnv, inConn]).toEqual(["same", CONN]);
    expect(fromSpy).not.toHaveBeenCalled();
    const outside = await withBeds24Credential(credential(OTHER, CONN), () =>
      ensureBeds24OrganizationScope(db([]), HOME, async () => [currentBeds24Credential()?.integrationId ?? null, currentBeds24CreditScope()?.organizationId], () => null),
    );
    expect(outside).toEqual([null, HOME]);
  });
});
