import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";
import { previewFailureText } from "../gm-format";

describe("답장 번역 미리 보기 실패 안내", () => {
  for (const locale of ["ko", "ja", "en"] as const) {
    const copy = getDictionary(locale).guestMessages;
    it(`${locale}: 너무 긴 글은 「번역 실패」가 아니라 글자 수 안내`, () => {
      const text = previewFailureText("too_long", copy, 4000);
      expect(text).toContain("4000");
      expect(text).not.toBe(copy.translateFailedAsk);
      expect(text).not.toContain("{n}");
    });
    it(`${locale}: 번역 한도 · 그 밖은 예전대로`, () => {
      expect(previewFailureText("translation_budget", copy, 4000)).toBe(copy.translateBudgetAsk);
      expect(previewFailureText("failed", copy, 4000)).toBe(copy.translateFailedAsk);
      expect(previewFailureText(undefined, copy, 4000)).toBe(copy.translateFailedAsk);
    });
  }
});
