/**
 * AI 답장 도우미 — **순수 함수**(서버 · 시험 어디서나). docs/product/49-guest-message-ai-reply-assist.md §4 · §8
 *
 * - 「답 필요 없음」 판정(15자 미만 · 사진만 · 시스템 · 손님 말 아님).
 * - 과거 답 가리기(코드 · 3자리 이상 숫자 · 방 번호 · URL · 메일 · 전화 · 금액 → `[…]`) — 말투 · 구성 참고용(§7 설계 1).
 * - 자리 표시(`{entry_code_room}` · `{wifi}`) 채우기 / 보는 직원 언어 자리 표시 남기기.
 * - 사람 판단 필요 주제 · 그날 사정에 달린 주제 — 모델의 `needsHuman` 에 더하는 안전망(§4).
 * - 모델 출력 검사(확인 필요 문구는 초안 안의 정확한 부분 문자열, 최대 4개).
 * - 보낸 글 ↔ 초안 비교(그대로 보냄 · 고쳐 보냄) · 이번 달(도쿄) 경계 · 비용 계산.
 */

import { DISCOUNT_RULE, matchesKeywordRule, TEMPERATURE_RULE } from "@/config/ai-guest-policy";
import { maskEntryCodes, MASKED_CODE } from "@/lib/guest-messages/auto-model";
import type { GuestLang } from "@/lib/guest-messages/guest-info-model";
import { messagePlainText } from "@/lib/guest-messages/message-body";
import { MAX_REPLY_CHARS } from "@/lib/guest-messages/inbox-model";
import { ASSIST_LIMITS, LINE_MARK, type AssistCheck } from "@/lib/guest-messages/ai-assist-types";
import { tokyoDateOf, tokyoDayStart } from "@/lib/tokyo-date";

export const MIN_QUESTION_CHARS = 15;
export const PAIR_WINDOW_MS = 12 * 60 * 60 * 1000;
export const MASK = "[…]";

function charCount(text: string): number {
  return Array.from(text).length;
}

// ── 글 꺼내기 · 답 필요 없음 ───────────────────────────────────────────────────

const QUOTE_CUT_RES = [
  /^\s*On .{3,200} wrote:\s*$/im,
  /^\s*-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}/im,
  /^\s*From:\s.+$/im,
  /^.{0,80}(?:님이 작성|のメッセージ|wrote)\s*:\s*$/im,
];

