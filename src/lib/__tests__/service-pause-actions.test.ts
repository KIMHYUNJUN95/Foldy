import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  role: "owner" as string | null,
  dbError: null as { code: string } | null,
  rows: 1,
  updated: [] as unknown[],
  filters: [] as [string, unknown][],
}));

const ROW = {
  active: true,
  message_ko: "점검",
  message_ja: null,
  message_en: null,
  ends_at: null,
  started_at: "2026-12-14T01:00:00.000Z",
  updated_at: "2026-12-14T01:00:00.000Z",
};

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: (table: string) => {
      expect(table).toBe("platform_service_pause");
      return {
        update: (v: unknown) => {
          state.updated.push(v);
          const q: Record<string, unknown> = {};
          q.eq = (col: string, val: unknown) => {
            state.filters.push([col, val]);
            return q;
          };
          q.select = () => q;
          q.maybeSingle = async () => ({ data: state.dbError || state.rows === 0 ? null : ROW, error: state.dbError });
          return q;
        },
      };
    },
  }),
}));
vi.mock("@/lib/identity-rows", () => ({ getIdentityRows: async () => ({ platformAdminRole: state.role }) }));

import { endServicePause, startServicePause, updateServicePauseMessage } from "@/app/ops/service-pause/actions";

const input = { messages: { ko: "점검", ja: null, en: null }, endsAt: null };

beforeEach(() => {
  state.user = { id: "11111111-1111-4111-8111-111111111111" };
  state.role = "owner";
  state.dbError = null;
  state.rows = 1;
  state.updated = [];
  state.filters = [];
});

describe("서비스 점검 액션", () => {
  it("운영자가 아니거나 로그인 안 했으면 forbidden — DB 를 건드리지 않는다", async () => {
    state.role = null;
    expect(await startServicePause(input)).toEqual({ ok: false, error: "forbidden" });
    expect(await updateServicePauseMessage(input)).toEqual({ ok: false, error: "forbidden" });
    expect(await endServicePause()).toEqual({ ok: false, error: "forbidden" });
    state.user = null;
    state.role = "owner";
    expect(await startServicePause(input)).toEqual({ ok: false, error: "forbidden" });
    expect(state.updated).toHaveLength(0);
  });

  it("켜기 — 켜짐 · 문구 · 끝 시각만 보낸다(시작 시각 · 누가 켰는지는 DB 가 정함)", async () => {
    const result = await startServicePause({ messages: { ko: " 점검 ", ja: "", en: null }, endsAt: null });
    expect(result).toEqual({ ok: true, state: expect.objectContaining({ active: true, startedAt: ROW.started_at }) });
    expect(state.updated[0]).toEqual({ active: true, message_ko: "점검", message_ja: null, message_en: null, ends_at: null });
    expect(state.filters).toEqual([["id", 1]]);
  });

  it("과거 끝 시각 · 긴 문구는 DB 전에 거절", async () => {
    expect(await startServicePause({ messages: input.messages, endsAt: "2000-01-01T00:00:00Z" })).toEqual({ ok: false, error: "ends_at_past" });
    expect(await updateServicePauseMessage({ messages: { ko: "a".repeat(501), ja: null, en: null }, endsAt: null })).toEqual({
      ok: false,
      error: "message_too_long",
    });
    expect(state.updated).toHaveLength(0);
  });

  it("고치기는 켜져 있을 때만 — 아니면 not_active", async () => {
    state.rows = 0;
    expect(await updateServicePauseMessage(input)).toEqual({ ok: false, error: "not_active" });
    expect(state.filters).toEqual([
      ["id", 1],
      ["active", true],
    ]);
  });

  it("DB 정책 거절(42501 · 0줄)은 forbidden, 트리거 과거 시각(22023)은 ends_at_past", async () => {
    state.dbError = { code: "42501" };
    expect(await endServicePause()).toEqual({ ok: false, error: "forbidden" });
    state.dbError = { code: "22023" };
    expect(await startServicePause(input)).toEqual({ ok: false, error: "ends_at_past" });
    state.dbError = null;
    state.rows = 0;
    expect(await endServicePause()).toEqual({ ok: false, error: "forbidden" });
  });

  it("끄기는 active=false 만 보낸다", async () => {
    await endServicePause();
    expect(state.updated[0]).toEqual({ active: false });
  });
});
