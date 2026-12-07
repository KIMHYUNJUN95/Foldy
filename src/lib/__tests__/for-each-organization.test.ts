/**
 * PMS 0-F — `forEachOrganization()` (문서 17 §3-5): 활성 조직만, 조직별 try/catch, 조직별 기록, 하나 실패가 다른 조직을 멈추지 않음.
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("테스트는 client 를 넘긴다");
  },
}));

import { forEachOrganization } from "@/lib/org-scope/for-each-organization";

function orgClient(rows: { id: string; name: string }[], error: { message: string } | null = null) {
  const filters: Array<[string, unknown]> = [];
  const ranges: Array<[number, number]> = [];
  const builder = {
    select: () => builder,
    eq: (col: string, value: unknown) => {
      filters.push([col, value]);
      return builder;
    },
    order: () => builder,
    range: (from: number, to: number) => {
      ranges.push([from, to]);
      return Promise.resolve({ data: error ? null : rows.slice(from, to + 1), error });
    },
  };
  const client = { from: () => builder } as unknown as SupabaseClient<Database>;
  return { client, filters, ranges };
}

const quietLogger = () => ({ info: vi.fn(), error: vi.fn() });

describe("forEachOrganization", () => {
  it("1000곳이 넘어도 나눠 끝까지 읽는다", async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: `org-${i}`, name: `O${i}` }));
    const { client, ranges } = orgClient(rows);
    let count = 0;
    await forEachOrganization(async () => {
      count += 1;
    }, { client, label: "test", logger: quietLogger() });
    expect(count).toBe(2500);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("fn 이 throw 대신 { error } 를 돌려주면 실패로 기록한다", async () => {
    const { client } = orgClient([{ id: "a", name: "A" }, { id: "b", name: "B" }]);
    const results = await forEachOrganization(
      async (org) => (org.id === "a" ? { data: null, error: { message: "boom" } } : { data: 1, error: null }),
      { client, label: "test", logger: quietLogger() },
    );
    expect(results.map((r) => r.ok)).toEqual([false, true]);
    expect(results[0]).toMatchObject({ ok: false, error: "boom" });
  });

  it("활성 조직만 읽고 조직마다 fn 을 부른다", async () => {
    const { client, filters } = orgClient([
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ]);
    const seen: string[] = [];
    const results = await forEachOrganization(
      async (org) => {
        seen.push(org.id);
        return org.name.toLowerCase();
      },
      { client, label: "test", logger: quietLogger() },
    );
    expect(filters).toContainEqual(["status", "active"]);
    expect(seen).toEqual(["a", "b"]);
    expect(results.map((r) => r.ok && r.value)).toEqual(["a", "b"]);
  });

  it("한 조직 실패가 다른 조직을 멈추지 않고, 조직별로 기록한다", async () => {
    const { client } = orgClient([
      { id: "a", name: "A" },
      { id: "b", name: "B" },
      { id: "c", name: "C" },
    ]);
    const logger = quietLogger();
    const results = await forEachOrganization(
      async (org) => {
        if (org.id === "b") throw new Error("boom");
        return 1;
      },
      { client, label: "test", logger },
    );
    expect(results.map((r) => [r.organizationId, r.ok])).toEqual([
      ["a", true],
      ["b", false],
      ["c", true],
    ]);
    const failed = results[1];
    expect(failed.ok === false && failed.error).toBe("boom");
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledTimes(2);
  });

  it("조직 목록을 못 읽으면 throw(조용히 0곳으로 넘어가지 않음)", async () => {
    const { client } = orgClient([], { message: "down" });
    await expect(forEachOrganization(async () => 1, { client, label: "test", logger: quietLogger() })).rejects.toThrow(
      /down/,
    );
  });
});
