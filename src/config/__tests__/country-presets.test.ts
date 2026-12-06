import { describe, expect, it } from "vitest";

import {
  COUNTRY_PRESETS,
  getLaunchedCountries,
  resolveOrgLocaleForNewOrganization,
  resolveOrgLocaleFromCountry,
} from "@/config/country-presets";
import { locales } from "@/lib/i18n";

// PMS 0-E — 나라 프리셋. 문서: docs/engineering/17-appendix/17a-0ABE.md 「0-E — 테스트」.
const SUPPORTED_TZ = new Set(Intl.supportedValuesOf("timeZone"));
const SUPPORTED_CURRENCY = new Set(Intl.supportedValuesOf("currency"));

describe("COUNTRY_PRESETS — 표 모양", () => {
  it.each(COUNTRY_PRESETS.map((p) => [p.countryCode, p] as const))("%s: 시간대 · 통화 · 언어 · 코드 모양이 올바르다", (_code, preset) => {
    expect(preset.countryCode).toMatch(/^[A-Z]{2}$/);
    expect(preset.currencyCode).toMatch(/^[A-Z]{3}$/);
    expect(preset.timezones.length).toBeGreaterThan(0);
    for (const tz of preset.timezones) expect(SUPPORTED_TZ.has(tz)).toBe(true);
    expect(SUPPORTED_CURRENCY.has(preset.currencyCode)).toBe(true);
    expect(locales).toContain(preset.defaultLocale);
  });

  it("나라 코드가 겹치지 않는다", () => {
    const codes = COUNTRY_PRESETS.map((p) => p.countryCode);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("getLaunchedCountries", () => {
  it("지금 출시된 나라는 JP 하나", () => {
    expect(getLaunchedCountries().map((p) => p.countryCode)).toEqual(["JP"]);
  });
});

describe("resolveOrgLocaleFromCountry", () => {
  it("JP → 첫 시간대 · JPY · ja", () => {
    expect(resolveOrgLocaleFromCountry("JP")).toEqual({
      timezone: "Asia/Tokyo",
      currencyCode: "JPY",
      countryCode: "JP",
      defaultLocale: "ja",
    });
  });

  it("소문자 · 공백도 받는다", () => {
    expect(resolveOrgLocaleFromCountry(" jp ").countryCode).toBe("JP");
  });

  it("목록 안 시간대를 고르면 그 값", () => {
    expect(resolveOrgLocaleFromCountry("JP", "Asia/Tokyo").timezone).toBe("Asia/Tokyo");
  });

  it("출시 안 된 나라(KR) → 에러", () => {
    expect(() => resolveOrgLocaleFromCountry("KR")).toThrow();
  });

  it("모르는 나라 → 에러", () => {
    expect(() => resolveOrgLocaleFromCountry("ZZ")).toThrow(/unknown_country/);
  });

  it("그 나라 목록 밖 시간대 → 에러(조용히 기본 시간대로 바꾸지 않는다)", () => {
    expect(() => resolveOrgLocaleFromCountry("JP", "America/New_York")).toThrow(/timezone_not_in_country/);
  });
});

describe("resolveOrgLocaleForNewOrganization — 회사 만들기 서버 코드", () => {
  it("폼에 나라가 있으면 그 나라", () => {
    expect(resolveOrgLocaleForNewOrganization("JP").currencyCode).toBe("JPY");
  });

  it("폼에 나라가 없고 출시 나라가 하나면 그 나라", () => {
    expect(resolveOrgLocaleForNewOrganization(null).countryCode).toBe(getLaunchedCountries()[0].countryCode);
  });

  it("출시 안 된 나라를 보내면 에러", () => {
    expect(() => resolveOrgLocaleForNewOrganization("KR")).toThrow();
  });
});
