import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveBeds24AccessToken } from "@/lib/beds24/access-token";
import {
  beds24ScopedName,
  currentBeds24ApiEnv,
  currentBeds24Credential,
  withBeds24Credential,
  type Beds24Credential,
} from "@/lib/beds24/credential-context";
import { resolveBeds24CreditContext } from "@/lib/beds24/credit-ledger";
import { readBeds24AccountCredit } from "@/lib/beds24/account-credit";
import { acquireBeds24Lock, activateBeds24Cooldown, getBeds24Cooldown, releaseBeds24Lock } from "@/lib/beds24/sync-locks";
import type { Database } from "@/types/database";

/**
 * 0-C-2b-1 연결별 자격 범위 — 범위 안의 모든 Beds24 호출이 그 연결의 토큰 · 크레딧 열쇠 · 잠금 이름을 쓴다.
 * 범위 밖(env 경로)은 지금 동작 그대로여야 한다(우리 회사가 연결 줄로 옮기기 전까지).
 */

const INTEGRATION = "0c2b1000-0000-4000-8000-000000000001";
const ORG = "aaaaaaaa-0000-4000-8000-000000000001";

function credential(overrides: Partial<Beds24Credential> = {}): Beds24Credential {
  return {
    organizationId: ORG,
    integrationId: INTEGRATION,
    baseUrl: "https://beds24.test/v2",
    resolveToken: async () => ({ ok: true, token: "connection-token" }),
    ...overrides,
  };
}

const ENV_KEYS = ["BEDS24_API_BASE_URL", "BEDS24_API_TOKEN", "BEDS24_API_REFRESH_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("credential context — 범위 밖은 env 그대로", () => {
  it("범위 밖: 현재 자격 없음 · env 토큰 · 이름 그대로", async () => {
    process.env.BEDS24_API_BASE_URL = "https://env.test/v2";
    process.env.BEDS24_API_TOKEN = "env-token";
    expect(currentBeds24Credential()).toBeUndefined();
    expect(await resolveBeds24AccessToken("t")).toEqual({ ok: true, token: "env-token" });
    expect(currentBeds24ApiEnv()?.baseUrl).toBe("https://env.test/v2");
    expect(beds24ScopedName("api_cooldown")).toBe("api_cooldown");
    expect(resolveBeds24CreditContext("https://env.test/v2/bookings", "GET").credentialKey).toBe("main");
  });

  it("범위 밖 · env 없음: 예전처럼 missing-env", async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    expect(await resolveBeds24AccessToken("t")).toEqual({ ok: false, skipped: "t:missing-env" });
    expect(currentBeds24ApiEnv()).toBeNull();
  });
});

describe("credential context — 범위 안은 그 연결", () => {
  it("토큰 · 주소 · 크레딧 열쇠 · 회사 · 잠금 이름이 모두 그 연결", async () => {
    process.env.BEDS24_API_BASE_URL = "https://env.test/v2";
    process.env.BEDS24_API_TOKEN = "env-token";
    await withBeds24Credential(credential(), async () => {
      expect(currentBeds24Credential()?.integrationId).toBe(INTEGRATION);
      expect(await resolveBeds24AccessToken("t")).toEqual({ ok: true, token: "connection-token" });
      expect(currentBeds24ApiEnv()?.baseUrl).toBe("https://beds24.test/v2");
      const ctx = resolveBeds24CreditContext("https://beds24.test/v2/bookings", "GET");
      expect(ctx.credentialKey).toBe(`integration:${INTEGRATION}`);
      expect(ctx.organizationId).toBe(ORG);
      expect(beds24ScopedName("api_cooldown")).toBe(`api_cooldown:${INTEGRATION}`);
    });
  });

  it("env 가 없어도 범위 안은 연결 주소로 돈다(다른 회사만 있는 환경)", async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    await withBeds24Credential(credential(), async () => {
      expect(currentBeds24ApiEnv()?.baseUrl).toBe("https://beds24.test/v2");
      expect(await resolveBeds24AccessToken("t")).toEqual({ ok: true, token: "connection-token" });
    });
  });

  it("연결 토큰 실패는 그대로 돌려준다(env 로 넘어가지 않는다)", async () => {
    process.env.BEDS24_API_BASE_URL = "https://env.test/v2";
    process.env.BEDS24_API_TOKEN = "env-token";
    const cred = credential({ resolveToken: async () => ({ ok: false, skipped: "integration:needs_reconnect" }) });
    await withBeds24Credential(cred, async () => {
      expect(await resolveBeds24AccessToken("t")).toEqual({ ok: false, skipped: "integration:needs_reconnect" });
    });
  });

  it("호출 지점이 준 열쇠(연결 갱신 자체)는 범위보다 이긴다", async () => {
    await withBeds24Credential(credential(), async () => {
      const other = "integration:0c2b1000-0000-4000-8000-0000000000ff";
      expect(resolveBeds24CreditContext("https://x/v2/authentication/token", "GET", { credentialKey: other }).credentialKey).toBe(other);
    });
  });
});

