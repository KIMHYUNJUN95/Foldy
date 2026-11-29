import { describe, expect, it } from "vitest";
import { countryFromPhone, resolveGuestCountry } from "@/lib/guest-country";

/**
 * 손님 국가 추정.
 *
 * 계약: `src/lib/guest-country.ts`
 *
 * Airbnb 는 국가를 거의 안 주고(2026-09-28 실측 48% 빈칸) 전화번호는 `+` 없는 E.164 로 준다.
 * 번호는 전부 예시용 가짜다.
 */
describe("countryFromPhone", () => {
  it("Airbnb 모양 — `+` 없는 국제 번호", () => {
    expect(countryFromPhone("61412345678")).toBe("AU");
    expect(countryFromPhone("6591234567")).toBe("SG");
    expect(countryFromPhone("821012345678")).toBe("KR");
    expect(countryFromPhone("971501234567")).toBe("AE");
  });

  it("`+1` 은 지역번호로 가른다 — 미국·캐나다·자메이카", () => {
    expect(countryFromPhone("14155552671")).toBe("US");
    expect(countryFromPhone("16135550123")).toBe("CA");
    expect(countryFromPhone("18765551234")).toBe("JM");
  });

  it("`+` · 공백 · 하이픈 · `00` 접두를 받는다", () => {
    expect(countryFromPhone("+81 90-1234-5678")).toBe("JP");
    expect(countryFromPhone("0081 90 1234 5678")).toBe("JP");
  });

  it("국내 번호(앞자리 0)는 나라를 모른다", () => {
    expect(countryFromPhone("09012345678")).toBeNull();
    expect(countryFromPhone("010-1234-5678")).toBeNull();
  });

  it("번호가 아니거나 유효하지 않으면 모른다", () => {
    expect(countryFromPhone("")).toBeNull();
    expect(countryFromPhone(null)).toBeNull();
    expect(countryFromPhone("12345")).toBeNull();
    expect(countryFromPhone("99999999999")).toBeNull();
  });
});

describe("resolveGuestCountry", () => {
  const none = { isoCode: null, languageOrCountry: null };

  it("country2(ISO)가 먼저다 — 번호는 추정일 뿐이다", () => {
    expect(resolveGuestCountry({ ...none, isoCode: "ca", phones: ["14155552671"] })).toEqual({ code: "CA", source: "channel" });
    // 언어 코드와 겹치는 값도 country2 에 있으면 실제 나라다(운영 실측).
    expect(resolveGuestCountry({ ...none, isoCode: "AR", phones: ["+971501234567"] })).toEqual({ code: "AR", source: "channel" });
  });

  it("country2 의 별칭 UK 는 GB", () => {
    expect(resolveGuestCountry({ ...none, isoCode: "UK", phones: [] })).toEqual({ code: "GB", source: "channel" });
  });

  it("값이 없으면 번호로 채우고, 출처를 phone 으로 적는다", () => {
    expect(resolveGuestCountry({ ...none, isoCode: "", phones: ["14155552671"] })).toEqual({ code: "US", source: "phone" });
  });

  it("처음으로 나라가 나오는 번호를 쓴다", () => {
    expect(resolveGuestCountry({ ...none, phones: ["09012345678", "61412345678"] })).toEqual({ code: "AU", source: "phone" });
  });

  it("둘 다 없으면 모른다", () => {
    expect(resolveGuestCountry({ ...none, phones: [null, ""] })).toBeNull();
  });

  it("country 칸은 언어 코드 — 전화번호가 먼저다", () => {
    expect(resolveGuestCountry({ ...none, languageOrCountry: "AR", phones: ["971501234567"] })).toEqual({ code: "AE", source: "phone" });
    expect(resolveGuestCountry({ ...none, languageOrCountry: "ZH", phones: ["+886912345678"] })).toEqual({ code: "TW", source: "phone" });
    expect(resolveGuestCountry({ ...none, languageOrCountry: "PT", phones: ["+5511987654321"] })).toEqual({ code: "BR", source: "phone" });
    expect(resolveGuestCountry({ ...none, languageOrCountry: "ja", phones: ["14155552671"] })).toEqual({ code: "US", source: "phone" });
  });

  it("번호로 모르면 나라가 하나로 정해지는 언어만 나라로 읽는다", () => {
    expect(resolveGuestCountry({ ...none, languageOrCountry: "KO", phones: [] })).toEqual({ code: "KR", source: "channel" });
    expect(resolveGuestCountry({ ...none, languageOrCountry: "he", phones: ["09012345678"] })).toEqual({ code: "IL", source: "channel" });
    for (const [lang, code] of [["JA", "JP"], ["VI", "VN"], ["DA", "DK"], ["CS", "CZ"], ["EL", "GR"]]) {
      expect(resolveGuestCountry({ ...none, languageOrCountry: lang, phones: [] })?.code).toBe(code);
    }
  });

  it("여러 나라에서 쓰는 언어 · 나라가 아닌 값은 모른다", () => {
    // UK 는 이 칸에선 우크라이나어 — 영국이 아니다.
    for (const value of ["UK", "SW", "ZH", "PT", "AR", "ES", "MO", "19", "XL", "EN"]) {
      expect(resolveGuestCountry({ ...none, languageOrCountry: value, phones: [] })).toBeNull();
    }
  });

  it("ISO 에 없는 country2 는 믿지 않고 번호로 넘어간다", () => {
    expect(resolveGuestCountry({ ...none, isoCode: "XX", phones: ["61412345678"] })).toEqual({ code: "AU", source: "phone" });
    expect(resolveGuestCountry({ ...none, isoCode: "EN", phones: [] })).toBeNull();
  });
});
