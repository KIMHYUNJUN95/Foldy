/**
 * 유라에게 넘기는 **바깥 글**(손님 글 · 우리가 보낸 답 · 내부 메모 · 번역문 · 넘긴 일 메모 · 저장 답장 · 자동 안내 본문)의 가리기 — 문서 51c 「Y5-4a」.
 *
 * 순수 함수만 있다(DB 없음). 회사 저장소의 방 번호 · 와이파이는 로더가 이보다 먼저 `maskStoredAccessCodes` 로 가린다.
 * **어드민이 물어도 같다** — 화면의 코드 보기 권한과 상관없이 유라의 답에는 비밀값이 없다.
 *
 * 가리는 것(문장째가 아니라 **값만** `[…]` 로 — 날짜 · 시각 · 금액 · 방 번호는 남긴다):
 * 1. 건물 칸에 등록된 값(공용 출입 번호 · 와이파이 이름 · 비밀번호. 4자리 이상 숫자는 방 번호 · 호실 꼴 안에 있어도) — 그대로 적힌 꼴은 `maskForModel`, 기호를 뗀 꼴 ·
 *    사이에 띄어쓰기 · 기호가 낀 꼴 · 전각 숫자는 여기서.
 * 2. 비밀 낱말(비밀번호 · 코드 · 번호 · 와이파이 · 도어락 …)이 있는 문장과 그 앞뒤 문장의 번호(숫자 3자리 이상 · 글자와 숫자가 섞인 토막).
 * 3. 「비밀번호는 ○○」처럼 비밀 낱말 바로 뒤의 값 — 숫자가 없어도.
 * 4. 번호가 주인인 짧은 글(「4821#」 「1234입니다」) — 앞 메시지를 모르는 미리보기 · 검색 조각에서도.
 * 5. 대화에서 비밀 낱말이 나온 뒤 가까운 메시지(`afterSecretTalk`, 로더가 정함)의 번호 · 한 토막짜리 답.
 * 6. 전화(0 · + 로 시작하지 않는 꼴 포함) · 이메일 · 메신저 ID. 손님 글은 `maskForModel` 의 개인 정보 규칙(여권 · 카드 · 주소 …)도 거친다.
 *
 * `source: "org"`(회사가 쓴 저장 답장 · 자동 안내)는 숙소 주소 · 우편번호를 남긴다 — 번호 · 와이파이 · 연락처 규칙은 같다.
 *
 * 남는 한계(문서 51c 에 적었다): 비밀 낱말도 문맥도 없이 긴 글 속에 적힌 미등록 번호, 흔한 낱말과 같은 글자 비밀번호,
 * 글자와 숫자가 섞인 등록값의 숫자 부분만 적힌 경우, 방 저장소 번호의 변형(값을 볼 수 없다).
 */

import { MASK, maskForModel } from "@/lib/ai/mask";

type BuildingSecretSource = { guestInfo: { wifiName: string; wifiPassword: string }; sharedAccess: ReadonlyArray<{ code: string }> };

/** 모든 건물의 가릴 값 — 손님 메시지 도우미(`secretsOf`)와 같은 칸: 공용 출입 번호 + 와이파이 이름 · 비밀번호. */
export function buildingSecrets(buildings: readonly BuildingSecretSource[]): string[] {
  const all = buildings.flatMap((building) => [...building.sharedAccess.map((access) => access.code), building.guestInfo.wifiName, building.guestInfo.wifiPassword]);
  return [...new Set(all.filter((value) => typeof value === "string" && value.trim()))];
}

export type OutsideMaskOptions = {
  /** guest(기본) = 손님 · 직원이 쓴 글. org = 회사가 쓴 저장 답장 · 자동 안내(주소 · 우편번호를 남긴다). */
  source?: "guest" | "org";
  /** 번호 · 비밀 낱말은 부르는 쪽이 이미 문장째 숨겼다(`guide-mask.ts`) — 등록된 값 · 연락처만 가린다. 노선 번호 · 비상 전화 같은 숫자를 다시 지우지 않게. */
  registeredOnly?: boolean;
  /** 대화에서 바로 앞 메시지들에 비밀 낱말이 나왔다(또는 앞이 잘린 조각이다) — 글 전체를 「번호가 답일 수 있는 자리」로 본다. */
  afterSecretTalk?: boolean;
};

// ── 자리 대응이 있는 NFKC 사본 ─────────────────────────────────────────────────────
type View = { text: string; starts: number[]; ends: number[] };
type Range = [number, number];

