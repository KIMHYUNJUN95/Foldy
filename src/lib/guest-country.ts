import { parsePhoneNumberFromString, type MetadataJson } from "libphonenumber-js/core";
import metadataModule from "libphonenumber-js/metadata.min";
import { isUnverifiedMarker, UNVERIFIED_MARKER_KEY } from "@/lib/beds24/unverified-marker";

/**
 * 메타데이터를 **직접 넘긴다.** 기본 진입점은 내부에서 JSON 을 `require` 하는데, tsx(우리
 * `scripts/dev` 실행기)는 그 JSON 을 `{ default: … }` 로 감싸 돌려줘서 라이브러리가
 * 「metadata 가 아니다」로 죽는다(2026-09-28 측정 스크립트에서 발견). 감싸져 있으면 벗긴다 —
 * Next · vitest · tsx 어디서 불러도 같은 값이 된다.
 */
const METADATA = ((metadataModule as unknown as { default?: MetadataJson }).default ??
  metadataModule) as MetadataJson;

/**
 * 손님 국가 — 채널이 준 값이 없으면 **전화번호의 국가번호로 추정**한다.
 *
 * 도메인 계약: `docs/product/59-guest-country.md` §3(판정 순서 · 저장) ·
 *              `docs/product/33-calendar-write-features.md` → 「예약 상세」 · 국가 추정
 *              `docs/product/34-metrics-and-automation.md` → 국가별 지표
 *
 * ## 왜 필요한가 (2026-09-28 실측)
 *
 * **Airbnb 는 국가를 거의 주지 않는다.** 체크인 6월 이후 Airbnb 1,460건 중 704건(48%)이 국가
 * 없이 들어오고, 국가가 있는 것은 1건뿐이다. 대신 **전화번호는 100%** 이고 전부 국가번호가 붙은
 * 국제 형식(E.164)에서 `+` 만 빠진 모양이다(`14155552671` · `61412345678` …).
 *
 * 저쪽 국가별 화면은 국가가 비면 `Unknown` 으로 센다 — Airbnb 손님 절반이 거기 섞인다.
 * 이 함수가 그 구멍을 메운다. 예약 상세 패널과, 나중에 옮길 **국가별 점유·분포**가 같이 쓴다.
 *
 * ## 추정이다 — 출처를 같이 돌려준다
 *
 * 전화번호의 나라와 사는 나라·국적은 다를 수 있다(해외 거주, 로밍). 그래서 채널이 준 국가가
 * 있으면 **그걸 먼저** 쓰고, 번호로 채운 것은 `source: "phone"` 으로 가른다. 화면은 「전화번호로
 * 추정」이라고 적고, 지표는 둘을 나눠 셀 수 있다.
 *
 * ## Airbnb 의 `country2` 는 믿지 않는다 (2026-12-17 실측)
 *
 * Airbnb 예약의 `country2` 는 손님 앱 언어의 지역값으로 보인다 — 번호의 나라와 약 25% 어긋났다(Booking.com 은 약 2%).
 * `country2` 가 있으면 `country` 에도 같은 지역값이 들어 있어 둘 다 버리고 전화번호 → 언어(`lang`) 순으로 본다.
 * 다른 채널은 그대로 `country2` 가 먼저다.
 *
 * ## `+1` 은 번호 앞자리만으로 못 가른다
 *
 * 미국·캐나다·카리브해가 `+1` 을 같이 쓴다 — 지역번호까지 봐야 한다. 그 표를 직접 들고 있지
 * 않고 `libphonenumber-js`(구글 libphonenumber 메타데이터)를 쓴다(2026-09-28 결정).
 *
 * ## 모르는 것은 모른다고 한다
 *
 * - `0` 으로 시작하는 국내 번호(`09012345678`)는 나라를 알 수 없다 → `null`.
 * - **유효한 번호일 때만** 나라를 믿는다(`isValid`). 가능한 길이일 뿐인 번호로 추정하면 숫자만
 *   맞춘 엉뚱한 나라가 붙는다.
 */

/**
 * 나라를 정한 근거 — **약한 것부터**. DB 트리거(`reservations_keep_guest_country`)와 같은 순서여야 한다.
 * `language` 는 추정이라 화면이 사실처럼 보이면 안 된다. `passport` 는 셀프 체크인 운영 뒤 저장에만 쓴다(원본에서는 안 나온다).
 */
