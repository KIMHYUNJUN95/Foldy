// 지원 보기 띠 끝 시각 — 회사 읽기가 실패해도 던지지 않고 빈 글자(띠 · 「보기 끝내기」는 그대로 그려야 한다).
import { describe, expect, it, vi } from "vitest";

const state = { fail: false };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/org-locale", () => ({
  getOrgLocale: async () => {
    if (state.fail) throw new Error("boom");
    return { timezone: "Australia/Sydney" };
  },
}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({}) }));

import { supportViewUntilText } from "@/lib/support-access-server";

describe("supportViewUntilText", () => {
  it("정상이면 회사 시간대 + 도시", async () => {
    state.fail = false;
    expect(await supportViewUntilText("o", "2026-12-14T09:30:00Z", "ko")).toBe("20:30 시드니");
  });
  it("회사 읽기가 던져도 빈 글자", async () => {
    state.fail = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await supportViewUntilText("o", "2026-12-14T09:30:00Z", "ko")).toBe("");
  });
});
