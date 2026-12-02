import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => null }));

import { createSupabaseBeds24IntegrationStore } from "@/lib/beds24/integration-store";

/** organization_integrations update 체인을 흉내 — 건 조건을 적고, select 결과(줄 수 · 오류)를 돌려준다. */
function fakeDb(result: { data: unknown[] | null; error: { code: string } | null }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of ["update", "eq", "neq", "filter"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.select = (...args: unknown[]) => {
    calls.push(["select", ...args]);
    return Promise.resolve(result);
  };
  const db = { from: (table: string) => (calls.push(["from", table]), builder) };
  return { db: db as never, calls };
}

const ORG = "org-1";
const ID = "int-1";
const guard = { status: "connected" as const, metadata: { last_reconnected_at: "2026-12-02T03:00:00.000Z", refresh_rejected_unknown_streak: null } };

describe("Beds24 연결 저장소 — refresh 쓰기 조건부 update", () => {
  it("guard 가 있으면 회사 · id · status · metadata->>칸(eq / is null) 을 모두 건다", async () => {
    const { db, calls } = fakeDb({ data: [{ id: ID }], error: null });
    const store = createSupabaseBeds24IntegrationStore(db);
    expect(await store.markRefreshFailure(ORG, ID, { code: "refresh_token_invalid", status: "needs_reconnect" }, guard)).toBe("applied");
    expect(calls).toEqual(
      expect.arrayContaining([
        ["from", "organization_integrations"],
        ["eq", "id", ID],
        ["eq", "organization_id", ORG],
        ["eq", "provider", "beds24"],
        ["neq", "status", "disconnected"],
        ["eq", "status", "connected"],
        ["filter", "metadata->>last_reconnected_at", "eq", "2026-12-02T03:00:00.000Z"],
        ["filter", "metadata->>refresh_rejected_unknown_streak", "is", null],
        ["select", "id"],
      ]),
    );
    const update = calls.find((c) => c[0] === "update")?.[1] as Record<string, unknown>;
    expect(update).toMatchObject({ status: "needs_reconnect", last_error_code: "refresh_token_invalid" });
    expect(update).not.toHaveProperty("metadata");
  });

  it("0줄이면 no_match(다시 연결이 끼어듦) · DB 오류면 failed", async () => {
    const none = fakeDb({ data: [], error: null });
    expect(await createSupabaseBeds24IntegrationStore(none.db).markRefreshFailure(ORG, ID, { code: "timeout" }, guard)).toBe("no_match");
    const broken = fakeDb({ data: null, error: { code: "57014" } });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await createSupabaseBeds24IntegrationStore(broken.db).markRefreshSuccess(ORG, ID, { guard })).toBe("failed");
    expect(spy.mock.calls.flat().join(" ")).not.toContain(ORG);
    spy.mockRestore();
  });

  it("성공 기록은 상태를 바꾸지 않고, metadata 를 주면 함께 쓴다(연속 횟수 0)", async () => {
    const { db, calls } = fakeDb({ data: [{ id: ID }], error: null });
    const metadata = { property_ids: ["1"], refresh_rejected_unknown_streak: 0 };
    expect(await createSupabaseBeds24IntegrationStore(db).markRefreshSuccess(ORG, ID, { guard, metadata })).toBe("applied");
    const update = calls.find((c) => c[0] === "update")?.[1] as Record<string, unknown>;
    expect(update).not.toHaveProperty("status");
    expect(update).toMatchObject({ last_error_code: null, metadata });
  });

  it("guard 칸 이름은 소문자 · 밑줄만(필터 문자열에 다른 글자가 들어가지 않게)", async () => {
    const { db } = fakeDb({ data: [], error: null });
    await expect(
      createSupabaseBeds24IntegrationStore(db).markRefreshFailure(ORG, ID, { code: "timeout" }, { status: "connected", metadata: { "a,b": null } }),
    ).rejects.toThrow("beds24_guard_key_invalid");
  });
});
