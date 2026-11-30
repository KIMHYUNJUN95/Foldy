import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";

// 2026-11-30 — 연차 신청서 비상 연락처 예시는 일본 번호 형식(090)으로 세 언어가 같다.
describe("연차 신청서 비상 연락처 예시", () => {
  it.each(["ko", "ja", "en"] as const)("%s 는 090-0000-0000", (locale) => {
    expect(getDictionary(locale).leave.fEmgPh).toBe("090-0000-0000");
  });
});
