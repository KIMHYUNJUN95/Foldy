// 나라 프리셋 — 회사(조직)의 나라 · 시간대 · 통화 · 기본 언어를 정하는 표 한 곳.
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-E — 나라 프리셋」.
//
//   * 회사를 만들 때 나라를 고르면 resolveOrgLocaleFromCountry() 가 네 값을 만들고, 그 값을 organizations 행에 **복사해 저장**한다
//     (나중에 이 표를 고쳐도 이미 있는 회사 값은 흔들리지 않는다). DB 에는 기본값이 없다 — 이 함수를 거치지 않으면 not null 이 막는다.
//   * 가입 · 회사 만들기는 launched: true 인 나라만(급여 세금 · 숙박자 명부 같은 나라별 법 기능이 준비된 나라). 서버에서 막는다.
//   * 이 파일은 `Asia/Tokyo` · `JPY` 를 직접 적어도 되는 단 하나의 앱 코드 파일이다(no-new-tokyo-literal 가드).
//   * 나라 이름은 Intl.DisplayNames 로 표시 — i18n 사전에 넣지 않는다.

import type { Locale } from "@/lib/i18n";

export type CountryPreset = {
  /** ISO 3166-1 alpha-2 */
  countryCode: string;
  /** IANA 시간대, 첫 값이 기본 */
  timezones: readonly string[];
  /** ISO 4217 */
  currencyCode: string;
  /** app_language 안의 값만 */
  defaultLocale: Locale;
  /** 가입 · 회사 만들기에서 고를 수 있는가 */
  launched: boolean;
};

/** 회사 행에 저장하는 네 값(organizations.timezone · currency_code · country_code · default_locale). */
export type OrgLocaleValues = {
  timezone: string;
  currencyCode: string;
  countryCode: string;
  defaultLocale: Locale;
};

export const COUNTRY_PRESETS: readonly CountryPreset[] = [
  { countryCode: "JP", timezones: ["Asia/Tokyo"], currencyCode: "JPY", defaultLocale: "ja", launched: true },
  // 예시(출시 안 함 — 켜기 전 할 일은 17a 「새 나라 출시 때 할 일」):
  // { countryCode: "KR", timezones: ["Asia/Seoul"], currencyCode: "KRW", defaultLocale: "ko", launched: false },
];

export function getLaunchedCountries(): CountryPreset[] {
  return COUNTRY_PRESETS.filter((preset) => preset.launched);
}

/**
 * 나라(와 고른 시간대)로 회사 행에 넣을 네 값을 만든다.
 * 모르는 나라 · 출시 안 된 나라 · 그 나라 목록 밖 시간대 → 에러(조용히 일본으로 떨어지지 않는다).
 */
export function resolveOrgLocaleFromCountry(countryCode: string, timezone?: string): OrgLocaleValues {
  const code = countryCode.trim().toUpperCase();
  const preset = COUNTRY_PRESETS.find((p) => p.countryCode === code);
  if (!preset) {
    throw new Error(`unknown_country: ${countryCode}`);
  }
  if (!preset.launched) {
    throw new Error(`country_not_launched: ${code}`);
  }
  const tz = timezone ?? preset.timezones[0];
  if (!tz || !preset.timezones.includes(tz)) {
    throw new Error(`timezone_not_in_country: ${code} ${timezone ?? ""}`.trim());
  }
  return {
    timezone: tz,
    currencyCode: preset.currencyCode,
    countryCode: preset.countryCode,
    defaultLocale: preset.defaultLocale,
  };
}

/**
 * 회사 만들기 서버 코드용 — 고른 나라(폼 값)로 네 값을 만든다. 나라 고르기 화면이 아직 없어(가입 마법사는 나중 단계)
 * 폼에 나라가 없으면 **출시된 나라가 딱 하나일 때만** 그 나라를 쓴다. 두 번째 나라를 켜는 순간 나라 없는 요청은 에러 →
 * 화면에 나라 고르기를 붙여야 한다(조용히 일본으로 떨어지지 않게).
 */
export function resolveOrgLocaleForNewOrganization(requestedCountry: string | null | undefined, timezone?: string): OrgLocaleValues {
  const requested = (requestedCountry ?? "").trim();
  if (requested) return resolveOrgLocaleFromCountry(requested, timezone);
  const launched = getLaunchedCountries();
  if (launched.length !== 1) {
    throw new Error("country_required");
  }
  return resolveOrgLocaleFromCountry(launched[0].countryCode, timezone);
}
