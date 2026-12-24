/**
 * 개인정보 가리기 — 함수 하나(docs/product/51-ai-guest-messaging-product.md §4-4 · 51a 묶음 A).
 *
 * **손님 메시지 AI**(초안 · 임베딩 · 과거 답 후보)에서 모델 · 임베딩으로 나가는 글이 `maskForModel` 을 지난다. 어댑터
 * (`src/lib/ai/providers/*`)는 `MaskedText` 만 받고, 그냥 글자를 받으면 던진다. 다른 AI 기능(재류카드 읽기 등)은 이 범위 밖.
 *
 * - `source: "guest"` — 손님이 쓴 글 · 손님 대화에서 나온 글: 비밀 값(출입 번호 · 와이파이) · 이름(인사말의 이름도) · 이메일 · 전화 ·
 *   일본 주소 · 예약 번호 · 여권 · 재류카드 · 카드 번호.
 * - `source: "org"` — 회사가 넣은 글(건물 안내 · 정해 둔 문구 · 지시문 · 직원 답): 비밀 값만. 건물 주소 · 회사 전화는 회사 데이터라 남긴다.
 *
 * 모양 찾기는 NFKC 로 고친 사본(전각 숫자 · 기호 → 반각)에서 하고, 가리기는 원문 자리에 한다(보내는 글은 원문 모양 그대로).
 * 방 번호 · 날짜 · 시각 · 금액 · 인원은 남긴다(답의 뜻). 저장용 가리기(`maskQuestion` · `maskPastReply`)는 그대로 두고
 * 그 결과도 이 함수를 한 번 더 지난다(멱등).
 */

import { MASK, maskGreetingNames, maskNames } from "@/lib/guest-messages/ai-assist-model";

export { MASK };

declare const BRAND: unique symbol;

export type MaskedText = { readonly [BRAND]: true; readonly text: string };

export type MaskContext = {
  source: "guest" | "org";
  /** 출입 번호 · 와이파이 이름 · 비밀번호 등 — 글 속 같은 값을 가린다(대소문자 무시). */
  secrets?: readonly string[];
  /** 그 대화 손님 · 동행 이름(조각 2자 이상). `guest` 에서만. */
  names?: ReadonlyArray<string | null | undefined>;
  /** 그 예약의 채널 · Beds24 번호 — 모양이 짧아도 같은 값을 가린다(대소문자 무시). `guest` 에서만. */
  reservationNumbers?: ReadonlyArray<string | null | undefined>;
};

// 이 모듈이 만든 객체만 표시 — 펼쳐 복사(`{...masked}`)하거나 같은 모양으로 꾸민 객체는 통과하지 못한다.
const sealed = new WeakSet<object>();

function seal(text: string): MaskedText {
  const value = Object.freeze({ text }) as unknown as MaskedText;
  sealed.add(value);
  return value;
}

export function isMaskedText(value: unknown): value is MaskedText {
  return typeof value === "object" && value !== null && sealed.has(value);
}

/** 어댑터 입구 — 가리지 않은 글이면 던진다. */
export function assertMasked(value: unknown, where: string): asserts value is MaskedText {
  if (!isMaskedText(value)) throw new Error(`[ai] unmasked text passed to ${where}`);
}

// ── 모양(NFKC 사본에서 찾는다 — 숫자는 반각, 전각 기호도 반각) ─────────────────

