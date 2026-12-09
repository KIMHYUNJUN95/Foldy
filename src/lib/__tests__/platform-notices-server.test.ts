import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  mode: "ok" as "ok" | "error" | "throw",
  rows: [] as unknown[],
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => {
    if (state.mode === "throw") throw new Error("boom");
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.lte = () => q;
    q.gt = () => q;
    q.order = () => q;
    q.limit = async () => (state.mode === "error" ? { data: null, error: { code: "XX000" } } : { data: state.rows, error: null });
    return { from: () => q };
  },
}));

import { getActivePlatformNotices } from "@/lib/platform-notices-server";

const NOW = new Date("2026-12-11T00:00:00Z");

beforeEach(() => {
  state.mode = "ok";
  state.rows = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("getActivePlatformNotices — 읽기가 실패해도 화면은 열린다", () => {
  it("읽기 오류면 빈 목록", async () => {
    state.mode = "error";
    expect(await getActivePlatformNotices("ko", NOW)).toEqual([]);
  });

  it("클라이언트를 만들다 던져도 빈 목록", async () => {
    state.mode = "throw";
    expect(await getActivePlatformNotices("ko", NOW)).toEqual([]);
  });

  it("정상이면 기간 안 안내를 배너 모양으로(updatedAt 포함)", async () => {
    state.rows = [
      {
        id: "n1",
        title_ko: "점검",
        title_ja: "メンテ",
        title_en: "Maintenance",
        body_ko: "내용",
        body_ja: "内容",
        body_en: "Details",
        severity: "warning",
        starts_at: "2026-12-10T00:00:00Z",
        ends_at: "2026-12-12T00:00:00Z",
        updated_at: "2026-12-10T01:00:00Z",
      },
    ];
    const out = await getActivePlatformNotices("ko", NOW);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "n1", title: "점검", severity: "warning", updatedAt: "2026-12-10T01:00:00Z" });
  });
});
