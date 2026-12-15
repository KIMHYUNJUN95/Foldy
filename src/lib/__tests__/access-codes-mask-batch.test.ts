import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());

import { MASK_ACCESS_CODES_BATCH, maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { maskStoredTexts } from "@/lib/guest-messages/inbox-server";

/** `mask_access_codes` 는 한 번에 500개까지(SQL 막기) — 서버가 나눠 부른다. 51a §10-9. 값은 가짜만. */
function fakeDb(options: { failCall?: number } = {}) {
  const calls: string[][] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const texts = args.p_texts as string[];
      calls.push(texts);
      if (name !== "mask_access_codes" || texts.length > MASK_ACCESS_CODES_BATCH) return { data: null, error: { code: "22023" } };
      if (options.failCall === calls.length) return { data: null, error: { code: "x" } };
      return { data: texts.map((text) => text.replace("SIMVAL", "{wifi}")), error: null };
    },
  };
  return { db, calls };
}

describe("저장소 가리기 — 500개씩 나눠 부르기", () => {
  it("SQL 과 같은 500", () => {
    expect(MASK_ACCESS_CODES_BATCH).toBe(500);
  });

  it("501개 이상이면 두 번 부르고 결과는 원래 순서 · 같은 글은 한 번만 보낸다", async () => {
    const texts = Array.from({ length: 600 }, (_, i) => `m${i} SIMVAL 2026-12-15`);
    texts.push(texts[3], texts[599]);
    const { db, calls } = fakeDb();
    const out = await maskStoredAccessCodes(db as never, "org-1", texts);
    expect(calls.map((c) => c.length)).toEqual([500, 100]);
    expect(out).toHaveLength(602);
    out.forEach((text, i) => expect(text).toBe(texts[i].replace("SIMVAL", "{wifi}")));
    // 날짜 같은 숫자는 그대로(더 가리기로 떨어지지 않음).
    expect(out[0]).toContain("2026-12-15");
  });

  it("한 조각이라도 실패하면 메시지함은 전체를 숫자 가리기로", async () => {
    const texts = Array.from({ length: 700 }, (_, i) => `m${i} door 4821`);
    const { db, calls } = fakeDb({ failCall: 2 });
    const out = await maskStoredTexts(db as never, "org-1", texts);
    expect(calls).toHaveLength(2);
    expect(out.every((text) => !text.includes("4821"))).toBe(true);
    expect(out).toHaveLength(700);
  });
});
