import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n";
import { previewFailureText, translationFailureText } from "../gm-format";

describe("답장 번역 미리 보기 실패 안내", () => {
  for (const locale of ["ko", "ja", "en"] as const) {
    const copy = getDictionary(locale).guestMessages;
    it(`${locale}: 너무 긴 글은 「번역 실패」가 아니라 글자 수 안내`, () => {
      const text = previewFailureText("too_long", copy, 4000);
      expect(text).toContain("4000");
      expect(text).not.toBe(copy.translateFailedAsk);
      expect(text).not.toContain("{n}");
    });
    it(`${locale}: 동의를 거둔 회사는 「실패」가 아니라 동의 안내`, () => {
      expect(copy.translateConsentAsk).toBeTruthy();
      expect(previewFailureText("translation_consent", copy, 4000)).toBe(copy.translateConsentAsk);
    });
    it(`${locale}: 번역 한도 · 그 밖은 예전대로`, () => {
      expect(previewFailureText("translation_budget", copy, 4000)).toBe(copy.translateBudgetAsk);
      expect(previewFailureText("failed", copy, 4000)).toBe(copy.translateFailedAsk);
      expect(previewFailureText(undefined, copy, 4000)).toBe(copy.translateFailedAsk);
    });
    it(`${locale}: 손님 말 번역 — 동의 · 한도만 따로, 나머지는 번역 실패`, () => {
      expect(translationFailureText("translation_consent", copy)).toBe(copy.translateConsent);
      expect(translationFailureText("translation_budget", copy)).toBe(copy.translateBudget);
      expect(translationFailureText("forbidden", copy)).toBe(copy.translateFailed);
      expect(translationFailureText("failed", copy)).toBe(copy.translateFailed);
    });
  }
});
