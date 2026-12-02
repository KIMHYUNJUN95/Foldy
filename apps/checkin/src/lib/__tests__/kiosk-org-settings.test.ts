import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readOrgRequiresMrz } from "@/lib/kiosk/org-settings";
import type { CheckinServiceClient } from "@/lib/supabase/service";

// PMS 0-A-1 ④ · 검토 M1 — 태블릿 띠(MRZ) 회사 칸 읽기. 표가 없을 때만 env 를 따르고, 그 밖의 오류는 닫힌 쪽(띠 필수).
type Result = { data: unknown; error: { code: string } | null };
function clientReturning(result: Result | (() => never)): CheckinServiceClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => (typeof result === "function" ? result() : result),
  };
  return { schema: () => ({ from: () => chain }) } as unknown as CheckinServiceClient;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readOrgRequiresMrz — 읽기 오류 경로", () => {
  it.each(["42P01", "PGRST205"])("표가 없으면(%s) env 를 따른다 = 회사 칸 꺼짐", async (code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readOrgRequiresMrz(clientReturning({ data: null, error: { code } }), "org-1")).toBe(false);
  });

  it.each(["42501", "PGRST301", "57014", "08006"])("그 밖의 오류(%s)는 닫힌 쪽 = 띠 필수", async (code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readOrgRequiresMrz(clientReturning({ data: null, error: { code } }), "org-1")).toBe(true);
  });

  it("예외가 나도 닫힌 쪽 = 띠 필수", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = clientReturning(() => {
      throw new Error("network");
    });
    expect(await readOrgRequiresMrz(db, "org-1")).toBe(true);
  });

  it("행이 없으면 띠 필수 · 칸 값은 그대로", async () => {
    expect(await readOrgRequiresMrz(clientReturning({ data: null, error: null }), "org-1")).toBe(true);
    expect(await readOrgRequiresMrz(clientReturning({ data: { checkin_kiosk_require_mrz: false }, error: null }), "org-1")).toBe(false);
    expect(await readOrgRequiresMrz(clientReturning({ data: { checkin_kiosk_require_mrz: true }, error: null }), "org-1")).toBe(true);
  });
});