/** 전화 · 번지 구분자: 하이픈 · 점 · 띄어쓰기 + 일본식 장음 · 대시 · 마이너스. */
const SEP = "[\\s.\\-‐‑‒–—―−ー]";
const EMAIL_RE = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const RESIDENCE_CARD_RE = /\b[A-Z]{2}\d{8}[A-Z]{2}\b/g;
const PASSPORT_RE = /\b[A-Z]{1,2}\d{7,8}\b/g;
const CARD_RE = new RegExp(`(?<!\\d)(?:\\d{4}${SEP}){3}\\d{1,7}(?!\\d)`, "g");
const INTL_PHONE_RE = new RegExp(`\\+\\d{1,3}(?:${SEP}?\\(?\\d{1,5}\\)?){2,5}`, "g");
/** 숫자 묶음 + 구분자 · 괄호 — 전화인지는 `isPhoneLike` 가 숫자 수로 판정(날짜 · 범위 · 금액은 남김). */
const NUMBER_GROUPS_RE = new RegExp(`(?<!\\d)\\(?\\d{1,5}\\)?(?:${SEP}{0,3}\\(?\\d{1,5}\\)?){1,4}(?!\\d)`, "g");
/** 날짜(dd.mm.yyyy · dd mm yyyy · mm/dd/yyyy · yyyy.mm.dd 등) — 찾기 전에 지워 둬서 뒤 숫자와 이어 붙어 전화로 보이지 않게(「05.12.2026 15:00」). */
const DATE_SEP = "[./\\s\\-]";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const MONTH = "(?:0?[1-9]|1[0-2])";
const YEAR = "(?:19|20)\\d{2}";
const DATE_RE = new RegExp(
  `(?<!\\d)(?:(?:${DAY}${DATE_SEP}${MONTH}|${MONTH}${DATE_SEP}${DAY})${DATE_SEP}${YEAR}|${YEAR}${DATE_SEP}${MONTH}${DATE_SEP}${DAY})(?!\\d)`,
  "g",
);
/** 통화는 특정 나라로 박지 않는다 — 기호는 \p{Sc} 전부, 코드는 ISO 4217 흔한 것(엔 코드는 가드 규칙 때문에 \x4a 이스케이프). */
const CURRENCY_WORDS = "yen|円|엔|원|dollars?|euros?|\\x4apy|usd|eur|gbp|krw|cny|twd|hkd|aud|cad|sgd|thb";
/** 〒 이 붙으면 늘, 아니면 앞에 통화 기호 · 뒤에 금액 · 단위가 없을 때만(「500-1000 yen」 · 「1500-2000円」 은 남김). */
const JP_POSTAL_RE = new RegExp(
  `〒\\s?\\d{3}${SEP}?\\d{4}|(?<![\\d\\w.\\p{Sc}])\\d{3}${SEP}\\d{4}(?!\\d)(?!\\s*(?:${CURRENCY_WORDS}|泊|名|人|박|명|분|min|people|persons?|guests?|nights?|%))`,
  "giu",
);
const JP_NUM = "[0-9〇一二三四五六七八九十百]+";
const JP_ADDRESS_RE = new RegExp(
  `(?:(?:東京都|北海道|(?:京都|大阪)府|\\p{Script=Han}{2,3}県)\\s*)?[\\p{Script=Han}ぁ-んァ-ヶー]{1,8}[市区町村郡][\\p{Script=Han}ぁ-んァ-ヶー]{0,10}\\s*${JP_NUM}(?:丁目\\s*${JP_NUM}(?:番地?\\s*${JP_NUM}号?|番地?|号)?|(?:[-‐−ー]${JP_NUM}){1,2}号?)`,
  "gu",
);
/** 영문 일본 주소 — 번지 세 칸 + 지명(「1-2-3 Nishi-Shinjuku」) · 「2-chome」. 두 칸(「2-3 nights」)은 남김. */
const EN_ADDRESS_RE = /(?<![\w-])\d{1,2}-\d{1,3}-\d{1,3},?\s+[A-Z][a-z]+(?:[- ][A-Z][a-z]+)*|\b\d{1,2}-?chome\b(?:[-\s]\d{1,4}){0,2}/gi;
const AIRBNB_CODE_RE = /\bHM[A-Z0-9]{8}\b/g;
/** 소문자로 쓴 확인 코드 — 숫자가 하나는 있을 때만(「hmmmmmmmmm」 같은 낱말은 남김). */
const AIRBNB_CODE_LOOSE_RE = /\bhm(?=[a-z]{0,7}\d)[a-z0-9]{8}\b/gi;
/** 7자리 넘는 숫자 묶음 — Booking(10) · Beds24(7~9) 예약 번호, 붙여 쓴 카드 · 전화 · 미국 여권. 날짜 · 시각 · 금액은 짧아서 남는다. */
const LONG_DIGITS_RE = /(?<!\d)\d{7,19}(?!\d)/g;