/** 함께 펴야 하는 글자 묶음: 풀어쓴 한글 자모 · 반각 가나 + 탁점 · 글자 + 결합 부호. */
const CLUSTER = /[\u1100-\u115F][\u1160-\u11A7][\u11A8-\u11FF]?|[\uFF66-\uFF9D][\uFF9E\uFF9F]|[^\p{M}]\p{M}+|[\s\S]/gu;
/** 다른 나라 숫자(४ · ٤ …) → 0~9. 같은 글자 체계의 숫자는 0 부터 열 개가 이어져 있다. */
function plainDigit(char: string): string {
  if (!/^\p{Nd}$/u.test(char) || /^\d$/.test(char)) return char;
  let zero = char.codePointAt(0)!;
  let value = 0;
  while (value < 9 && /^\p{Nd}$/u.test(String.fromCodePoint(zero - 1))) {
    zero -= 1;
    value += 1;
  }
  return String(value);
}

/** 글자 묶음마다 NFKC 로 편 사본(전각 숫자 · 기호 → 반각, 풀어쓴 글자 → 한 글자) — 사본의 각 글자가 원문의 어느 자리인지 함께 든다. */
function viewOf(text: string): View {
  const starts: number[] = [];
  const ends: number[] = [];
  let out = "";
  let offset = 0;
  for (const [char] of text.matchAll(CLUSTER)) {
    const normal = /^[\0-\x7F]$/.test(char) ? char : Array.from(char.normalize("NFKC"), plainDigit).join("");
    for (let index = 0; index < normal.length; index += 1) {
      starts.push(offset);
      ends.push(offset + char.length);
    }
    out += normal;
    offset += char.length;
  }
  return { ends, starts, text: out };
}

/** 자리를 지키며 지운다(글자 수 그대로) — 숫자도 글자도 띄어쓰기도 아닌 칸. */
const HOLE = "\u0001";
const blank = (text: string, ranges: readonly Range[]) => {
  if (ranges.length === 0) return text;
  const chars = text.split("");
  for (const [from, to] of ranges) for (let index = from; index < to; index += 1) chars[index] = HOLE;
  return chars.join("");
};
const find = (text: string, pattern: RegExp, group = 0): Range[] => {
  const out: Range[] = [];
  for (const match of text.matchAll(pattern)) {
    const whole = match.index ?? 0;
    if (group === 0) {
      if (match[0].length > 0) out.push([whole, whole + match[0].length]);
      continue;
    }
    const part = match[group];
    if (!part) continue;
    const at = whole + match[0].lastIndexOf(part);
    out.push([at, at + part.length]);
  }
  return out;
};

// ── 남기는 숫자(날짜 · 시각 · 금액 · 수량 · 방 번호) ────────────────────────────────
const MONTHS = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const LATIN_UNITS =
  "nights?|guests?|people|persons?|pax|adults?|child(?:ren)?|kids?|days?|hours?|hrs?|minutes?|mins?|weeks?|months?|years?|yrs?|km|cm|mm|m|kg|mb|gb|ghz|mhz|mbps|sqm|yen|won|usd|eur|krw|gbp|aud|cad|sgd|hkd|twd|cny|thb|dollars?|euros?|bucks|pounds?|percent|times|beds?|rooms?|towels?|bags?|pieces?";
const MONEY_UNITS = "万円|千円|円|만\\s?원|천\\s?원|원(?![래하인])|엔|元|ウォン|ドル|ユーロ|달러|유로|%";
const SMALL_UNITS = "시간|時間|개월|ヶ月|か月|박|泊|명|名様?|人|분|分|개|個|枚|本|台|일|日|월|月|시|時|주|초|秒|층|階|살|歳|才|번째|회|回";
const PROTECTED: readonly RegExp[] = [
  /(?<!\d)\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d)/g,
  /(?<![\d/.-])\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?(?![\d/.-])/g,
  new RegExp(`(?<![a-z])${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+\\d{4}(?!\\d))?`, "gi"),
  new RegExp(`(?<!\\d)\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTHS}(?![a-z])(?:,?\\s+\\d{4}(?!\\d))?`, "gi"),
  /(?<!\d)\d{1,4}\s?(?:年|년)(?:\s?\d{1,2}\s?(?:月|월))?(?:\s?\d{1,2}\s?(?:日|일))?/g,
  /(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])/g,
  /(?<!\d)\d{1,2}\s?(?:a\.m\.|p\.m\.|am|pm|st|nd|rd|th|f|h)(?![a-z])/gi,
  /(?<!\d)\d(?:\.\d)?\s?g(?:hz)?(?![a-z])/gi,
  /(?<!\d)\d{1,3}(?:,\d{3})+(?:\.\d+)?/g,
  /\p{Sc}\s?\d[\d,.]*/gu,
  new RegExp(`(?<![\\d.,])\\d+(?:[.,]\\d+)*\\s?(?:${LATIN_UNITS})(?![a-z])`, "gi"),
  new RegExp(`(?<![\\d.,])\\d+(?:[.,]\\d+)*\\s?(?:${MONEY_UNITS})`, "g"),
  new RegExp(`(?<!\\d)\\d{1,3}\\s?(?:${SMALL_UNITS})`, "g"),
  /(?<!\d)\d{1,4}\s?(?:호실|호|号室|号)/g,
  /(?<![a-z])(?:room|rm|unit|apt|apartment|suite|floor|flight|bldg|building)\s*(?:no\.?|number|#)?\s*[a-z]{0,2}\d{1,4}[a-z]?(?![0-9a-z])/gi,
  /(?:룸|방|部屋|ルーム)\s?\d{1,4}(?!\d)/g,
];

