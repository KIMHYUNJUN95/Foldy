import { describe, expect, it } from "vitest";
import { getDictionary, locales } from "../i18n";

describe("Foldy 안내 문구 — ko · ja · en 모두 있다", () => {
  const keys = ["region", "dismiss", "severityInfo", "severityWarning", "severityCritical"] as const;

  it.each(locales)("%s: platformNotice.* 가 비어 있지 않다", (locale) => {
    const d = getDictionary(locale);
    for (const key of keys) {
      expect(typeof d.platformNotice[key], `${locale}.platformNotice.${key}`).toBe("string");
      expect(d.platformNotice[key].trim().length, `${locale}.platformNotice.${key}`).toBeGreaterThan(0);
    }
  });

  it.each(locales)("%s: bugs.white.note 가 있고 opsNotice 는 없다(안내는 한 줄)", (locale) => {
    const w = getDictionary(locale).bugs.white as Record<string, unknown>;
    expect(String(w.note).trim().length).toBeGreaterThan(0);
    expect("opsNotice" in w).toBe(false);
  });

  it("세 언어 문구가 서로 다르고 역할 이름을 부르지 않는다", () => {
    const notes = locales.map((l) => getDictionary(l).bugs.white.note);
    expect(new Set(notes).size).toBe(3);
    for (const n of notes) expect(n).not.toMatch(/어드민|사무|アドミン|事務|admins|office/i);
  });

  it("한국어 문구에 한자어가 없다", () => {
    const ko = getDictionary("ko");
    const text = [...keys.map((k) => ko.platformNotice[k]), ko.bugs.white.note].join(" ");
    expect(text).not.toMatch(/[一-鿿]/);
  });
});
