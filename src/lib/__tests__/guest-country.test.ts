import { describe, expect, it } from "vitest";
import { countryFromPhone, guestCountryColumns, guestCountryFromPayload, resolveGuestCountry } from "@/lib/guest-country";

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
    expect(resolveGuestCountry({ ...none, languageOrCountry: "KO", phones: [] })).toEqual({ code: "KR", source: "language" });
    expect(resolveGuestCountry({ ...none, languageOrCountry: "he", phones: ["09012345678"] })).toEqual({ code: "IL", source: "language" });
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

describe("guestCountryFromPayload", () => {
  it("Airbnb 의 country2 는 지역값이라 버린다 — 홍콩 번호가 이긴다", () => {
    for (const channel of [{ referer: "Airbnb" }, { channel: "airbnb" }, { apiSource: "Airbnb" }]) {
      expect(guestCountryFromPayload({ ...channel, country: "TW", country2: "TW", lang: "zh", phone: "+85251234567" })).toEqual({
        code: "HK",
        language: "zh",
        source: "phone",
      });
    }
  });

  it("Airbnb — 번호가 없으면 지역값으로 짐작하지 않는다", () => {
    expect(guestCountryFromPayload({ referer: "Airbnb", country: "GB", country2: "GB", lang: "en", phone: "" })).toEqual({
      code: null,
      language: "en",
      source: null,
    });
    // country 의 DA 는 덴마크어가 아니라 지역값일 때 버려진다.
    expect(guestCountryFromPayload({ referer: "Airbnb", country: "DA", country2: "DA", lang: "en" }).code).toBeNull();
    // 이스라엘 지역 + 한국어 → 언어가 근거다.
    expect(guestCountryFromPayload({ referer: "Airbnb", country: "IL", country2: "IL", lang: "ko" })).toEqual({
      code: "KR",
      language: "ko",
      source: "language",
    });
  });

  it("Airbnb — country2 가 비면 country 가 언어 코드다", () => {
    expect(guestCountryFromPayload({ referer: "Airbnb", country: "JA", lang: "ja" })).toEqual({ code: "JP", language: "ja", source: "language" });
    expect(guestCountryFromPayload({ referer: "Airbnb", country: "ZH" })).toEqual({ code: null, language: "zh", source: null });
  });

  it("다른 채널의 country2 는 그대로 먼저다", () => {
    expect(guestCountryFromPayload({ referer: "Booking.com", country: "TW", country2: "TW", phone: "+85251234567" })).toEqual({
      code: "TW",
      language: null,
      source: "channel",
    });
  });

  it("채널을 모르면 country2 를 나라로 믿지 않는다 — Airbnb 지역값일 수 있다", () => {
    const none = { code: null, language: null, source: null };
    expect(guestCountryFromPayload({ country: "TW", country2: "TW" })).toEqual(none);
    expect(guestCountryFromPayload({ referer: " ", channel: "", country: "KR", country2: "KR" })).toEqual(none);
    // 번호 · 언어는 채널과 상관없이 같은 뜻이라 그대로 쓴다.
    expect(guestCountryFromPayload({ country: "TW", country2: "TW", phone: "+85251234567" })).toMatchObject({ code: "HK", source: "phone" });
    expect(guestCountryFromPayload({ country: "KO" })).toMatchObject({ code: "KR", source: "language" });
  });

  it("다른 채널의 lang 은 숙소 기본값일 수 있어 나라로 바꾸지 않는다", () => {
    expect(guestCountryFromPayload({ referer: "Booking.com", lang: "ja" })).toEqual({ code: null, language: "ja", source: null });
  });

  it("빈 원본 · 원본이 아닌 값", () => {
    for (const value of [null, undefined, {}, [], "x"]) {
      expect(guestCountryFromPayload(value)).toEqual({ code: null, language: null, source: null });
    }
  });
});

describe("guestCountryColumns", () => {
  it("모르면 두 칸 모두 null", () => {
    expect(guestCountryColumns({ phone: "" })).toEqual({ guest_country: null, guest_country_source: null });
  });

  it("Beds24 에서 확인하지 못한 본문의 나라는 저장하지 않는다", () => {
    const payload = { country2: "FR", referer: "Booking.com" };
    expect(guestCountryColumns(payload)).toEqual({ guest_country: "FR", guest_country_source: "channel" });
    expect(guestCountryColumns({ ...payload, _foldy_unverified_at: "2026-12-17T00:00:00Z" })).toEqual({
      guest_country: null,
      guest_country_source: null,
    });
  });
});