/** 숫자가 따라와도 비밀이 아닌 「○○ 번호 · ○○ code」 — 낱말 판정에서 빼고, 바로 뒤 번호는 남긴다. */
const BENIGN = new RegExp(
  "(?:" +
    "(?:예약|전화|휴대폰|핸드폰|방|호실|주문|확인|우편|계좌|여권|차량|항공편|국가)\\s?번호|(?:예약|쿠폰|할인|국가|우편)\\s?코드|편명|qr\\s?코드|" +
    "(?:予約|電話|携帯|部屋|確認|郵便|注文|口座|パスポート)番号|(?:予約|クーポン|qr)\\s?コード|便名|" +
    "(?<![a-z])(?:room|reservation|booking|confirmation|phone|mobile|cell|telephone|contact|flight|order|tracking|passport|account|reference|ref|invoice|receipt|plate|house|street|seat)\\s?(?:number|no\\.?|num|#)(?![a-z])|" +
    "(?<![a-z])(?:zip|postal|post|promo|coupon|discount|country|area|qr|bar|dress|referral|reservation|booking|confirmation)\\s?codes?(?![a-z])" +
    ")(?:\\s*(?:is|was|:|=|#|は|が|는|은|이|가))?\\s*(?:[a-z]{0,3}\\d[\\d\\- ]*\\d|\\d)?",
  "gi",
);

// ── 비밀 낱말 ─────────────────────────────────────────────────────────────────────
const STRONG = "pass\\s?words?|pass\\s?codes?|passwd|pwd|(?<![a-z])pw(?![a-z])|(?<![a-z])pin(?:\\s?(?:code|number))?(?![a-z])|비밀\\s?번호|비번|암호|패스워드|パスワード|暗証(?:番号)?|暗号|密码|密碼";
const TOPIC =
  STRONG +
  "|(?<![a-z])codes?(?![a-z])|코드|번호|番号|コード|wi-?\\s?fi|와이파이|ワイファイ|ssid|key\\s?pad|lock\\s?box|key\\s?box|키\\s?박스|키패드|도어\\s?락|도어록|출입|キーボックス|キーパッド|解錠|オートロック|오토락";
const NEARBY =
  TOPIC +
  "|(?<![a-z])(?:un)?locks?(?![a-z])|ロック|잠금|(?<![a-z])keys?(?![a-z])|열쇠|鍵|(?<![a-z])doors?(?![a-z])|(?<![a-z])gate(?![a-z])|entrance|(?<![a-z])entry(?![a-z])|현관|玄関|入口|입구|mailbox|우편함|ポスト|금고|金庫|locker|락커|ロッカー|사물함";
const NEARBY_RE = new RegExp(NEARBY, "i");
const TOPIC_WORD_RE = new RegExp(`^(?:${NEARBY})$`, "i");

/** 한 자리씩 나눠 쓸 때 사이에 끼는 것 — 띄어쓰기 · 이음표 · 쉼표 · 점 · 막대 · 괄호 …. */
const WIDE_SEP = "[\\s\\-‐‑–—_.·・|:+/,、()]{1,5}";
/** 한 자리씩 나눠 쓴 번호(「3, 1, 4」 「7 - 7 - 8 - 8」 「7・7・8・8」) — 비밀 낱말 가까이에서만. */
const SPLIT_DIGITS = new RegExp(`(?<!(?:rooms?|floors?|units?)\\s?)(?<!\\d[,.:/]?)\\d(?:${WIDE_SEP}\\d){2,}(?!\\d|[,.:/]\\d)`, "gi");