/** 메시지 본문 → 도우미가 읽을 글(사진 · 링크 주소 빼고, 메일 인용 부분 잘라냄). */
export function assistTextOf(body: string | null | undefined): string {
  let text = messagePlainText(body).text;
  for (const re of QUOTE_CUT_RES) {
    const match = re.exec(text);
    if (match && match.index > 0) text = text.slice(0, match.index);
  }
  return text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 이 메시지가 답이 필요한 손님 질문인가(49 §2 걸러내기 — 짧은 인사 · 사진만 · 시스템 · 우리 말은 아님). */
export function needsReplyMessage(message: { direction: string; body: string | null }): boolean {
  if (message.direction !== "guest") return false;
  return charCount(assistTextOf(message.body)) >= MIN_QUESTION_CHARS;
}

export type ThreadMessage = { id: string; direction: string; body: string | null; sent_at: string };

/**
 * 도우미가 가리킬 손님 메시지 — 마지막 손님 메시지. 그 뒤에 우리 답이 이미 있으면 null(답할 차례가 아님),
 * 마지막 손님 메시지가 답 필요 없음이면 null.
 */
export function pickAssistQuestion(messagesAscending: readonly ThreadMessage[]): ThreadMessage | null {
  for (let i = messagesAscending.length - 1; i >= 0; i -= 1) {
    const message = messagesAscending[i];
    if (message.direction === "host") return null;
    if (message.direction === "guest") return needsReplyMessage(message) ? message : null;
  }
  return null;
}

/**
 * 백필용 — 질문(답 필요한 손님 메시지)마다 12시간 안 우리 첫 답(없으면 null). 시간 오름차순 입력.
 * 답은 그 답 **바로 앞의 마지막 질문** 하나에만 붙는다(`pickAssistQuestion` · 보낼 때 붙이기와 같은 규칙) —
 * 사이에 다른 질문이 또 오면 앞 질문은 답 없음.
 */
export function pairQuestions(
  messagesAscending: readonly ThreadMessage[],
): Array<{ question: ThreadMessage; reply: ThreadMessage | null }> {
  const out: Array<{ question: ThreadMessage; reply: ThreadMessage | null }> = [];
  messagesAscending.forEach((message, index) => {
    if (!needsReplyMessage(message)) return;
    const askedAt = Date.parse(message.sent_at);
    let reply: ThreadMessage | null = null;
    for (let j = index + 1; j < messagesAscending.length; j += 1) {
      const next = messagesAscending[j];
      if (Date.parse(next.sent_at) - askedAt > PAIR_WINDOW_MS) break;
      if (needsReplyMessage(next)) break;
      if (next.direction === "host" && assistTextOf(next.body)) {
        reply = next;
        break;
      }
    }
    out.push({ question: message, reply });
  });
  return out;
}

// ── 가리기 ─────────────────────────────────────────────────────────────────────

const URL_RE = /\bhttps?:\/\/[^\s<>()]+|\bwww\.[^\s<>()]+/gi;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const AMOUNT_RE = /(?:[¥￥]|\bJPY\s?)\s?\d[\d,.]*|\d[\d,.]*\s?(?:円|엔|yen\b|JPY\b)/gi;
const PHONE_RE = /\+?\d[\d ()-]{7,}\d/g;
const ROOM_RE = /(?:\broom|\brm\.?|部屋|房间|房)\s*#?\s*[A-Za-z]?\d{1,4}[A-Za-z]?|\b[A-Za-z]?\d{1,4}\s*(?:호실|호|号室|号|号房)/gi;
const DIGITS_RE = /[0-9#*]{3,}/g;
/** 띄어쓰기 · 하이픈이 섞인 숫자 3개 넘게(「12-34」 · 「1 2 3 4」) — 코드를 나눠 쓴 것. 줄은 넘지 않는다.
 *  시간 · 거리(「15:00-22:00」 · 「10-15 minutes」)와 모양이 같아서 **비밀 낱말이 든 문장 안에서만** 쓴다. */
const SPACED_DIGITS_RE = /\d(?:[^\S\n]?-?[^\S\n]?\d){2,}/g;
/** 비밀 낱말(한 · 일 · 영) — 출입 코드 · 비밀번호를 말하는 문장 표지. 후보 걸러내기(`reply-candidates-model.ts`)도 같은 것을 쓴다. */
export const SECRET_WORD_RE =
  /(비밀\s*번호|비번|암호|패스\s*워드|현관\s*번호|도어\s*락|키\s*박스|password|passcode|pass\s*code|\bpin\b|door\s*code|entry\s*code|key\s*code|access\s*code|lock\s*code|keypad|key\s*box|keybox|lockbox|暗証|パスワード|キーボックス|キーナンバー|解錠|ロック番号)/i;
export const WIFI_WORD_RE = /(wi-?fi|와이파이|ワイファイ|ssid)/i;
/** 문장 끝 — 마침표는 뒤에 빈칸 · 끝이 올 때만(「15.00」 · 「wi-fi.net」 이 잘리지 않게). */
export const SENTENCE_SPLIT_RE = /(?<=[!?。！？\n]|\.(?=\s|$))/;

/** 비밀 낱말(와이파이 포함)이 든 문장 — 그리고 그 바로 다음 조각(「Door code:\n12 34」 처럼 줄을 바꿔 값을 쓴 것 · 빈 줄은 건너서)에서만
 *  나눠 쓴 숫자를 가린다. */
function maskSplitCodesInSecretSentences(text: string): string {
  let previousSecret = false;
  return text
    .split(SENTENCE_SPLIT_RE)
    .map((sentence) => {
      // 빈칸 · 줄바꿈뿐인 조각(「Door code:\n\n12 34」 의 빈 줄 · 「Door code.\n12 34」 의 줄바꿈)은 건너뛴다 — 앞 문장의
      // 비밀 상태를 다음 조각까지 넘긴다.
      if (!sentence.trim()) return sentence;
      const flat = sentence.normalize("NFKC");
      const secret = SECRET_WORD_RE.test(flat) || WIFI_WORD_RE.test(flat);
      const masked = secret || previousSecret ? sentence.replace(SPACED_DIGITS_RE, MASK) : sentence;
      previousSecret = secret;
      return masked;
    })
    .join("");
}

function collapseMasks(text: string): string {
  return text.replace(/\[…\](?:[\s,.:/-]*\[…\])+/g, MASK);
}

/** 이름 조각(2자 이상) 가리기 — 그 대화 손님 이름이 과거 글에 남지 않게. */
export function maskNames(text: string, names: ReadonlyArray<string | null | undefined>): string {
  const parts = [
    ...new Set(
      names
        .flatMap((name) => (name ?? "").split(/[\s,.()]+/))
        .map((part) => part.trim())
        .filter((part) => charCount(part) >= 2),
    ),
  ].sort((a, b) => b.length - a.length);
  if (parts.length === 0 || !text) return text;
  // 라틴 글자 이름은 낱말 경계로만(「An」이 「can」 안을 가리지 않게). 한자 · 한글 이름은 띄어쓰기가 없을 수 있어 그대로.
  const source = parts
    .map((part) => {
      const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return /^\p{Script=Latin}+$/u.test(part) ? `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])` : escaped;
    })
    .join("|");
  return text.replace(new RegExp(source, "giu"), MASK);
}

// 인사말의 이름 — 대화의 손님 이름과 표기가 다르거나(한자 · 자동 메일의 예약자 이름) 이름을 모를 때도 남지 않게. 글 첫머리 · 줄 첫머리만 본다.
const NAME_TOKEN = "(?:\\[…\\]|(?:Mr|Mrs|Ms|Miss|Dr)\\.?|\\p{L}\\.(?=\\s)|\\p{L}[\\p{L}\\p{M}'’-]*)";
const GREETING_NAME_RE = new RegExp(
  `((?:^|\\n)[ \\t]*)(Dear|Hi|Hello|Hey|Good (?:morning|afternoon|evening|day)|Bonjour|Hola|Hallo|Ciao|Ch(?:er|ère)|Estimad[oa]|Liebe[rs]?|Car[oa])([ ,、]+)(${NAME_TOKEN}(?:[ \\t]+${NAME_TOKEN}){0,4})(?=[ \\t]*(?:[,!.，、！。:\\n]|$))`,
  "giu",
);
/** 「Hello! 이름」 만 있는 줄. */
const GREETING_LINE_RE = new RegExp(`((?:^|\\n)[ \\t]*)(Hi|Hello|Hey|Hola|Bonjour|Ciao)([!.！]+[ \\t]*)(${NAME_TOKEN}(?:[ \\t]+${NAME_TOKEN}){0,3})(?=[ \\t]*\\n)`, "giu");
/** 쉼표 없이 이어 쓴 「Dear 이름 Thank you …」 — 첫 낱말만. */
const DEAR_NAME_RE = new RegExp(`((?:^|\\n)[ \\t]*)(Dear)([ \\t]+)(${NAME_TOKEN})(?=[ \\t]+\\S)`, "giu");
const NOT_A_NAME = new Set(
  "a again all an and any available both check-in check-out checkin checkout colleague colleagues congratulations customer customers dear everybody everyone folks friend friends future great guest guests host hosts is lady ladies gentleman gentlemen madam madams no now of ok okay or our parking partner please potential sir sirs sorry sure team thank thanks the there traveler travelers traveller travellers unfortunately valued visitor visitors welcome yes you".split(" "),
);
// 한자 · 가타카나 · 로마자 이름만(히라가나가 섞이면 문장이다 — 「鍵は管理人さんへ」). 「さん」 은 직원을 부르는 말이라 보지 않는다.
const JA_NAME_RE = /((?:^|\n)[ \t\u3000]*(?:(?:こんにちは|こんばんは|おはようございます|はじめまして|お世話になっております)[ \u3000、,。.!！\n]*)?)((?:[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}ー・ \u3000]|\[…\]){0,24}(?:[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}ー]|\[…\]))([ \u3000]?(?:様|さま))(?=[\s、,。.!！]|へ(?:\s|$)|$)/gu;
const JA_NOT_NAME_RE = /(?:客|皆|々|ゲスト|オーナー|ホスト|スタッフ|人|名|者|員|法人|団体|会社|家族|同|仕|模|多|有|各位)$/u;
// 「이름님,」 처럼 부르는 자리만. 인사말 바로 뒤에서는 띄어쓰기로 이어져도 이름이다.
const KO_NAME_RE = /((?:^|\n)[ \t]*(?:안녕하세요|안녕하십니까|반갑습니다)?[ \t,.!~]*)((?:[가-힣]{2,5}|\[…\]|[A-Za-z]+(?: [A-Za-z]+){0,3}))( ?(?:고객님|게스트님|님))(?=[,.!~\n]|$|\s+안녕|(?<=(?:안녕하세요|안녕하십니까|반갑습니다)[^\n]{0,30})\s)/gu;
const KO_NOT_NAME = new Set(["고객", "투숙객", "게스트", "선생", "사장", "대표", "여러분", "예약자", "방문객", "부모", "매니저", "직원", "관리자", "담당자", "호스트", "기사", "안녕하세요", "안녕하십니까", "반갑습니다", "모든", "다른", "다음", "이전", "우리", "저희", "소중한", "외국인", "dear", "guest"]);
const ZH_NAME_RE = /((?:^|\n)[ \t]*(?:尊敬的|亲爱的|親愛的))([^\s，,：:!！。]{1,20})(?=[ \t]*(?:[，,：:!！\n]|$))/gu;
const ZH_NOT_NAME_RE = /客|宾|賓|朋友|各位/u;