type RpcCall = { fn: string; args: Record<string, unknown> };
function fakeLocksClient(row: { expires_at: string; reason?: string | null; metadata?: unknown } | null = null) {
  const rpcCalls: RpcCall[] = [];
  const eqNames: string[] = [];
  const upserts: Array<Record<string, unknown>> = [];
  const select = () => {
    const chain = {
      eq: (_col: string, value: string) => {
        eqNames.push(value);
        return chain;
      },
      maybeSingle: async () => ({ data: row, error: null }),
    };
    return chain;
  };
  const client = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: true, error: null };
    }),
    from: () => ({
      select,
      upsert: async (value: Record<string, unknown>) => {
        upserts.push(value);
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient<Database>;
  return { client, rpcCalls, eqNames, upserts };
}

describe("잠금 · 쿨다운 · 계정 크레딧 — 연결별 이름", () => {
  it("범위 밖: beds24_try_lock · api_cooldown · account_credit 그대로", async () => {
    const { client, rpcCalls, eqNames, upserts } = fakeLocksClient();
    await acquireBeds24Lock(client, "rates_sync", "t", 1000);
    await releaseBeds24Lock(client, "rates_sync", "id-1");
    await getBeds24Cooldown(client);
    await readBeds24AccountCredit(client);
    await activateBeds24Cooldown(client, { reason: "rate_limit", resetInSec: 30 });
    expect(rpcCalls[0]).toMatchObject({ fn: "beds24_try_lock", args: { p_name: "rates_sync" } });
    expect(rpcCalls[1]).toMatchObject({ fn: "beds24_release_lock", args: { p_name: "rates_sync" } });
    expect(eqNames).toEqual(["api_cooldown", "account_credit"]);
    expect(upserts[0]).toMatchObject({ name: "api_cooldown" });
    expect(upserts[0]).not.toHaveProperty("integration_id");
  });

  it("범위 안: 연결 잠금 RPC · '<이름>:<연결 id>' · integration_id 를 단다", async () => {
    const { client, rpcCalls, eqNames, upserts } = fakeLocksClient();
    await withBeds24Credential(credential(), async () => {
      await acquireBeds24Lock(client, "rates_sync", "t", 1000);
      await releaseBeds24Lock(client, "rates_sync", "id-1");
      await getBeds24Cooldown(client);
      await readBeds24AccountCredit(client);
      await activateBeds24Cooldown(client, { reason: "rate_limit", resetInSec: 30 });
    });
    expect(rpcCalls[0]).toMatchObject({
      fn: "beds24_try_integration_lock",
      args: { p_integration_id: INTEGRATION, p_name: "rates_sync", p_locked_by: "t", p_ttl_ms: 1000 },
    });
    expect(rpcCalls[1]).toMatchObject({ fn: "beds24_release_lock", args: { p_name: `rates_sync:${INTEGRATION}` } });
    expect(eqNames).toEqual([`api_cooldown:${INTEGRATION}`, `account_credit:${INTEGRATION}`]);
    expect(upserts[0]).toMatchObject({ name: `api_cooldown:${INTEGRATION}`, integration_id: INTEGRATION });
  });
});
