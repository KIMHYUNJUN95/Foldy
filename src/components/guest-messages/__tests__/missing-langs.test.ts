import { describe, expect, it } from "vitest";
import { missingLangsLabel } from "@/components/guest-messages/gm-format";
import { getDictionary, locales } from "@/lib/i18n";

describe("missingLangsLabel", () => {
  it.each(locales)("%s: 다 있으면 null, 빠진 언어만, 전부 없으면 본문 없음", (locale) => {
    const copy = getDictionary(locale).guestMessages;
    expect(missingLangsLabel({ ko: "가", ja: "あ", en: "a" }, copy)).toBeNull();
    const one = missingLangsLabel({ ko: "가", ja: "あ", en: " " }, copy);
    expect(one).toContain(copy.langAutonymEn);
    expect(one).not.toContain("{lang}");
    const two = missingLangsLabel({ ko: "가", ja: "", en: "" }, copy);
    expect(two).toContain(copy.langAutonymJa);
    expect(two).toContain(copy.langAutonymEn);
    expect(two).not.toContain(copy.langAutonymKo);
    expect(missingLangsLabel({ ko: "", ja: "", en: "" }, copy)).toBe(copy.replyLangsNone);
  });
});
