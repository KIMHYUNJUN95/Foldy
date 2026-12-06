import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => { throw new Error("not used in this test"); } }));

import { readOrgLocale } from "@/lib/org-locale";

// PMS 0-E — 회사 시간대 · 통화 · 나라 · 기본 언어 읽기. 기본값 없음: 행 없음 · 읽기 실패 → 에러(도쿄로 떨어지지 않음).
type Result = { data: unknown; error: { code: string } | null };
function clientReturning(result: Result) {
  const calls: { table?: string; columns?: string; eq?: [string, string] } = {};
  const chain = {
    select: (columns: string) => ((calls.columns = columns), chain),
    eq: (col: string, val: string) => ((calls.eq = [col, val]), chain),
    maybeSingle: async () => result,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 시험용 가짜 클라이언트.
  const db = { from: (table: string) => ((calls.table = table), chain) } as any;
  return { db, calls };
}

const ORG = "00000000-0000-4000-8000-00000000000a";

describe("readOrgLocale", () => {
  it("행이 있으면 그 값(그 회사 id 로 organizations 를 읽는다)", async () => {
    const { db, calls } = clientReturning({
      data: { timezone: "America/New_York", currency_code: "USD", country_code: "US", default_locale: "en" },
      error: null,
    });
    await expect(readOrgLocale(db, ORG)).resolves.toEqual({
      timezone: "America/New_York",
      currencyCode: "USD",
      countryCode: "US",
      defaultLocale: "en",
    });
    expect(calls.table).toBe("organizations");
    expect(calls.eq).toEqual(["id", ORG]);
  });

  it("행이 없으면 에러 — 기본값으로 떨어지지 않는다", async () => {
    const { db } = clientReturning({ data: null, error: null });
    await expect(readOrgLocale(db, ORG)).rejects.toThrow(/org_locale_not_found/);
  });

  it("읽기 실패면 에러", async () => {
    const { db } = clientReturning({ data: null, error: { code: "42501" } });
    await expect(readOrgLocale(db, ORG)).rejects.toThrow(/org_locale_read_failed/);
  });

  it("칸이 비었거나 언어가 app 언어 밖이면 에러", async () => {
    const empty = clientReturning({ data: { timezone: null, currency_code: "JPY", country_code: "JP", default_locale: "ja" }, error: null });
    await expect(readOrgLocale(empty.db, ORG)).rejects.toThrow(/org_locale_invalid_row/);
    const badLocale = clientReturning({ data: { timezone: "Asia/Seoul", currency_code: "KRW", country_code: "KR", default_locale: "fr" }, error: null });
    await expect(readOrgLocale(badLocale.db, ORG)).rejects.toThrow(/org_locale_invalid_row/);
  });
});