/** 비밀 낱말 뒤에 와도 값이 아닌 흔한 낱말 — 「password is sent …」. */
const PLAIN_WORDS = new Set(
  (
    "that this then there here they them their what when where which while will with would your yours from have been being were also same different written printed provided available required needed changed wrong incorrect correct invalid working located shown displayed included attached below above please should could must very still already just only always never case sensitive usually automatically generated updated expired reset unique given shared listed found inside outside near next after before during until once upon arrival checkin checkout check booking airbnb email mail message lower upper lowercase uppercase digits numbers letters simple easy hard long short secret private hidden unknown missing empty blank none null free open protected something anything nothing like about okay fine thanks thank sorry door room house wifi wi-fi code codes guidebook manual binder welcome table router back front under behind taped stuck posted sent send into onto over both each every some more most much many such than too not now yes sure perfect great hello received understood noted arrived sounds good morning evening tomorrow tonight today alright awesome wonderful excellent gotcha yesterday whatsapp telegram instagram kakaotalk wechat google apple iphone android manager reminder please instead anymore connected attached unstable stable slow fast strong weak down broken spotty included complimentary offline online reliable passport name network confirmed absolutely certainly appreciate cheers really maybe probably actually again later soon ready done right left side main info information detail details instruction instructions number password passcode keypad lockbox required"
  ).split(" "),
);
const VALUE = "[A-Za-z0-9][A-Za-z0-9!@#$%^&*_+\\-.]{2,}[A-Za-z0-9!@#$%^&*_+]";
const AFTER_STRONG = new RegExp(`(?:${STRONG})([^\\S\\n]*(?:는|은|이|가|도|は|が|も)?[^.!?。\\n${HOLE}]{0,40}?(?:(?<![a-z])(?:is|was)(?![a-z])|[:=→]|->)[^\\S\\n]*["'“‘「『(\\[]?|(?:는|은|이|가|도|は|が|も|[^\\S\\n])[^\\S\\n]*["'“‘「『(\\[]?)(${VALUE})`, "gi");
/** 「password is still …」 「was changed to …」 — 이음말 뒤에서 값 앞에 끼는 말. 다른 흔한 낱말이 나오면 값이 아니라 설명이다. */
const FILLER = "(?:still|now|just|currently|simply|always|actually|again|changed|updated|reset|set|to|called|the|same|as|before)";
const AFTER_FILLER = new RegExp(`(?:${STRONG})[^.!?。\\n${HOLE}]{0,40}?(?<![a-z])(?:is|was|has been)(?:[^\\S\\n]{1,3}${FILLER}(?![a-z])){1,4}[^\\S\\n]{1,3}["'“‘(\\[]?(${VALUE})`, "gi");
/** 이음말 없이 바로 붙은 값: 한국어 · 일본어 낱말과 줄임말(pw)은 늘, 영어 낱말은 거기서 구절이 끝날 때만(「password manager works」 는 남긴다). */
const AFTER_BARE = new RegExp(`(?:비밀\\s?번호|비번|암호|패스워드|パスワード|暗証番号|暗号|密码|密碼|(?<![a-z])(?:pw|pwd|passwd)(?![a-z]))[^\\S\\n]{1,3}(${VALUE})`, "gi");
const AFTER_BARE_END = new RegExp(`(?:pass\\s?words?|pass\\s?codes?)[^\\S\\n]{1,3}(${VALUE})(?=[^\\S\\n]{0,3}(?:[,.!)\\n]|$))`, "gi");
/** 줄표로 이은 값(「password - ○○」). */
const AFTER_DASH = new RegExp(`(?:${STRONG})[^\\S\\n]{1,3}[-–—][^\\S\\n]{1,3}(${VALUE})`, "gi");
/** 「비밀번호는 소문자로 ○○ 입니다」 — 사이에 한국어 · 일본어 말이 끼고, 값 바로 뒤가 「입니다 · です」 로 끝난다. */
const COPULA = "(?:입니다|이에요|예요|이예요|이야|이고|이며|임(?![가-힣])|です|になります|でございます)";
const AFTER_CJK_GAP = new RegExp(`(?:비밀\\s?번호|비번|암호|패스워드|パスワード|暗証番号|暗号|번호)[^A-Za-z0-9.!?。\\n${HOLE}]{1,24}(${VALUE})[^\\S\\n]{0,3}${COPULA}`, "gi");
/** 앞이 잘린 조각(「…ssword for … is ○○」)의 첫 토막이 비밀 낱말의 끝이면 그 낱말로 되돌려 본다. */
const CUT_WORDS = ["password", "passwords", "passcode", "비밀번호", "패스워드", "パスワード", "暗証番号"];
function healCutHead(text: string): { text: string; shift: number } {
  const head = /^(?:\.\.\.|…)([A-Za-z]{2,}|[가-힣]{1,4}|[ァ-ヶー]{1,5}|[一-龥]{1,4})/.exec(text);
  if (!head) return { shift: 0, text };
  for (let size = head[1].length; size > 0; size -= 1) {
    const part = head[1].slice(0, size).toLowerCase();
    const word = CUT_WORDS.find((item) => item.endsWith(part));
    if (word) return { shift: word.length - part.length, text: text.slice(0, 3) + word.slice(0, word.length - part.length) + text.slice(3) };
    if (/^[A-Za-z]/.test(part)) break;
  }
  return { shift: 0, text };
}
const AFTER_LABEL = new RegExp(`(?:wi-?\\s?fi|와이파이|ワイファイ|ssid|network|네트워크|ネットワーク|(?<![a-z])pass(?![a-z])|(?<![a-z])id(?![a-z])|아이디)(?:\\s?(?:name|이름|名))?\\s*[:=]\\s*["'“(\\[]?(${VALUE})`, "gi");
const NET = "(?:wi-?\\s?fi|와이파이|ワイファイ|ssid|network|네트워크|ネットワーク)";
/** 와이파이 이름: 「wifi name is ○○」 「wifi name - ○○」 은 어떤 값이든, 「wifi is ○○」 은 이름처럼 생긴 값(OceanBreeze · net5)만. */
const AFTER_NET_NAME = new RegExp(`${NET}[^\\S\\n]?(?:name|이름|名前?)[^\\S\\n]{0,3}(?:(?:is|was)(?![a-z])|[:=–—-]|은|는|が|は)[^\\S\\n]{0,3}["'“‘「(\\[]?(${VALUE})`, "gi");
const AFTER_NET = new RegExp(`${NET}[^\\S\\n]{0,3}(?:(?:is|was)(?![a-z])|[–—-]|은|는|が|は)[^\\S\\n]{1,3}["'“‘「(\\[]?(${VALUE})`, "gi");
const looksLikeName = (token: string) => /[a-z][A-Z]|\d|_/.test(token);
/** 이름표 다음 줄에 값만 적은 꼴(「Password:\\nriverside」 「와이파이 이름\\nOceanBreeze」). */
const NEXT_LINE = new RegExp(`(?:${STRONG}|${NET}[^\\S\\n]?(?:name|이름|名前?)?)[^\\S\\n]{0,3}[:=]?[^\\S\\n]{0,3}\\n\\s{0,3}(${VALUE})[^\\S\\n]{0,3}(?=\\n|$)`, "gi");
const hasSymbolOrDigit = (token: string) => /[^A-Za-z]/.test(token);
const isPlain = (token: string) => PLAIN_WORDS.has(token.toLowerCase());