export const GUEST_COUNTRY_SOURCES = ["language", "phone", "channel", "passport"] as const;

export type GuestCountrySource = (typeof GUEST_COUNTRY_SOURCES)[number];

export type GuestCountry = {
  /** ISO 3166-1 alpha-2 대문자. */
  code: string;
  source: GuestCountrySource;
};

/**
 * 전화번호 한 개 → 나라 코드. 모르면 `null`.
 *
 * 받는 모양: `+81 90-1234-5678` · `14155552671`(Airbnb — `+` 없는 E.164) · `0044 7911 123456`.
 */
export function countryFromPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let digits = trimmed.replace(/\D/g, "");
  if (!trimmed.startsWith("+")) {
    // 국제전화 접두 `00` 은 `+` 와 같다. 그 밖에 0 으로 시작하면 국내 번호라 나라를 모른다.
    if (digits.startsWith("00")) digits = digits.slice(2);
    else if (digits.startsWith("0")) return null;
  }
  if (digits.length < 7) return null;

  const parsed = parsePhoneNumberFromString(`+${digits}`, METADATA);
  if (!parsed || !parsed.isValid() || !parsed.country) return null;
  return parsed.country;
}

/**
 * 채널이 쓰는 별칭 — ISO 에는 `GB` 지만 `UK` 로 오는 예약이 있다.
 */
const COUNTRY_ALIASES: Record<string, string> = { UK: "GB" };

/**
 * `country` 칸(= `country2` 가 빈 예약)은 거의 다 **언어 코드**다(2026-11-29 운영 실측: KO 1487 · JA 666 ·
 * ZH 296 · HE · SW · DA · VI …). 그래서 전화번호를 먼저 보고, 번호로도 모를 때만 **나라가 하나로 정해지는
 * 언어**를 나라로 읽는다. `ZH` · `PT` · `ES` · `AR` 처럼 여러 나라에서 쓰는 언어는 버린다. 이 칸의 `UK` 는
 * 우크라이나어라 영국으로 읽지 않는다(`UK`→GB 는 `country2` 별칭만).
 */
const LANGUAGE_AS_COUNTRY: Record<string, string> = {
  CS: "CZ",
  DA: "DK",
  EL: "GR",
  HE: "IL",
  JA: "JP",
  KO: "KR",
  VI: "VN",
};

function twoLetters(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(value) ? value : null;
}

/**
 * `country2` → ISO 코드. 채워져 있으면 진짜 나라 코드다(운영에서 `AR` · `SV` · `MS` 도 실제 나라였다).
 * libphonenumber 메타데이터의 나라 목록에 있는 값만 믿는다 — `XX` 같은 값은 `null`.
 */
export function isoCountry(raw: string | null | undefined): string | null {
  const value = twoLetters(raw);
  if (!value) return null;
  const code = COUNTRY_ALIASES[value] ?? value;
  return Object.hasOwn(METADATA.countries, code) ? code : null;
}

/** `country` 칸의 언어 코드 → 나라. 나라가 하나로 정해지는 언어만, 나머지는 `null`. */
export function countryFromLanguage(raw: string | null | undefined): string | null {
  const value = twoLetters(raw);
  return value ? (LANGUAGE_AS_COUNTRY[value] ?? null) : null;
}

/**
 * 손님 국가를 정한다.
 *
 * 1. `isoCode`(Beds24 `country2`)가 나라 코드면 그대로 — `channel`. Airbnb · 채널을 모르는 원본의 값은 부르는 쪽(`guestCountryFromPayload`)이 뺀다.
 * 2. 아니면 전화번호(전화 → 휴대폰 순, 처음으로 나라가 나오는 것) — `phone`.
 * 3. 번호로도 모르면 `languageOrCountry`(Beds24 `country`, 대개 언어 코드)를 위 표로 — `language`(추정).
 * 4. 그 밖에는 모른다.
 */
export function resolveGuestCountry(args: {
  isoCode: string | null | undefined;
  languageOrCountry: string | null | undefined;
  phones: Array<string | null | undefined>;
}): GuestCountry | null {
  const iso = isoCountry(args.isoCode);
  if (iso) return { code: iso, source: "channel" };

  for (const phone of args.phones) {
    const code = countryFromPhone(phone);
    if (code) return { code, source: "phone" };
  }

  const fromLanguage = countryFromLanguage(args.languageOrCountry);
  return fromLanguage ? { code: fromLanguage, source: "language" } : null;
}