/** 인사말의 고객 이름 가리기(「Dear 이름,」 · 「이름様」 · 「이름님,」 · 「尊敬的이름」). 「Dear Guest」 · 「お客様」 · 「고객님」 은 그대로. */
export function maskGreetingNames(text: string): string {
  if (!text) return text;
  const maskWords = (words: string, capital: boolean): string | null => {
    const tokens = words.split(/([ \t]+)/);
    const isName = (token: string, index: number) => index % 2 === 0 && !NOT_A_NAME.has(token.toLowerCase());
    const first = tokens.findIndex(isName);
    if (first < 0) return null;
    // 「Hello check-in …」 처럼 문장이 바로 이어진 것은 이름이 아니다.
    if (capital && tokens.length > 1 && tokens.some((token, index) => isName(token, index) && /^\p{Ll}/u.test(token))) return null;
    const last = tokens.findLastIndex(isName);
    return `${tokens.slice(0, first).join("")}${MASK}${tokens.slice(last + 1).join("")}`;
  };
  return text
    .replace(GREETING_NAME_RE, (all: string, start: string, hello: string, gap: string, words: string, offset: number, whole: string) => {
      const letter = /^(?:dear|ch|estimad|liebe|car)/i.test(hello);
      const next = whole.slice(offset + all.length).trimStart()[0] ?? "";
      // 「Hello, Free parking available.」 · 「Hello Elevator Access:」 — 편지 첫머리가 아니면 쉼표 뒤 · 마침표 앞 · 쌍점 앞은 문장일 수 있다.
      if (!letter && (next === ":" || ((/[,、]/.test(gap) || /[.。]/.test(next)) && /[ \t]/.test(words)))) return all;
      if (!letter && /[,、]/.test(gap) && /^\p{Ll}/u.test(words)) return all;
      const masked = maskWords(words, !letter);
      return masked === null ? all : `${start}${hello}${gap}${masked}`;
    })
    .replace(GREETING_LINE_RE, (all, start: string, hello: string, gap: string, words: string) => {
      const masked = maskWords(words, true);
      return masked === null ? all : `${start}${hello}${gap}${masked}`;
    })
    .replace(DEAR_NAME_RE, (all, start: string, hello: string, gap: string, word: string) => (NOT_A_NAME.has(word.toLowerCase()) ? all : `${start}${hello}${gap}${MASK}`))
    .replace(JA_NAME_RE, (all, start: string, name: string, title: string) => (JA_NOT_NAME_RE.test(name) ? all : `${start}${MASK}${title}`))
    .replace(KO_NAME_RE, (all, start: string, name: string, title: string) => (KO_NOT_NAME.has(name.toLowerCase()) ? all : `${start}${MASK}${title}`))
    .replace(ZH_NAME_RE, (all, start: string, name: string) => (ZH_NOT_NAME_RE.test(name) ? all : `${start}${MASK}`));
}

/** 손님 연락처 가리기(URL · 메일 · 전화) — 질문 글에. */
function maskContacts(text: string): string {
  return text.replace(URL_RE, MASK).replace(EMAIL_RE, MASK).replace(PHONE_RE, MASK);
}