// ── 번호 토막 ─────────────────────────────────────────────────────────────────────
const DIGIT_TOKEN = /[#*]{0,2}\d(?:[ \t\-._·]{0,2}\d){2,}[#*]{0,2}/g;
const MIXED_TOKEN = /(?<![A-Za-z0-9])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*(?![A-Za-z0-9])/g;
function numberTokens(work: string): Range[] {
  const mixed = find(work, MIXED_TOKEN).filter(([from, to]) => {
    const token = work.slice(from, to);
    const digits = token.replace(/\D/g, "").length;
    // 「24-hour」 「3-day」 같은 낱말은 남긴다: 이음표가 있으면 숫자 3자리 이상일 때만.
    return /[-_]/.test(token) ? digits >= 3 : token.length >= 4;
  });
  return [...mixed, ...find(blank(work, mixed), DIGIT_TOKEN)];
}

// ── 연락처 ────────────────────────────────────────────────────────────────────────
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONES: readonly RegExp[] = [
  /\+\d[\d\s\-().]{6,}\d/g,
  /(?<![\d-])\d{2,4}-\d{3,4}-\d{4}(?![\d-])/g,
  /(?<![\d.])\d{2,4}[ .]\d{3,4}[ .]\d{4}(?![\d.])/g,
];
const ZERO_PHONE = /(?<![\d-])0\d{1,4}[-\s.)]{0,2}\d{1,4}[-\s.]?\d{3,4}(?![\d-])/g;
const TWO_GROUP_PHONE = /(?<![\d-])(\d{4})-(\d{4})(?![\d-])/g;
const isClock = (value: string) => Number(value.slice(0, 2)) < 24 && Number(value.slice(2)) < 60;
const isYear = (value: string) => Number(value) >= 1900 && Number(value) <= 2100;
const MESSENGER =
  "(?<![a-z])(?:line|kakao\\s?talk|kakao|wechat|weixin|whatsapp|telegram|instagram|insta)(?![a-z])|라인|카카오톡|카카오|카톡|위챗|텔레그램|인스타그램|인스타|ライン|カカオトーク|カカオ|微信|テレグラム|インスタ";
