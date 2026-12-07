import { beforeEach, describe, expect, it, vi } from "vitest";

// 모든 체인 호출을 기록하는 가짜 서비스 클라이언트 — 조직 조건이 실제로 붙는지만 본다.
const calls: Array<{ method: string; args: unknown[] }> = [];
function chain(): unknown {
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
        }
        return (...args: unknown[]) => {
          calls.push({ method: prop, args });
          return proxy;
        };
      },
    },
  );
  return proxy;
}
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => chain() }));

import {
  clearOccurrenceState,
  clearSkippedOccurrenceState,
  occurrenceStatesForTask,
  releaseAbsorbedOccurrences,
  resolvedOccurrenceDates,
} from "@/lib/task-occurrences";

const ORG = "org-1";
const orgEqs = () => calls.filter((c) => c.method === "eq" && c.args[0] === "organization_id");

describe("task_occurrence_state 쿼리는 조직 조건을 단다 (PMS 0-F 3단계)", () => {
  beforeEach(() => {
    calls.length = 0;
  });
  it("clearOccurrenceState", async () => {
    await clearOccurrenceState("t1", "2026-12-01", ORG);
    expect(orgEqs().map((c) => c.args[1])).toEqual([ORG]);
  });
  it("clearSkippedOccurrenceState", async () => {
    await clearSkippedOccurrenceState("t1", "2026-12-01", ORG);
    expect(orgEqs().map((c) => c.args[1])).toEqual([ORG]);
  });
  it("resolvedOccurrenceDates", async () => {
    await resolvedOccurrenceDates("t1", ORG);
    expect(orgEqs().map((c) => c.args[1])).toEqual([ORG]);
  });
  it("occurrenceStatesForTask", async () => {
    await occurrenceStatesForTask("t1", ORG);
    expect(orgEqs().map((c) => c.args[1])).toEqual([ORG]);
  });
  it("releaseAbsorbedOccurrences", async () => {
    await releaseAbsorbedOccurrences("t1", "2026-12-01", ORG);
    expect(orgEqs().map((c) => c.args[1])).toEqual([ORG]);
  });
});