type PayloadRecord = Record<string, unknown>;

function payloadText(record: PayloadRecord, key: string): string | null {
  const value = record[key];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const CHANNEL_KEYS = ["referer", "channel", "apiSource", "source"] as const;

/** 판정에 쓰는 원본 칸 전부 — 원본을 통째로 받지 않는 곳은 이 칸을 **모두** 골라 받아야 같은 답이 나온다. */
export const GUEST_COUNTRY_PAYLOAD_KEYS = [...CHANNEL_KEYS, "country2", "country", "lang", "phone", "mobile"] as const;

/** 예약 원본의 채널. 원본에 따라 채널 이름이 들어 있는 칸이 다르다. 네 칸이 모두 비면 `unknown`. */
function payloadChannel(record: PayloadRecord): "airbnb" | "other" | "unknown" {
  const names = CHANNEL_KEYS.flatMap((key) => payloadText(record, key) ?? []);
  if (names.length === 0) return "unknown";
  return names.some((name) => /airbnb/i.test(name)) ? "airbnb" : "other";
}

/** `ko` · `KO` · `zh-TW` → `ko` · `ko` · `zh`. 언어 코드 모양이 아니면 `null`. */
function languageSubtag(raw: string | null): string | null {
  const value = (raw ?? "").toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(value) ? value : null;
}

export type PayloadGuestCountry = {
  code: string | null;
  source: GuestCountrySource | null;
  /** 손님 언어(소문자 두세 글자). 나라를 모를 때 「영어 사용 · 나라 모름」으로 나눠 보는 데 쓴다. */
  language: string | null;
};

/**
 * Beds24 예약 원본 → 손님 나라 · 근거 · 언어. **원본을 읽는 곳은 모두 이 함수를 쓴다**(저장 길 둘 · 과거 채우기 ·
 * 예약 상세 · 손님 메시지 · 현지 시간) — 화면마다 다른 나라가 나오지 않게.
 */
export function guestCountryFromPayload(payload: unknown): PayloadGuestCountry {
  const raw = (payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {}) as PayloadRecord;
  const region = payloadText(raw, "country2");
  const countryField = payloadText(raw, "country");
  const lang = payloadText(raw, "lang");
  const channel = payloadChannel(raw);

  // 채널을 모르면 `country2` 가 Airbnb 지역값일 수 있다 — 안 지워지는 강한 값(`channel`)으로 남기지 않는다.
  const isoCode = channel === "other" ? region : null;
  // `country` 는 `country2` 가 비었을 때만 언어 코드다. Airbnb 는 지역값이 있으면 `lang` 만 믿는다.
  // 다른 채널의 `lang` 은 숙소 기본값일 수 있어 나라로 바꾸지 않는다.
  const languageHint = channel === "airbnb" ? (region ? lang : (countryField ?? lang)) : region ? null : countryField;

  const country = resolveGuestCountry({
    isoCode,
    languageOrCountry: languageHint,
    phones: [payloadText(raw, "phone"), payloadText(raw, "mobile")],
  });
  return {
    code: country?.code ?? null,
    language: languageSubtag(lang) ?? (region ? null : languageSubtag(twoLetters(countryField))),
    source: country?.source ?? null,
  };
}

/**
 * `reservations` 에 저장할 두 칸. 나라를 모르면 둘 다 `null` — DB 트리거가 이미 아는 나라를 지우지 않는다.
 *
 * Beds24 에서 확인하지 못한 본문(`_foldy_unverified_at`)으로는 나라를 남기지 않는다. 강한 값은 나중에 안 지워지므로
 * 지어낸 배달의 값이 박히면 안 된다 — 확인된 읽기가 곧 채운다.
 */
export function guestCountryColumns(payload: unknown): {
  guest_country: string | null;
  guest_country_source: GuestCountrySource | null;
} {
  const unverified =
    !!payload && typeof payload === "object" && isUnverifiedMarker((payload as PayloadRecord)[UNVERIFIED_MARKER_KEY]);
  const { code, source } = unverified ? { code: null, source: null } : guestCountryFromPayload(payload);
  return { guest_country: code, guest_country_source: source };
}