/** 저장할 질문 글 — 출입 코드 · 그 손님 이름 · 연락처를 가린다(뜻은 남김). */
export function maskQuestion(text: string, codes: readonly string[], names: ReadonlyArray<string | null | undefined>): string {
  const masked = maskEntryCodes(text, codes).split(MASKED_CODE).join(MASK);
  return collapseMasks(maskContacts(maskNames(masked, names))).slice(0, 4000);
}

/** 과거 답 가리기(§8-3) — 코드 · 이름 · URL · 메일 · 금액 · 전화 · 방 번호 · 3자리 이상 숫자 묶음 → `[…]`.
 *  띄어쓰기 · 하이픈으로 나눠 쓴 숫자(「1 2 3 4」 · 「12-34」)는 비밀 낱말이 든 문장 안에서만 가린다(시간 · 거리는 남김). */
export function maskPastReply(text: string, codes: readonly string[], names: ReadonlyArray<string | null | undefined> = []): string {
  let out = maskEntryCodes(text, codes).split(MASKED_CODE).join(MASK);
  out = maskGreetingNames(maskNames(out, names));
  out = out.replace(URL_RE, MASK).replace(EMAIL_RE, MASK).replace(AMOUNT_RE, MASK).replace(PHONE_RE, MASK);
  out = maskSplitCodesInSecretSentences(out.replace(ROOM_RE, MASK)).replace(DIGITS_RE, MASK);
  return collapseMasks(out).slice(0, 4000);
}

// ── 자리 표시 ─────────────────────────────────────────────────────────────────

export const ASSIST_TOKENS = { entryCode: "{entry_code_room}", wifi: "{wifi}" } as const;

/** 채우지 못한 자리 표시 — 보는 직원 언어(초안이 직원 언어라서, §8 결정). */
export const ASSIST_PLACEHOLDER_LABELS: Record<keyof typeof ASSIST_TOKENS, Record<GuestLang, string>> = {
  entryCode: { ko: "[출입 비밀번호]", ja: "[入室暗証番号]", en: "[Door code]" },
  wifi: { ko: "[와이파이 정보]", ja: "[Wi-Fi情報]", en: "[Wi-Fi details]" },
};

const ENTRY_TOKEN_RE = /\{\s*(?:entry_code[a-z_]*|door_code|room_code|password)\s*\}/gi;
/** 출입 번호로 채워질 자리 표시가 있나 — `fillAssistPlaceholders` 와 같은 표기(모두 그 방 번호로 채워진다). */
export const hasEntryToken = (text: string): boolean => new RegExp(ENTRY_TOKEN_RE.source, "i").test(text);
const WIFI_TOKEN_RE = /\{\s*wifi[a-z_]*\s*\}/gi;

/**
 * `{wifi}` 는 이름표까지 붙은 한 줄로 채워진다(「와이파이: … / 비밀번호: …」). 모델이 앞에 「Wi-Fi:」 같은 이름을 붙였으면 뗀다 —
 * 안 떼면 「와이파이: 와이파이: …」 가 된다. 줄 맨 앞 이름표만(문장 속 낱말은 그대로).
 */
const WIFI_LABEL_BEFORE_TOKEN_RE =
  /^([^\S\n]*)(?:wi-?fi|wlan|와이파이|ワイファイ|無線LAN)[^\S\n]*(?:정보|情報|details|info(?:rmation)?|network|password|비밀번호|パスワード)?[^\S\n]*[:：][^\S\n]*(?=\{\s*wifi[a-z_]*\s*\})/gimu;

export function stripWifiLabelBeforeToken(text: string): string {
  return text.replace(WIFI_LABEL_BEFORE_TOKEN_RE, "$1");
}

/**
 * 모델 초안의 자리 표시 채우기. 값이 없으면(코드 볼 권한 없음 · 이 방 코드 없음 · 와이파이 비어 있음) 보는 직원 언어 자리 표시를 남기고
 * `placeholders` 에 적는다 — 남아 있으면 보내기를 막는다.
 */
export function fillAssistPlaceholders(
  text: string,
  values: { entryCode: string | null; wifi: string | null },
  lang: GuestLang,
): { text: string; placeholders: string[] } {
  const placeholders = new Set<string>();
  const fill = (re: RegExp, value: string | null, label: string) =>
    (source: string) =>
      source.replace(re, () => {
        if (value?.trim()) return value.trim();
        placeholders.add(label);
        return label;
      });
  let out = fill(ENTRY_TOKEN_RE, values.entryCode, ASSIST_PLACEHOLDER_LABELS.entryCode[lang])(text);
  out = fill(WIFI_TOKEN_RE, values.wifi, ASSIST_PLACEHOLDER_LABELS.wifi[lang])(out);
  return { text: out, placeholders: [...placeholders] };
}

/** 보내려는 글에 채우지 않은 자리 표시가 남아 있나(그 초안의 자리 표시 + 날것 토큰). */
export function hasUnfilledPlaceholder(body: string, placeholders: readonly string[]): boolean {
  if (placeholders.some((label) => label && body.includes(label))) return true;
  return new RegExp(ENTRY_TOKEN_RE.source, "i").test(body) || new RegExp(WIFI_TOKEN_RE.source, "i").test(body);
}

// ── 주제 안전망 ────────────────────────────────────────────────────────────────

