import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { processBeds24PriceWebhook } from "@/lib/beds24/price-webhook";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";
import type { Database } from "@/types/database";

/**
 * 옛 주소(home) 가격 배달 — 회사 id 없이 온다. 방 찾기는 기본 회사 방으로만 하고,
 * 기본 회사를 모르면 전체에서 찾지 않고 건너뛴다(12-07 감사 Fix 1).
 */
const HOME = "00000000-0000-4000-8000-0000000000a1";

type Call = { table: string; filters: Array<[string, unknown]> };

function fakeSupabase(calls: Call[]) {
  const from = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        call.filters.push([column, value]);
        return chain;
      },
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient<Database>;
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetPlatformHomeWarningForTests();
});

describe("processBeds24PriceWebhook — 회사 id 없는 배달", () => {
  it("기본 회사의 방에서만 찾는다", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
    vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: Call[] = [];
    const result = await processBeds24PriceWebhook({ body: { roomId: "440617" }, supabase: fakeSupabase(calls) });
    expect(result).toEqual({ handled: false, reason: "unknown_room" });
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe("rooms");
    expect(calls[0].filters).toContainEqual(["organization_id", HOME]);
  });

  it("기본 회사를 모르면 전체에서 찾지 않는다", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls: Call[] = [];
    const result = await processBeds24PriceWebhook({ body: { roomId: "440617" }, supabase: fakeSupabase(calls) });
    expect(result).toEqual({ handled: false, reason: "home_unresolved" });
    expect(calls).toHaveLength(0);
  });

  it("연결 주소는 받은 회사로 찾는다", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = "00000000-0000-4000-8000-0000000000b2";
    const calls: Call[] = [];
    await processBeds24PriceWebhook({ body: { roomId: "440617" }, supabase: fakeSupabase(calls), organizationId: other });
    expect(calls[0].filters).toContainEqual(["organization_id", other]);
    expect(calls[0].filters).not.toContainEqual(["organization_id", HOME]);
  });
});