/** 띄어쓰기는 3칸까지만 — 상한이 없으면 「LINE」 뒤의 긴 빈칸에서 몇 분씩 멈춘다. */
const MESSENGER_ID = new RegExp(`(?:${MESSENGER})[^\\S\\n]{0,3}((?:id|아이디|アイディー)?)[^\\S\\n]{0,3}((?:(?:is|는|은|は|が)(?![a-z])|[:=@])?)[^\\S\\n]{0,3}@?(${VALUE})`, "gi");

function contactRanges(plain: string, work: string): Range[] {
  const out: Range[] = [...find(plain, EMAIL)];
  for (const pattern of PHONES) out.push(...find(work, pattern));
  for (const [from, to] of find(work, ZERO_PHONE)) {
    const digits = work.slice(from, to).replace(/\D/g, "").length;
    if (digits >= 9 && digits <= 11) out.push([from, to]);
  }
  for (const match of work.matchAll(TWO_GROUP_PHONE)) {
    const [whole, first, second] = match;
    // 「1500-1800」(시각) · 「2024-2025」(연도) · 「3000-5000」(범위)은 전화가 아니다.
    if ((isClock(first) && isClock(second)) || (isYear(first) && isYear(second)) || (first.endsWith("00") && second.endsWith("00"))) continue;
    out.push([match.index ?? 0, (match.index ?? 0) + whole.length]);
  }
  for (const match of plain.matchAll(MESSENGER_ID)) {
    const [whole, idWord, joiner, token] = match;
    const explicit = idWord !== "" || /[:=@]/.test(joiner) || whole.includes("@");
    if (!(explicit ? !isPlain(token) : /[\d_.]/.test(token) && token.length >= 4)) continue;
    const at = (match.index ?? 0) + whole.lastIndexOf(token);
    out.push([at, at + token.length]);
  }
  return out;
}

// ── 등록값의 변형 ─────────────────────────────────────────────────────────────────
const GAP = "[\\s\\-_.·]{0,2}";
const coreOf = (secret: string) => secret.normalize("NFKC").replace(/[^0-9A-Za-z]/g, "");
const isDigitSecret = (secret: string) => /^\d{3,}$/.test(coreOf(secret));
function secretVariantRanges(plain: string, work: string, secrets: readonly string[]): Range[] {
  const out: Range[] = [];
  for (const secret of secrets) {
    const core = coreOf(secret);
    const spread = core.split("").join(GAP);
    // 한 자리씩 넓게 나눠 쓴 숫자 등록값(「4 - 8 - 2 - 1」) · 등록값의 기호 자리에 띄어쓰기가 낀 꼴(「sakura - pass」).
    const parts = /^\d{4,}$/.test(core) ? core.split("") : secret.normalize("NFKC").split(/[^0-9A-Za-z]+/).filter(Boolean);
    if (core.length >= 4 && parts.length > 1) out.push(...find(plain, new RegExp(`(?<![0-9A-Za-z])${parts.join(WIDE_SEP)}(?![0-9A-Za-z])`, "gi")));
    if (/^\d{3,}$/.test(core)) {
      // 4자리 이상이면 방 번호 · 호실 · 연도 꼴 안에 있어도 가린다(새는 것보다 과하게 가리는 쪽) — 더 긴 숫자 · 천 단위 금액의 일부만 뺀다.
      if (core.length >= 4) {
        out.push(...find(plain, new RegExp(`[#*]{0,2}(?<!\\d)${spread}(?!\\d|,\\d{3}(?!\\d))[#*]{0,2}`, "g")));
        continue;
      }
      // 3자리도 `#` · `*` 가 바로 뒤에 붙었으면 번호로 적은 것이다.
      out.push(...find(plain, new RegExp(`(?<!\\d)${spread}[#*]{1,2}`, "g")));
      // 그 밖의 3자리: 날짜 · 시각 · 금액 · 방 번호 안의 숫자는 건드리지 않게 남기는 숫자를 지운 사본에서, 낱말 경계로.
      out.push(...find(work, new RegExp(`(?<![0-9A-Za-z])(?<!\\d[-./:,])[#*]{0,2}${spread}[#*]{0,2}(?![0-9A-Za-z])(?![-./:,]\\d)`, "g")));
    } else if (core.length >= 4 && /\d/.test(core) ? true : core.length >= 6) {
      if (/[0-9A-Za-z]/.test(core)) out.push(...find(plain, new RegExp(`(?<![0-9A-Za-z])${spread}(?![0-9A-Za-z])`, "gi")));
    }
  }
  return out;
}