const SENSITIVE_RE = new RegExp(
  [
    "cancel",
    "refund",
    "\\bpay(?:ment|ing)?\\b",
    // 요금 — 기기 충전(charger · fully charged · charge my phone)으로 끝나는 꼴만 뺀다. 애매하면 요금으로 본다.
    "\\bcharge(?!rs?\\b(?! (?:fee|deposit|cost|rental|extra)))(?!(?<!\\b(?:was|were|been|card|got) fully charge)(?<=\\bfully charge)d\\b(?=\\s*(?:$|[.,!?]|but (?:it|still|not|won|can))))(?!(?<!\\byou charge)s? (?:(?:my|our|the|a|an|your) )?(?:phones?|iphones?|ipads?|laptops?|tablets?|batter(?:y|ies)|devices?|watch(?:es)?|cameras?|evs?|e-?bikes?|power ?banks?)(?:\\s*(?:$|[.,!?])| (?:in|at|here|there|with|using|overnight|and|while|inside|somewhere)\\b))",
    // 안 켜짐 · 충전 안 됨. 「AC 를 켜지 않았어요」처럼 뒤에 물건이 오는 말은 고장이 아니다.
    "(?:won['’]?t|will not|doesn['’]?t|does not|don['’]?t|do not|didn['’]?t|did not|isn['’]?t|is not|aren['’]?t|are not|still not) (?:turn|power|switch)(?:ed|ing)? on(?=\\s*(?:$|[.,!?;]|(?:and|but|at all|anymore|again|even|when|after)\\b))",
    "(?:can['’]?t|cannot|can not|couldn['’]?t|could not|unable to|not able to) (?:turn|power|switch) (?:\\S+ ){0,3}on\\b",
    "(?:not|won['’]?t|doesn['’]?t|isn['’]?t) charg(?:e|ing)\\b",
    "won['’]?t work\\b(?! for (?:us|me)\\b| from (?:the )?(?:rooms?|home)\\b)",
    "invoice",
    "credit card",
    "\\bdamage",
    "change (?:the |my |our )?(?:date|dates|reservation|booking)",
    "\\bextend",
    "extra night",
    "stay longer",
    "(?:more|additional|extra) (?:guest|guests|person|people)",
    "\\bnois",
    "\\bloud\\b",
    "police",
    "unsafe",
    "\\bbroken\\b",
    "not working",
    "doesn'?t work",
    "\\bleak",
    "no hot water",
    "\\bdirty\\b",
    "\\bsmell",
    "cockroach",
    "\\bbugs?\\b",
    "\\bstain",
    "\\blost\\b",
    "left (?:my|behind)",
    "forgot",
    "(?:isn'?t|aren'?t|wasn'?t|is not|are not|not) (?:working|warm|cold|cooling|heating|hot|clean)",
    "complain",
    "취소",
    "환불",
    "결제",
    "청구",
    "날짜.{0,4}(?:변경|바꾸)",
    "예약.{0,4}(?:변경|바꾸)",
    "연장",
    "인원",
    "소음",
    "시끄",
    "경찰",
    "고장",
    "작동.{0,3}안",
    "안 ?돼요",
    "누수",
    "더러",
    "냄새",
    "벌레",
    "분실",
    "잃어버",
    "두고 ?(?:왔|나왔)",
    "가격.{0,6}(?:조정|낮|내려)",
    "에어컨.{0,10}(?:안(?!내)|약하|이상|고장)",
    "히터.{0,10}(?:안(?!내)|약하|이상|고장)",
    "난방.{0,10}(?:안(?!내)|약하|고장)",
    "(?:따뜻|시원|뜨겁|차갑)하지 ?않",
    "불편(?:해요|합니다|했|하네|해서|한 점|함)",
    "キャンセル",
    "返金",
    "支払",
    "請求",
    "日程.{0,3}変更",
    "予約.{0,3}変更",
    "延長",
    "人数",
    "騒音",
    "うるさ",
    "警察",
    "故障",
    "壊れ",
    "動かない",
    "汚",
    "臭",
    "虫",
    "忘れ物",
    "紛失",
    "なくし",
    "エアコン.{0,10}(?:効かな|つかな|動かな|弱|おかし)",
    "暖房.{0,10}(?:効かな|つかな|弱)",
    "(?:暖か|温か|冷た)くな(?:い|らな)",
    "冷えな",
    "苦情",
    "取消",
    "退款",
    "付款",
    "支付",
    "改期",
    "延长",
    "噪音",
    "吵",
    "坏了",
    "不能用",
    "脏",
    "丢",
    "遗失",
    "空调.{0,6}(?:不|坏)",
  ].join("|"),
  "i",
);

const DAY_DEPENDENT_RE = new RegExp(
  [
    "late check[- ]?out",
    "check[- ]?out\\b.{0,15}\\blater?\\b",
    "early check[- ]?in",
    "check[- ]?in\\b.{0,15}\\bearl(?:y|ier)\\b(?! (?:afternoon|evening))",
    "luggage",
    "baggage",
    "\\bbags?\\b",
    "(?:change|move|switch) (?:to )?(?:another |a different |the )?rooms?",
    "room (?:change|move)",
    "(?<!smoke-|smoke |duty-|duty |tax-|tax |gluten-|sugar-)\\bfree\\b",
    "complimentary",
    "늦은 ?체크아웃",
    "레이트 ?체크아웃",
    "체크아웃.{0,10}(?:늦|연장)",
    "늦게 ?체크아웃",
    "얼리 ?체크인",
    "일찍 ?체크인",
    "체크인.{0,6}(?:일찍|빨리)",
    "짐",
    "방.{0,3}(?:변경|이동|바꿔|바꾸|바꿀|옮)",
    "다른 ?방(?!법|향|문|식)",
    "무료",
    "レイト ?チェックアウト",
    "アーリー ?チェックイン",
    "早め.{0,3}チェックイン",
    "早め.{0,3}(?:部屋|入室)",
    "早く.{0,4}チェックイン",
    "チェックイン.{0,8}早",
    "遅.{0,4}チェックアウト",
    "チェックアウト.{0,8}遅",
    "チェックアウト.{0,8}延長",
    "荷物",
    "部屋.{0,3}(?:変更|移動|替え|変え)",
    "無料",
    "延迟退房",
    "晚退房",
    "晚一?点.{0,2}退房",
    "提前入住",
    "行李",
    "换房",
    "免费",
  ].join("|"),
  "i",
);