/** 0 으로 시작 9~11자리(일본 · 한국 02) · 북미 3-3-4(10자리) — 구분자나 괄호가 하나는 있어야(붙여 쓴 숫자는 LONG_DIGITS). */
function isPhoneLike(match: string): boolean {
  if (!/[^\d]/.test(match)) return false;
  const digits = match.replace(/\D/g, "");
  if (/^\(?0/.test(match)) return digits.length >= 9 && digits.length <= 11;
  return digits.length === 10 && /^\(?\d{3}\)?\D{1,3}\d{3}\D{1,3}\d{4}$/.test(match);
}

/** 글에 전화번호나 이메일이 있는가 — 가리기보다 넓게 본다(막는 쪽이 안전). 날짜 · 시간 · 금액은 전화로 보지 않는다. */
export function hasPhoneOrEmail(text: string): boolean {
  const body = text.normalize("NFKC").replace(DATE_RE, " | ");
  if (body.search(EMAIL_RE) >= 0 || body.search(INTL_PHONE_RE) >= 0 || /(?<!\d)0(?:\d{8,10}|\d{1,3}\/\d{3,4}\/\d{4})(?!\d)/.test(body)) return true;
  // 나라 번호를 붙여 쓴 것 · 붙여 쓴 10자리 · 가운뎃점 · 한국 대표번호(금액 범위 「1500-2000円」 은 뺀다).
  if (/(?<!\d)\d(?:[\s.\-‐‑‒–—―−ー・·()]{0,3}\d){9,14}(?!\d)/.test(body)) return true;
  if (new RegExp(`(?<![\\d\\p{Sc}])1[568]\\d{2}-\\d{4}(?!\\d|\\s*(?:${CURRENCY_WORDS}|\\p{Sc}))`, "iu").test(body)) return true;
  return (body.match(NUMBER_GROUPS_RE) ?? []).some((match) => isPhoneLike(match.trim()));
}

type Pattern = { re: RegExp; keep?: (match: string) => boolean };

const CONTACT_PATTERNS: readonly Pattern[] = [{ re: EMAIL_RE }];
const OTHER_PATTERNS: readonly Pattern[] = [
  { re: RESIDENCE_CARD_RE },
  { re: PASSPORT_RE },
  { re: CARD_RE },
  { re: INTL_PHONE_RE },
  { re: NUMBER_GROUPS_RE, keep: (match) => !isPhoneLike(match) },
  { re: JP_POSTAL_RE },
  { re: JP_ADDRESS_RE },
  { re: EN_ADDRESS_RE },
  { re: AIRBNB_CODE_RE },
  { re: AIRBNB_CODE_LOOSE_RE },
  { re: LONG_DIGITS_RE },
];

/** NFKC 사본 + 사본 글자 → 원문 자리. 글자 하나씩 고쳐서(합쳐지는 글자는 따로 — 찾기에만 쓰니 괜찮다) 자리를 잃지 않는다. */
function normalizedView(text: string): { norm: string; from: number[]; to: number[] } {
  let norm = "";
  const from: number[] = [];
  const to: number[] = [];
  let index = 0;
  for (const char of text) {
    const piece = char.normalize("NFKC");
    for (let k = 0; k < piece.length; k += 1) {
      from.push(index);
      to.push(index + char.length);
    }
    norm += piece;
    index += char.length;
  }
  return { norm, from, to };
}

function maskPatterns(text: string, patterns: readonly Pattern[], options: { keepDates?: boolean } = {}): string {
  if (!text) return text;
  const view = normalizedView(text);
  const { from, to } = view;
  // 날짜 글자는 같은 길이의 「#」 로 — 자리는 그대로, 날짜는 남고 옆 숫자와 붙지 않는다.
  const norm = options.keepDates ? view.norm.replace(DATE_RE, (date) => "#".repeat(date.length)) : view.norm;
  const ranges: Array<[number, number]> = [];
  for (const { re, keep } of patterns) {
    re.lastIndex = 0;
    for (const match of norm.matchAll(re)) {
      if (!match[0] || keep?.(match[0])) continue;
      const start = match.index ?? 0;
      ranges.push([from[start], to[start + match[0].length - 1]]);
    }
  }
  if (ranges.length === 0) return text;
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (end <= cursor) continue;
    if (start >= cursor) out += text.slice(cursor, start) + MASK;
    cursor = end;
  }
  return out + text.slice(cursor);
}