// ── 문장 ──────────────────────────────────────────────────────────────────────────
function sentenceRanges(text: string): Range[] {
  const out: Range[] = [];
  let from = 0;
  for (const match of text.matchAll(/(?:[!?。\n]|\.(?=\s|$))\s*/g)) {
    const to = (match.index ?? 0) + match[0].length;
    out.push([from, to]);
    from = to;
  }
  if (from < text.length) out.push([from, text.length]);
  return out;
}

const SHORT_TEXT_MAX = 40;
const SHORT_REST_MAX = 6;
const letters = (text: string) => (text.match(/\p{L}/gu) ?? []).length;

const tokenRange = (match: RegExpMatchArray, token: string): Range => {
  const start = (match.index ?? 0) + match[0].lastIndexOf(token);
  return [start, start + token.length];
};

function secretRanges(view: View, secrets: readonly string[], options: OutsideMaskOptions): Range[] {
  const plain = view.text;
  // 본체가 먼저 가린 자리(••••)와 거기 붙은 숫자 · 쉼표(「12,••••」)는 통째로.
  const out: Range[] = find(plain, /[\d,.#*-]*•{2,}[\d,.#*•-]*/g);
  const kept = PROTECTED.flatMap((pattern) => find(plain, pattern));
  const work = blank(plain, kept);
  out.push(...contactRanges(plain, work), ...secretVariantRanges(plain, work, secrets));
  if (options.registeredOnly) return out;

  const calm = blank(work, find(work, BENIGN));
  const sentences = sentenceRanges(calm);
  const hot = sentences.map(([from, to]) => NEARBY_RE.test(calm.slice(from, to)));
  sentences.forEach(([from, to], index) => {
    if (!(options.afterSecretTalk || hot[index] || hot[index - 1] || hot[index + 1])) return;
    const part = calm.slice(from, to);
    out.push(...[...numberTokens(part), ...find(part, SPLIT_DIGITS)].map(([a, b]): Range => [from + a, from + b]));
  });

  const valuesFrom = out.length;
  for (const match of calm.matchAll(AFTER_STRONG)) {
    const [whole, lead, token] = match;
    const linked = /(?:is|was|[:=→]|->|는|은|이|가|도|は|が|も)[^\S\n]*["'“‘「『(\[]?$/i.test(lead);
    if (!(hasSymbolOrDigit(token) || (linked && token.length >= 4 && !isPlain(token)))) continue;
    const at = (match.index ?? 0) + whole.length - token.length;
    out.push([at, at + token.length]);
  }
  const healed = options.afterSecretTalk ? healCutHead(calm) : { shift: 0, text: calm };
  // 되돌려 붙인 글자만큼 자리를 당겨 원래 글의 자리로.
  const pushToken = (match: RegExpMatchArray, token: string) => {
    const start = (match.index ?? 0) + match[0].lastIndexOf(token) - healed.shift;
    if (start >= 0) out.push([start, start + token.length]);
  };
  for (const pattern of [AFTER_FILLER, AFTER_BARE, AFTER_BARE_END, AFTER_DASH, AFTER_CJK_GAP]) {
    for (const match of healed.text.matchAll(pattern)) if (match[1].length >= 6 && !isPlain(match[1])) pushToken(match, match[1]);
  }
  if (healed.shift > 0) {
    for (const match of healed.text.matchAll(AFTER_STRONG)) if (/(?:is|was|[:=→]|->|는|은|は)[^\S\n]*["'“‘「『(\[]?$/i.test(match[1]) && match[2].length >= 4 && !isPlain(match[2])) pushToken(match, match[2]);
  }
  for (const match of calm.matchAll(AFTER_LABEL)) {
    const token = match[1];
    if (!hasSymbolOrDigit(token) && (token.length < 4 || isPlain(token))) continue;
    const at = (match.index ?? 0) + match[0].length - token.length;
    out.push([at, at + token.length]);
  }

  for (const match of calm.matchAll(AFTER_NET_NAME)) if (!isPlain(match[1])) out.push(tokenRange(match, match[1]));
  for (const match of calm.matchAll(AFTER_NET)) if (looksLikeName(match[1])) out.push(tokenRange(match, match[1]));
  for (const match of calm.matchAll(NEXT_LINE)) if (!isPlain(match[1])) out.push(tokenRange(match, match[1]));

  // 값으로 본 글자 토막이 같은 글에 또 나오면 거기도 가린다(「비번 ○○ 맞죠? ○○ 입니다」).
  const words = new Set(out.slice(valuesFrom).map(([from, to]) => calm.slice(from, to).toLowerCase()).filter((token) => token.length >= 6 && /^[a-z][a-z0-9_-]*$/.test(token) && !isPlain(token)));
  if (words.size > 0) out.push(...find(calm, /[A-Za-z][A-Za-z0-9_-]{5,}/g).filter(([from, to]) => words.has(calm.slice(from, to).toLowerCase())));

  // 번호가 주인인 짧은 글 — 앞 메시지를 몰라도(미리보기 · 검색 조각) 가린다.
  if (Array.from(plain.trim()).length <= SHORT_TEXT_MAX) {
    const tokens = numberTokens(calm);
    if (tokens.length > 0 && letters(blank(calm, tokens)) <= SHORT_REST_MAX) out.push(...tokens);
    if (options.afterSecretTalk) {
      // 「sakurahouse」 「It's sakurahouse」처럼 한 토막뿐인 답.
      const words = find(calm, /[A-Za-z][A-Za-z0-9!@#$%^&*_+-]{2,}/g).filter(([from, to]) => !/^(?:it'?s|its|that'?s|yes|sure|the)$/i.test(calm.slice(from, to)));
      if (words.length === 1) {
        const [from, to] = words[0];
        const token = calm.slice(from, to);
        if (token.length >= 6 && !isPlain(token) && letters(blank(calm, words)) <= SHORT_REST_MAX + 2) out.push(words[0]);
      }
    }
  }
  return out;
}

function applyRanges(text: string, view: View, ranges: readonly Range[]): string {
  const sorted = ranges.filter(([from, to]) => to > from).sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const [from, to] of sorted) {
    const start = view.starts[from];
    const end = view.ends[to - 1];
    if (end <= cursor) continue;
    if (start > cursor) out += text.slice(cursor, start);
    if (!out.endsWith(MASK)) out += MASK;
    cursor = end;
  }
  return out + text.slice(cursor);
}

/** 이보다 긴 글은 앞부분만 본다(가리는 시간이 길이의 제곱으로 는다) — 도구는 어차피 앞 600자까지만 싣는다. */
const TEXT_MAX = 20_000;
/** 자른 끝에 걸린 값은 맞춰 볼 수 없다 — 가린 뒤 끝을 이만큼 더 버린다. */
const TAIL_DROP = 200;

export function maskOutsideText(text: string, secrets: readonly string[], options: OutsideMaskOptions = {}): string {
  if (!text) return "";
  if (text.length > TEXT_MAX) return maskOutsideText(text.slice(0, TEXT_MAX), secrets, options).slice(0, -TAIL_DROP);
  // 숫자뿐인 등록값은 여기서 낱말 경계로 가린다 — 본체의 「그대로 맞춤」은 「123,000」 · 「room 123」 안의 같은 숫자도 지운다.
  const exact = secrets.filter((secret) => !isDigitSecret(secret));
  const base = maskForModel(text, { secrets: exact, source: options.source ?? "guest" }).text;
  const view = viewOf(base);
  return applyRanges(base, view, secretRanges(view, secrets, options));
}

/** 글에 비밀 주제(비밀번호 · 코드 · 번호 · 와이파이 · 도어락 · 현관 · 열쇠 … — 문장 안 판정과 같은 낱말)가 나오는가 — 대화에서 「그 뒤 가까운 메시지」를 정하는 데 쓴다. */
export function mentionsSecretTopic(text: string | null | undefined): boolean {
  if (!text) return false;
  const plain = viewOf(text).text;
  return NEARBY_RE.test(blank(plain, find(plain, BENIGN)));
}

/** 검색어가 비밀 **주제 낱말만**으로 되어 있는가(「와이파이」 「door code」) — 값이 섞인 검색어(「password sunnyfield」)는 아니다. */
export function isSecretTopicQuery(query: string): boolean {
  const words = query.normalize("NFKC").trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((word) => TOPIC_WORD_RE.test(word));
}

/** 가린 글에 날짜 · 시각 · 금액 · 방 번호가 아닌 숫자가 몇 자리 남았는가 — 앞이 잘린 조각을 실을지 정하는 데 쓴다. */
export function looseDigitCount(text: string): number {
  const plain = viewOf(text).text;
  return blank(plain, PROTECTED.flatMap((pattern) => find(plain, pattern))).replace(/\D/g, "").length;
}

/** 이름 · 제목 같은 짧은 칸: 줄바꿈 · 제어 문자 · 방향 제어 문자를 빼고 한 줄로. */
export function cleanLabel(text: string): string {
  return text
    .replace(/[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200F\uFEFF]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 글자(코드 포인트) 수로 자른다. */
export function cutText(text: string, max: number): { text: string; cut: boolean } {
  const chars = Array.from(text);
  return chars.length > max ? { cut: true, text: chars.slice(0, max).join("") } : { cut: false, text };
}