const LUGGAGE_RE = /luggage|baggage|\bbags?\b|\bsuitcases?\b|짐|캐리어|荷物|スーツケース|キャリー(?:ケース|バッグ)|行李/i;

export function mentionsLuggage(text: string): boolean {
  return LUGGAGE_RE.test(text);
}

/** 「체크인 전 · 체크아웃 뒤」 꼴. 때를 가리키지 않는 체크인 · 체크아웃(「입실 가능한가요」)은 남아서 직원에게 간다. */
const LUGGAGE_WHEN_RE = new RegExp(
  [
    "\\b(?:before|prior to|after|once|until|till|post|pre|on(?: the)?(?: day of)?)[ -](?:(?:the|our|my|your|we|i|can|actual) )*check(?:ing|ed)?[- ]?(?:in|out)(?: (?:time|day))?\\b",
    "(?:체크 ?인|체크 ?아웃|입실|퇴실)(?: ?시간)? ?(?:하기 ?|한 ?|하고 ?)?(?:이전|이후|전|후|뒤|나서|까지|날)(?:에도|에는|에|도|의)?",
    "(?:チェックイン|チェックアウト|入室|退室)(?:の?時間)?(?:の|する|した)?(?:前|後|あと|まで)(?:に|も|の)?",
    "(?:入住|退房)(?:时间|時間)?(?:之|以)?(?:前|后|後)",
  ].join("|"),
  "giu",
);
const LUGGAGE_STORAGE_RE = /(?:luggage|baggage|bag) storage|짐 ?보관|荷物(?:の)?(?:お)?預かり|行李(?:寄存|保管)/i;
const LUGGAGE_ASK_RE = /[?？]|\b(?:can|could|may) (?:we|i)\b|\bis (?:it|there)\b|\bdo you\b|(?:나요|까요|가요|습니까)|ますか|でしょうか|ですか|吗|嗎/i;
const LUGGAGE_STORE_RE = /\b(?:stor(?:e|ing|age)|leave|leaving|keep|keeping|drop|put|hold)\b|맡|보관|두고|둘 ?수|놓|預|置|寄存|存放|寄放|保管|放/i;

/** 짐을 맡기는 말은 짐과 붙은 꼴만 — 「leave after check-out」 「you drop off our bags」 「we put it there」 는 다른 이야기다. */
const LUGGAGE_EN_PHRASE_RE = new RegExp(
  [
    "\\bgood (?:morning|afternoon|evening)\\b",
    "\\bi was wondering\\b",
    "\\bdo you have\\b(?! (?:my|our)\\b)",
    "\\bbe (?:able|possible|allowed|ok|okay)\\b",
    "(?:\\b(?:store|storing|leave|leaving|keep|keeping|hold)|(?<!\\byou )\\bdrop(?:ping)?(?: off)?|(?<=\\b(?:can|could|may|should) (?:we|i) |\\b(?:we|i) (?:can|could|may|should) |\\bto )put) (?:(?:our|my|the|some|any) )?(?:luggages?|baggage|bags?|suitcases?)\\b",
  ].join("|"),
  "gu",
);
/** 짐을 찾는 글 · 지금 와 있다는 글. */
const LUGGAGE_EN_STAFF_RE = /\bwhere(?:s| is| are) (?:our|my|the) (?:luggages?|baggage|bags?|suitcases?)\b(?! storage)|\b(?:is|are|have) (?:our|my) (?:luggages?|baggage|bags?|suitcases?)\b|(?:荷物|スーツケース)[はが]?どこ(?!に預|に置|で預)|\b(?:we|i) (?:are|am|will|would be)\b(?! (?:able|allowed))/;

/** 보관 규칙을 물을 때 쓰는 말 전부. 여기 없는 말이 하나라도 남으면 다른 사정이 있는 글로 본다. 장소 말은 넣지 않는다(「숙소에 두어도 되나」는 방에 들어가는 이야기일 수 있다). */
const LUGGAGE_EN_WORDS = new Set(
  (
    "a an the our my your we i us you it this there is are am do does can could would may will should to for at in of and or if so any some those these " +
    "possible allowed able ok okay please hi hello hey thanks thank ask like know want where how what much long " +
    "luggage luggages baggage bag bags suitcase suitcases store storing storage place somewhere anywhere " +
    "locker lockers service services facility facilities available offer provide option options allow first"
  ).split(" "),
);
const LUGGAGE_CJK_RE = new RegExp(
  [
    // ko
    "(?:서비스|보관함|사물함|락커)(?:을|를)? ?이용(?:할|하)?",
    "안녕하세요|안녕하십니까|감사합니다|고맙습니다|호스트님|혹시|문의 ?(?:드립니다|드려요)|궁금(?:합니다|해요|해서요)",
    "짐|캐리어|맡(?:길|겨|기는|기고|아)|보관(?:함)?|두고|둘(?= ?수)|놓을|놔둘|사물함|락커",
    "수 ?(?:가|는|도)? ?(?:있(?:나요|을까요|는지요?|습니까)|없(?:나요|을까요))|(?:곳|장소|공간|서비스|방법|데)(?:이|가|은|는|도)? ?(?:있(?:나요|을까요|는지요?|습니까))?",
    "되나요|될까요|되는지요?|가능(?:한가요|할까요|한지요?|합니까|하나요)|하나요|할까요|하면|해도|할|해|주(?:실|시나요|나요)",
    "어디(?:에|에다|서)?|어떻게|미리|먼저|싶(?:은데요?|어요|습니다)|알려 ?주세요",
    "에서|에|은|는|이|가|을|를|도|만|요",
    // ja
    "こんにちは|こんばんは|はじめまして|すみません|ありがとうございます|恐れ入りますが",
    "お?手?荷物|スーツケース|キャリー(?:ケース|バッグ)|お?預(?:かって|かり|かる|けて|けられ|けたい|ける|け)|置(?:いて|ける|け|く)|おいて|お(?=いて)|保管",
    "いただ(?:くこと|ける|け|き|く)|もら(?:える|え|う)|くださ(?:い|る)|こと|(?:サービス|場所|所|ロッカー)(?:は|が)?あり(?:ます|ません)(?:か|でしょうか)|場所|サービス|方法|ロッカー",
    "可能|でき(?=ます|る|ませんか)|教えて|どこ(?=に|で)|どう(?:すれば)?|おけ|ませんか|ます|です|でしょう|いい|よろしい|だけ",
    "は|が|を|に|で|も|の|と|か|し|る|て",
    // zh
    "你好|您好|请问|請問|谢谢|謝謝|有没有|有沒有|行李箱?|寄存|存放|寄放|保管|放|存|可以|可否|能否|能不能|能|是否|提供|服务|服務|地方|哪里|哪裡|你们|你們|我们|我們|我|先|想|把|在(?= )|有|吗|嗎|呢|请|請",
  ].join("|"),
  "gu",
);
const LUGGAGE_GREETING_NAME_RE = /^\s*(?:hi|hello|hey|dear)(?: \p{L}+)?\s*[,!.\n]/iu;
const LUGGAGE_MAX_CHARS = 200;