/**
 * 같은 값 가리기 — 대소문자 무시 · NFKC(전각 「１２３４」 도) · 긴 값부터 · 3자 이상만.
 * 영숫자로 시작 · 끝나는 값은 그 쪽에 영숫자가 붙어 있으면 다른 낱말 · 숫자로 본다(비밀 값 123 이 「1234円」 을 깎지 않게).
 */
function maskExact(text: string, values: ReadonlyArray<string | null | undefined>): string {
  const list = [...new Set(values.map((value) => (value ?? "").normalize("NFKC").trim()).filter((value) => value.length >= 3))].sort(
    (a, b) => b.length - a.length,
  );
  if (list.length === 0 || !text) return text;
  const alnum = /[A-Za-z0-9]/;
  const source = list
    .map((value) => {
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const head = alnum.test(value[0]) ? "(?<![A-Za-z0-9])" : "";
      const tail = alnum.test(value[value.length - 1]) ? "(?![A-Za-z0-9])" : "";
      return `${head}${escaped}${tail}`;
    })
    .join("|");
  return maskPatterns(text, [{ re: new RegExp(source, "gi") }]);
}

export function maskForModel(text: string, ctx: MaskContext): MaskedText {
  let out = maskExact(text, ctx.secrets ?? []);
  if (ctx.source === "org") return seal(out);
  out = maskExact(out, ctx.reservationNumbers ?? []);
  // 이메일이 먼저 — 로컬 부분이 이름과 같아도(emma@…) 도메인까지 한 번에 가린다.
  out = maskPatterns(out, CONTACT_PATTERNS);
  out = maskGreetingNames(maskNames(out, ctx.names ?? []));
  return seal(maskPatterns(out, OTHER_PATTERNS, { keepDates: true }));
}

/**
 * 지시문 조립 — 틀 글자(코드에 쓴 글자)는 그대로, 끼워 넣는 값은 `MaskedText` 만. 그 밖의 값이 들어오면 던진다.
 * `maskedPrompt\`## Message\n${question}\``
 */
export function maskedPrompt(strings: TemplateStringsArray, ...values: readonly MaskedText[]): MaskedText {
  let out = strings[0];
  values.forEach((value, index) => {
    assertMasked(value, "maskedPrompt");
    out += value.text + strings[index + 1];
  });
  return seal(out);
}

/** 가린 글 묶음을 구분자로 잇는다(구분자는 코드 글자). */
export function joinMasked(parts: readonly MaskedText[], separator: string): MaskedText {
  parts.forEach((part) => assertMasked(part, "joinMasked"));
  return seal(parts.map((part) => part.text).join(separator));
}

/** 가린 뒤 자르기(글자 수 · 끝에 「…」). 가린 표시가 반쯤 잘려도 원래 값은 남지 않는다. */
export function clipMasked(value: MaskedText, max: number): MaskedText {
  assertMasked(value, "clipMasked");
  const chars = Array.from(value.text);
  return chars.length > max ? seal(`${chars.slice(0, max).join("")}…`) : value;
}
