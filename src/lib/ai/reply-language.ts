/**
 * 자동 응답을 어느 언어로 쓸까(51d §5-13) — 고객이 방금 쓴 글이 먼저다. 예약 채널이 준 대화 언어는 비어 있거나 실제와 다를 때가 많다.
 * 외부 호출 없이 글자와 흔한 영어 낱말로만 본다. 모르면 모른다고 한다(추측으로 언어를 바꾸지 않는다).
 */

import { isGuestLang, type GuestLang } from "@/lib/guest-messages/guest-info-model";
import { normalizeGuestLanguage } from "@/lib/guest-messages/inbox-model";

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

/** 영어 문장을 이루는 말. 「thank」 는 넣지 않는다(어느 나라 고객이나 쓰는 인사). */
const ENGLISH_WORDS = new Set(
  ("the is are was were be been do does did can could will would should have has had i we you they it our your my this that these those what when where which who how why " +
    "and with from for at to of there here any some need want know get got go not no if or about may").split(" "),
);
/** 숙소에서 쓰는 영어 — 한국어 · 일본어 글에도 그대로 섞여 쓰인다(「early check-in 가능한가요?」). 이것만으로는 영어 글이 아니다. */
const STAY_WORDS = new Set("check room door key code parking address open work luggage early late arrive arrived arriving available nearby water tomorrow today time please".split(" "));
/** 라틴 글자로 적은 일본어 · 한국어 말끝. */
const ROMANIZED_RE = /\b(?:wa|desu|doko|nanji|kudasai|[a-z]{1,20}mas(?:u|en)|[a-z]{0,20}(?:nayo|seyo|haeyo|yeyo|nikka|nida))\b/i;
/** 메일 머리 · 기기 서명 — 고객이 쓴 말이 아니다. */
const MAIL_LINE_RE = /^[ \t]*(?:(?:re|fwd?)[ \t]*:.*|sent from .*|.*(?:에서 보냄|から送信))$/gim;
/** 중국어에만 쓰는 글자 — 가타카나 가게 이름이 섞인 중국어를 일본어로 보지 않게. */
const CHINESE_ONLY_RE = /[請请问吗嗎怎们們你這这]/;
/** 한글 · 일본어 한 글자는 라틴 글자 두 개쯤의 말을 담는다. */
const CJK_WEIGHT = 2;

/** 글만 보고 아는 언어. 짧은 인사 · 한자만 · 그 밖의 언어는 null. */
export function writtenLanguage(text: string): GuestLang | null {
  const body = text.normalize("NFKC").replace(/<[^<>]*>/g, " ").replace(/https?:\/\/\S+/gi, " ").replace(MAIL_LINE_RE, " ");
  const latin = count(body, /\p{Script=Latin}/gu);
  const hangul = count(body, /\p{Script=Hangul}/gu);
  // 「の」 하나는 중국어 글 · 가게 이름에도 쓰인다.
  const hiragana = count(body, /(?!の)\p{Script=Hiragana}/gu);
  const kana = hiragana + count(body, /\p{Script=Katakana}/gu);
  const japanese = kana > 0 && (hiragana > 0 || !CHINESE_ONLY_RE.test(body)) ? kana + count(body, /[の\p{Script=Han}]/gu) : 0;
  const words = body.toLowerCase().match(/\p{Script=Latin}+/gu) ?? [];
  const known = words.filter((word) => ENGLISH_WORDS.has(word) || STAY_WORDS.has(word));
  const distinct = new Set(known).size;
  const sentence = hangul + kana === 0 || known.some((word) => ENGLISH_WORDS.has(word));
  const english = sentence && !ROMANIZED_RE.test(body) && (distinct >= 3 || (distinct >= 2 && known.length >= words.length * 0.4));
  const [lang, size] = hangul >= japanese ? (["ko", hangul] as const) : (["ja", japanese] as const);
  // 영어 문장 속의 건물 · 가게 · 사람 이름은 언어를 바꾸지 않는다.
  if (size > 0 && (!english || size * CJK_WEIGHT >= latin)) return lang;
  return english ? "en" : null;
}

/** 답할 언어 — 고객이 쓴 글(오래된 것부터)을 최근 것부터 보고, 모두 모르면 대화 언어 › 영어. */
export function replyLanguage(guestTexts: readonly string[], conversationLanguage: string | null | undefined): GuestLang {
  for (const text of [...guestTexts].reverse()) {
    const lang = writtenLanguage(text);
    if (lang) return lang;
  }
  const code = normalizeGuestLanguage(conversationLanguage);
  return isGuestLang(code) ? code : "en";
}