/**
 * 짐 — 정해진 보관 규칙을 묻는 글인가(「체크아웃 뒤 짐을 맡길 수 있나요?」). 51 §3-1(2026-12-25): 이 글만 자동 금지에서 뺀다.
 * 막을 말을 나열하지 않고 **쓸 수 있는 말만 정한다** — 아는 말을 모두 지운 뒤 글자나 숫자가 남으면(날짜 · 방 · 분실 · 다른 부탁) 직원이 본다.
 */
export function isGeneralLuggageQuestion(text: string): boolean {
  const body = text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/\s+/g, " ");
  if (body.length > LUGGAGE_MAX_CHARS || !LUGGAGE_RE.test(body) || !LUGGAGE_ASK_RE.test(body) || !LUGGAGE_STORE_RE.test(body)) return false;
  const withoutWhen = body.replace(LUGGAGE_GREETING_NAME_RE, " ").replace(LUGGAGE_WHEN_RE, " ");
  if (withoutWhen === body.replace(LUGGAGE_GREETING_NAME_RE, " ") && !LUGGAGE_STORAGE_RE.test(body)) return false;
  if (LUGGAGE_EN_STAFF_RE.test(body)) return false;
  const rest = withoutWhen.replace(LUGGAGE_EN_PHRASE_RE, " ").replace(LUGGAGE_CJK_RE, " ");
  return (rest.match(/[\p{L}\p{N}]+/gu) ?? []).every((word) => LUGGAGE_EN_WORDS.has(word));
}

export function assistTopicFlags(question: string): { sensitive: boolean; dayDependent: boolean } {
  const sensitive =
    SENSITIVE_RE.test(question) || matchesKeywordRule(question, DISCOUNT_RULE) || matchesKeywordRule(question, TEMPERATURE_RULE);
  return { sensitive, dayDependent: DAY_DEPENDENT_RE.test(question) };
}

// ── 모델 출력 ─────────────────────────────────────────────────────────────────

export type DraftOutput = {
  kind: "draft" | "direct";
  text: string;
  checks: AssistCheck[];
  needsHuman: boolean;
  reason: string | null;
  /** 손님이 물었거나 답의 근거로 쓴 설비 키(설비 체크표의 `[키]`). 모델이 안 줬으면 null — 자동 보내기 판정이 안전한 쪽으로 본다. */
  equipmentKeys?: string[] | null;
};

/** 설비 키 배열 — 글자 꼴만 본다(이 회사 체크표에 있는 키인지는 판정이 본다). */
function equipmentKeysOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.map((key) => (typeof key === "string" ? key.trim().replace(/^\[|\]$/g, "").slice(0, 64) : "")))].slice(0, 40);
}

/** 확인 필요 문구 — 초안 안의 정확한 부분 문자열만, 겹침 없이, 최대 4개. */
export function filterChecks(text: string, checks: readonly AssistCheck[]): AssistCheck[] {
  const seen = new Set<string>();
  const out: AssistCheck[] = [];
  for (const check of checks) {
    const part = check.text;
    if (!part.trim() || seen.has(part) || !text.includes(part)) continue;
    seen.add(part);
    out.push({ text: part, why: check.why });
    if (out.length >= ASSIST_LIMITS.checks) break;
  }
  return out;
}

function shortString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? Array.from(trimmed).slice(0, max).join("") : null;
}

/** 줄바꿈 표시 하나 = 줄바꿈 하나 — 둘레의 공백과 모델이 바로 뒤에 덧붙인 줄바꿈까지. 잇따른 표시는 빈 줄로 남는다. */
const LINE_MARK_RUN = new RegExp(`[^\\S\\r\\n]*${LINE_MARK}[^\\S\\r\\n]*(?:\\r?\\n[^\\S\\r\\n]*)?`, "g");
const restoreLineMarks = (value: string): string => value.replace(LINE_MARK_RUN, "\n").trim();

/** 모델이 낸 JSON 검사 — 모양이 틀리면 null(초안 실패). */
export function validateDraftOutput(raw: unknown): DraftOutput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.kind !== "draft" && record.kind !== "direct") return null;
  if (typeof record.needsHuman !== "boolean") return null;
  const reason = shortString(record.reason, 200);
  if (record.kind === "direct") return { kind: "direct", text: "", checks: [], needsHuman: true, reason };
  // 서명의 줄바꿈 표시를 모델이 그대로 썼으면 줄바꿈으로 — 확인할 곳은 글과 글자까지 같아야 남으므로 둘을 같이 바꾼다.
  const text = typeof record.text === "string" ? restoreLineMarks(record.text) : "";
  if (!text || charCount(text) > MAX_REPLY_CHARS) return null;
  const rawChecks = Array.isArray(record.checks) ? record.checks : [];
  const checks: AssistCheck[] = [];
  for (const item of rawChecks) {
    if (!item || typeof item !== "object") continue;
    const part = (item as Record<string, unknown>).text;
    const why = shortString((item as Record<string, unknown>).why, 200);
    if (typeof part !== "string" || !why) continue;
    checks.push({ text: restoreLineMarks(part), why });
  }
  return { kind: "draft", text, checks: filterChecks(text, checks), needsHuman: record.needsHuman, reason, equipmentKeys: equipmentKeysOf(record.equipment) };
}

// ── 보낸 글 비교 ───────────────────────────────────────────────────────────────

/** 비교용 정리 — 유니코드 NFC · 앞뒤 공백 · 공백 묶음 하나로. */
export function normalizeForCompare(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

export function sentKindFor(draftHash: string | null, sentHash: string): "sent_as_is" | "sent_edited" {
  return draftHash !== null && draftHash === sentHash ? "sent_as_is" : "sent_edited";
}

// ── 이번 달 · 비용 ─────────────────────────────────────────────────────────────

/** 이번 달(도쿄) 시작 · 다음 달 시작(timestamptz ISO). */
export function tokyoMonthBounds(now: Date): { start: string; endExclusive: string } {
  const ymd = tokyoDateOf(now.toISOString()) as string;
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    start: tokyoDayStart(`${ymd.slice(0, 7)}-01`),
    endExclusive: tokyoDayStart(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01`),
  };
}

/** 도쿄 날짜로 N달 전 그날 0시(+09:00) — 말일은 그 달 마지막 날로(3/31 의 한 달 전 = 2/28 · 29). */
export function tokyoMonthsAgoStart(now: Date, months: number): string {
  const ymd = tokyoDateOf(now.toISOString()) as string;
  const total = Number(ymd.slice(0, 4)) * 12 + (Number(ymd.slice(5, 7)) - 1) - months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(ymd.slice(8, 10)), lastDay);
  return tokyoDayStart(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
}

export type DraftUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

/** 비용(백만분의 1 달러) — 가격은 100만 토큰당 달러라 「토큰 × 가격」이 곧 micro USD. */
export function costMicroUsd(
  usage: DraftUsage,
  price: { input: number; output: number; cacheWrite: number; cacheRead: number },
): number {
  return Math.round(
    usage.input_tokens * price.input +
      usage.output_tokens * price.output +
      (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead,
  );
}

// ── 시험용 가짜 임베딩 ─────────────────────────────────────────────────────────

/** `GUEST_AI_FAKE=1` — 글자 3개 묶음을 칸에 나눠 담고 길이 1로. 같은 글 = 같은 숫자, 비슷한 글 = 가까운 숫자. */
export function fakeEmbedding(text: string, dim: number): number[] {
  const vector = new Array<number>(dim).fill(0);
  const chars = Array.from(text.toLowerCase().replace(/\s+/g, " "));
  for (let i = 0; i < chars.length; i += 1) {
    const gram = chars.slice(i, i + 3).join("");
    let hash = 2166136261;
    for (let k = 0; k < gram.length; k += 1) {
      hash ^= gram.charCodeAt(k);
      hash = Math.imul(hash, 16777619);
    }
    vector[(hash >>> 0) % dim] += 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) {
    vector[0] = 1;
    return vector;
  }
  return vector.map((value) => value / norm);
}

/** pgvector 글 꼴(`[0.1,0.2,…]`). */
export function toVectorLiteral(values: readonly number[]): string {
  return `[${values.map((value) => (Number.isFinite(value) ? Number(value.toFixed(7)) : 0)).join(",")}]`;
}

/** 거리(코사인) → 0~1 유사도. */
export function similarityOf(distance: number): number {
  return Math.max(0, Math.min(1, 1 - distance));
}

// ── 이 예약 방의 손님용 출입 코드 ─────────────────────────────────────────────

/** 손님이 쓰는 공용 출입 번호 종류 — 창고 · 키 박스 · 리넨실은 직원용이라 넣지 않는다(49 §4). */
const GUEST_SHARED_ACCESS = new Set(["roomPassword", "doorPassword"]);

/**
 * 초안 `{entry_code_room}` 대신 값 — 저장소(방 · 건물 공용 줄)에 값이 없을 때만 부른다. 손님용 공용 번호(모든 방 같음 · 현관)가
 * 정확히 하나면 그것, 아니면 null(자리 표시가 남는다). 방 번호는 저장소에만 있다(51a §10-9) — 그 건물에 방 번호가 있으면 부르는 쪽이
 * 이 값을 쓰지 않는다(다른 방 · 직원용 번호는 절대 고르지 않는다).
 */
export function guestEntryCodeFor(
  building: { sharedAccess: ReadonlyArray<{ labelKey: string; code: string }> } | null,
): string | null {
  if (!building) return null;
  const shared = building.sharedAccess.filter((item) => item.code.trim() && GUEST_SHARED_ACCESS.has(item.labelKey));
  return shared.length === 1 ? shared[0].code.trim() : null;
}
