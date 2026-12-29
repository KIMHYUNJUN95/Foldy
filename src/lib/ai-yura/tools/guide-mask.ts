/**
 * 손님용 안내 글(오시는 길 · 이용 안내)에서 비밀 이야기를 숨기는 규칙 — 문서 51c 「Y5-9b 에서 정한 세부」.
 *
 * 등록되지 않은 현관 번호 · 다이얼 푸는 순서 · 숫자 없는 비밀번호는 여러 줄 · 표 · 목록으로 적혀 있다. 값의 꼴을 알아보려 하지 않고 덜 보이는 쪽을 고른다.
 *  1. **비밀 이야기가 시작되면 그 문장부터 문단 끝(빈 줄)까지** 숨긴다: 비밀번호 · 와이파이 · 코드 · 번호를 말하는 문장, 열쇠 자리 · 누르고 돌리는 말이 숫자나 「여는 법」 과 함께 있는 문장.
 *     다음 문단이 목록 · 표 · 짧은 줄 · 숫자 줄로 시작하면 이어서 숨기고, 분명한 보통 문장으로 시작하는 문단에서 멈춘다. 같은 문단의 앞 문장은 뜻 모를 숫자가 있을 때만 숨긴다.
 *  2. **그 문장만** 숨긴다: 뜻이 분명하지 않은 네 자리 이상 번호, 문과 붙은 시각 · 날짜 · 호수 · 우편번호, 번호뿐인 문장.
 * 그 밖의 문장은 숫자까지 그대로다(번지 · 버스 번호 · 호실 · 시각 · 거리). 순수 함수(DB 없음).
 */
import { MASK } from "@/lib/ai/mask";
import { plainShape } from "./secret-shapes";

/** 이 말이 있으면 비밀 이야기의 시작이다. */
const SECRET =
  /비\s?밀|(?<![가-힣])비[\s._·-]{0,2}번(?![가-힣]*째)|비번|암구호|와\s이\s파\s이|와파(?![가-힣])|접속|암호|패스\s?워드|패스\s?코드|핀\s?번호|와이\s?파이|와이\s?화이|네트워크|보안\s?키|(?:출입|현관|입구|공동|오토락|도어락|열쇠함|키\s?박스|로비|문)\s?(?:코드|번호)|パス(?:ワード|コード)|暗証|合い?言葉|暗号|ワイファイ|無線\s?lan|ネットワーク|セキュリティ\s?(?:キー|コード)|(?:入館|解錠|玄関|ドア|ポスト|オートロック)\s?(?:コード|番号)|密[码碼]|口令|pass\s?(?:words?|codes?|phrases?|keys?)(?![a-z])|passwd|p@ss|p\s?a\s?s\s?s\s?w\s?o\s?r\s?d|(?<![a-z])p\s?[/.]\s?w(?![a-z])|magic\s?word|secret|(?<![a-z])say\s+\S+\s+to\s|(?<![a-z])(?:pwd?|pin|ssid|psk)(?![a-z])|wi-?\s?fi|(?:door|gate|entry|entrance|access|lock|key|security|building)\s?-?codes?(?![a-z])|network|security\s?key|mot de passe|contraseñ|passwort|(?:^|[\s,/(])(?:key|키|キー)\s?(?:[:=]|(?:는|は|is)\s?["'“「『])|(?<!jr\s?)(?<![a-z])pass(?:\s?[:=]|\s+[a-z]*\d)/i;
/** 인터넷 이야기 — 값이 붙은 꼴이거나 제목뿐일 때(「인터넷은 무료입니다」 는 아니다). */
const INTERNET = /인터넷|공유기|핫\s?스팟|테더링|インターネット|ルーター|ホットスポット|テザリング|(?<![a-z])(?:internet|hot\s?spot|router|tethering)(?![a-z])/i;
const internetValue = (text: string) => {
  if (!INTERNET.test(text)) return false;
  const rest = text.replace(new RegExp(INTERNET.source, "gi"), " ").trim();
  return /[:=/|\d]/.test(text) || rest.split(/\s+/).length <= 2 || (/[가-힣ぁ-んァ-ヶ一-龥]/.test(text) && /[a-z]{4,}/i.test(rest));
};
/** 「○○ 코드 · 번호」 — 예약 · 전화 · 우편 · 전원처럼 다른 뜻이 분명한 것(`BENIGN_CODE`)이 아니면 숫자가 없어도. */
const CODE_WORD = /코드|コード|번호|番号|(?<![a-z])codes?(?![a-z])/i;
const BENIGN_CODE =
  /(?:예약|전화|휴대폰|핸드폰|방|객실|호실|주문|확인|우편|여권|차량|항공편|국가|지역|노선|버스|출구|플랫폼)\s?번호|(?:qr|바|큐알|예약|쿠폰|할인|국가|우편|전원|충전|연장|드레스)\s?코드|(?:予約|電話|携帯|部屋|確認|郵便|注文|便|路線|出口|車両)番号|(?:qr|バー|予約|クーポン|電源|充電|延長)\s?コード|(?<![a-z])(?:zip|postal|post|qr|bar|area|country|dress|booking|reservation|promo|error|colou?r)\s?codes?(?![a-z])/gi;

/** 다른 코드를 대신하는 값 — 「QR 코드 대신 ○○」. */
const INSTEAD = /대신|代わり|instead/i;
/** 여는 순서를 적기 시작하는 말. */
const HOW_TO = /(?:여는|푸는|여시는)\s?(?:방법|법|순서|번호)|開け方|開ける(?:方法|手順)|解錠方法|how\s+to\s+(?:open|unlock|enter|get\s+in)/i;
const STEPS = /순서|방법|手順|方法|(?<![a-z])(?:steps?|instructions?|how\s+to)(?![a-z])/i;

/** 열쇠를 전하는 곳 — 숫자가 하나라도 있으면 여는 법으로 본다. */
const KEY_PLACE = /우편함|우체통|편지함|열쇠|키\s?(?:박스|함|보관)|키패드|도어\s?[락록]|디지털\s?락|자물쇠|다이얼|금고|오토\s?락|인터폰|ポスト|郵便受|メール\s?ボックス|キー\s?(?:ボックス|パッド)|鍵|南京錠|ダイヤル|ドアロック|スマートロック|オートロック|インターホン|金庫|mail\s?box|letter\s?box|post\s?box|(?:key|lock)\s?-?(?:box|safe|pad)|smart\s?lock|pad\s?lock|combination|(?<![a-z])(?:keys?|locks?|safe|intercom)(?![a-z])/i;
/** 누르고 돌리는 말 · 별표. */
const PRESSING = /누르|누른|누를|눌러|눌렀|입력|돌리|돌려|버튼|별표|우물\s?정|호출|동시에|차례로|순서로|시계\s?방향|잠금|치세요|치고|치면|押|入力|回[しすせ]|ボタン|呼び?出|同時に|時計回り|シャープ|米印|(?<![a-z])(?:press|enter(?!\s+(?:from|through|via|by)(?![a-z]))|type|punch|push|dial|tap|key\s?in(?!\s+(?:the|a|an|my|your|our)\s+(?:mail|post|letter|lock|key|box|drawer|room|door))|swipe|clockwise|unlock|get\s?in|buzz|button|hash|asterisk)/i;
/** 여는 말 — 영업 시간(「10:00 에 엽니다」)이 있어 단위가 붙은 숫자는 빼고 본다. */
const OPENING = /열리|열려|열립|열어|엽니|여는|여세요|열면|열\s?수|開[けきくか]|開錠|解錠|開場|(?<![a-z])opens?(?![a-z])/i;
/** 「오른쪽 2번 7」 「右に2回8」 「left once to 8」 — 방향 바로 뒤의 횟수 · 번호. 길 안내(「오른쪽 2번째」 「左に3分」)는 아니다. */
const TURNS = /(?:왼쪽|오른쪽|좌|우|左|右|(?<![a-z])(?:left|right))(?:으?로|に|へ|側に)?\s?[:→]?\s?(?:(?:한|두|세|네)\s?(?:번|바퀴)(?!째)|once|twice|(?:\d+|three|four)\s?times|\d+(?!\d|\s?(?:번째|번\s?출구|번\s?건물|층|분|미터|m(?![a-z])|km|min|軒|番目|番出口|つ目|本目|階|分|メートル|blocks?|nd|rd|th|st)))/i;
/** 문이 있거나 잠그는 곳 — 단위 없는 번호가 있을 때만. */
const DOOR_PLACE = /현관|출입|입구|(?:뒷|앞|옆|정|대|철|유리|자동)문|(?<![가-힣])문(?=[은이을\s:])|차단기|창고|택배함|락커|사물함|로비|엘리베이터|트렁크\s?룸|자전거|쓰레기장|분리수거장|玄関|入口|入り口|エントランス|ドア|扉|ゲート|宅配|ロッカー|倉庫|ゴミ|ごみ|トランクルーム|エレベーター|駐輪場|(?<![a-z])(?:door|gate|entrance|entry|lobby|locker|storage|elevator|lift|garage|barrier)(?![a-z])/i;

/** 드나드는 문 — 시각 · 날짜 · 호수 · 우편번호 꼴로 적은 번호도 숨긴다. */
const ENTRY = /현관|출입|입구|(?:뒷|앞|옆|정|대|철|유리|자동)문|(?<![가-힣])문(?=[이은을에\s:])|玄関|入口|入り口|エントランス|ドア|扉|ゲート|(?<![a-z])(?:door|gate|entrance|entry)(?![a-z])/i;
/** 문 이야기에 흔히 붙는, 번호일 수 없는 숫자 — 층 · 걸리는 시간 · 거리 · 순서 · 한두 자리 노선과 출구. */
const ENTRY_NUMBERS: readonly RegExp[] = [
  /(?<![\d.:-])\d{1,2}\s?(?:층|階|번째|番目|軒目|つ目|분|分|시간|時間|번\s?출구|番出口|번\s?버스|f(?![a-z])|(?:st|nd|rd|th|floors?|minutes?|mins?|hours?)(?![a-z]))/gi,
  /(?<![\d.:-])\d{1,3}\s?(?:m(?![a-z])|미터|メートル|met(?:er|re)s?)/gi,
  /(?:bus|line|exit|버스|출구|バス|出口)\s?[a-z]?\d{1,2}(?![\d.:-])|[a-z早都品渋池上里]\d{1,2}(?=\s?(?:번|버스|출구|番|バス|出口|で))/gi,
  /7\s?-?\s?(?:eleven|일레븐)/gi,
];
/** 번호를 말로 가리키는 것 — 「현관은 창립 연도입니다」. */
const POINTS_AT_NUMBER = /연도|년도|생일|생년|기념일|西暦|誕生日|記念日|(?<![a-z])(?:year|birthday|anniversary)(?![a-z])/i;

/** 뜻이 분명한 숫자 — 시각(5분 단위) · 날짜 · 돈 · 단위 · 노선 · 우편번호. */
const PLAIN_NUMBERS: readonly RegExp[] = [
  /(?<![\d:])(?:[01]?\d|2[0-4]):[0-5][05](?![\d:])/g,
  /(?<!\d)(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d)/g,
  /\p{Sc}\s?\d[\d,]*/gu,
  /〒?\s?(?<!\d)\d{3}-\d{4}(?![\d-])/g,
  /(?<!\d)\d{1,3}(?:,\d{3})+(?!\d)(?:\s?(?:円|엔|원))?/g,
  /(?<!\d)\d[\d,]*\s?(?:円|엔|원|yen|won|usd|dollars?|euros?)(?![a-z가-힣])/gi,
  /(?:route|highway|bus(?:es)?|line|exit|platform|국도|도로|버스|출구|国道|県道|環状|バス|系統|出口|線)\s?(?:no\.?\s?)?[a-z早都品渋池上里]?\d{1,3}(?!\d)/gi,
  /[a-z早都品渋池上里]?(?<!\d)\d{1,3}\s?(?:번\s?)?(?:버스|호선|번\s?(?:출구|플랫폼|승강장|정류장)|番(?:出口|線|乗り場|ホーム)|号線|系統|バス)/gi,
  /(?<!\d)\d{4}\s?[년年](?:도|度)?(?:\s?\d{1,2}\s?[월月])?(?:\s?\d{1,2}\s?[일日])?/g,
  /(?<!\d)\d{1,4}(?:\.\d+)?\s?(?:km|cm|mm|m|kg|kw|l|㎡|sqm|mbps|gb|미터|メートル|ℓ)(?![a-z])/gi,
  /(?<!\d)\d{1,3}(?:\.\d+)?\s?(?:minutes?|mins?|hours?|hrs?|days?|nights?|people|persons?|guests?|bags?|pieces?|blocks?|floors?|st|nd|rd|th|am|pm|a\.m\.|p\.m\.|f|%|분|시간|시|일|박|명|개|층|번째|번|월|대|인치|리터|회|째|세|살|주|分|時間|時|日|泊|名|人|個|階|番目|軒|月|台|枚|本|つ|回|歳|丁目|番地|号棟)(?![a-z\d])/gi,
  /(?<!\d)\d{1,3}\s?(?:호실|호|号室|号)/g,
  /(?<!\d)(?:11[0289]|911)(?!\d)/g,
];
const ROOMS = /(?<![a-z])(?:room|rm|unit|apt|suite)\s?(?:no\.?\s?)?[a-z]?\d{1,4}(?!\d)|(?<![a-z])(?:floor|building|bldg)\s?\d{1,2}(?!\d)|(?:객실|룸|방|部屋|ルーム)\s?\d{1,4}(?!\d)/gi;
/** 번지 — 주소를 적은 문장에서만(「荒木町3-12」 「3-12-5 Arakicho」). */
const ADDRESS_TALK = /주소|住所|(?<![a-z])address|〒|丁目|番地|번지|[都道府県市区町村]|[시도군구동로길초]\s?\d|\d\s+[a-z]{4,}[^\d]*(?:tokyo|osaka|kyoto|seoul|japan|korea|city|st\.|street|ave|road|-ku|-cho)/i;
/** 주소에서 번지는 첫 번호 하나다 — 뒤의 번호는 번지로 보지 않는다. */
const STREET_NUMBER = /(?<![\d-])\d{1,4}(?:-\d{1,4}){1,2}(?![\d-])/;
const PHONES: readonly RegExp[] = [/(?<![\d-])(?:\+\d{1,3}[\s-]?)?\(?\d{2,4}\)?[\s-]\d{3,4}[\s-]\d{4}(?![\d-])/g, /(?<!\d)0\d{8,10}(?!\d)/g];

const strip = (text: string, patterns: readonly RegExp[]) => patterns.reduce((left, pattern) => left.replace(pattern, " ◦ "), text);
/** 단위 · 주소처럼 뜻이 분명한 숫자를 뺀 글. */
const withoutPlain = (text: string) => strip(ADDRESS_TALK.test(text) ? text.replace(STREET_NUMBER, " ◦ ") : text, PLAIN_NUMBERS);

const GAP = String.raw`[\s\-._·・,、/:~→>+&|()\[\]{}「」번と하고]{0,4}`;
const run = (unit: string, count: number, gap = GAP) => `${unit}(?:${gap}${unit}){${count - 1},}`;
const EN_WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|double|triple|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)";
/** 글자로 적은 번호. */
const SPELLED = new RegExp(
  [
    `(?<![가-힣])${run("[공영일이삼사오육륙칠팔구십백천]", 3, "[\\s\\-,·]{0,2}")}`,
    run("(?:하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉)", 2, "[\\s,·-]{0,2}"),
    run("[〇零一二三四五六七八九十百千]", 2, "[\\s\\-、・]{0,2}"),
    run("(?:ゼロ|れい|いち|にい?|さん|よん|ご|ろく|なな|しち|はち|きゅう)", 3, "[\\s、・-]{1,2}"),
    `(?<![a-z])${run(EN_WORD, 2, "[\\s,-]{1,3}")}(?![a-z])`,
    `(?<![a-z])${run("(?:ichi|ni|san|yon|shi|go|roku|nana|shichi|hachi|kyuu?|zero|rei)", 3, "[\\s,-]{1,3}")}(?![a-z])`,
    `(?<![A-Za-z])${run("(?:I{1,3}|IV|VI{0,3}|IX|X)", 3, "[\\s,-]{1,3}")}(?![A-Za-z])`,
  ].join("|"),
  "i",
);
/** 어떤 문장에서도 번호로 적은 것 — 「#4821」 「4821*」 「one two three」 「하나 둘 셋」. */
const SURE_CODE = new RegExp(`(?<!\\d)\\d(?:\\s?[-·→>]\\s?\\d){3,}(?!\\d)|[#*]\\s?\\d(?:[\\s-]?\\d)+|\\d(?:[\\s-]?\\d)+\\s?[#*]|(?<![a-z])${run(EN_WORD, 3, "[\\s,-]{1,3}")}(?![a-z])|${run("(?:하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉)", 3, "[\\s,·-]{0,2}")}|(?:\\d\\s?번[\\s,·]{0,2}){3,}|\\d+호\\s?(?:는|은|[:=→])\\s?\\d+호`, "i");
/** 어떤 문장에서도 번호로 보는, 글자로 적은 네 자리. */
const SPELLED_FOUR = new RegExp(
  [
    "(?<![가-힣])(?!사이사이|일일이)[공영일이삼사오육륙칠팔구천백십]{4,}",
    "(?<![가-힣])[공영일이삼사오육륙칠팔구](?:[\\s,·ㆍᆞ・-]{1,2}[공영일이삼사오육륙칠팔구]){2,}(?![가-힣])",
    run("(?:하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉)", 3, "[\\s,·-]{0,2}"),
    "[〇零一二三四五六七八九千百十]{4,}",
    run("(?:ゼロ|れい|いち|にい?|さん|よん|ご|ろく|なな|しち|はち|きゅう)", 4, "[\\s、・-]{0,2}"),
    `(?<![A-Za-z])${run("(?:I{1,3}|IV|VI{0,3}|IX|X)", 4, "[\\s,-]{1,3}")}(?![A-Za-z])`,
  ].join("|"),
  "i",
);
/** 순서로 적은 번호 — 「먼저 4」 「Then 8」 「4 를 두 번」 「101호 바다 102호 하늘」. */
const IN_ORDER = new RegExp(`(?:먼저|그\\s?다음|마지막|最初|次に?|最後|(?<![a-z])(?:first|then|finally|set it to))[\\s,:은는にはを]{0,3}(?:\\d|${EN_WORD}(?![a-z]))|\\d\\s?(?:를|을)?\\s?(?:한|두|세|네)\\s?번(?!째)|\\d{2,4}호\\s*[:=]?\\s*[가-힣A-Za-z]+[\\s,/]+\\d{2,4}호\\s*[:=]?\\s*[가-힣A-Za-z]`, "i");
const hasDigits = (text: string, count: number) => new RegExp(run("\\d", count)).test(text);
const hasNumber = (text: string) => /\d/.test(text) || SPELLED.test(text);
/** 뜻을 알 수 없는 번호가 있는가. */
const hasBare = (text: string, count: number) => hasDigits(withoutPlain(text), count) || SPELLED.test(text);

/** 번호가 주인인 짧은 문장 — 번호와 뜻이 분명한 숫자를 빼면 남는 말이 거의 없다. */
function mostlyNumber(text: string): boolean {
  if (/^[\s\d\p{P}\p{S}]*\d[\s\d\p{P}\p{S}]*$/u.test(text) && !/^\s*[(（]?\d{1,2}[.)）]\s*$/.test(text)) return !withoutPlain(text).match(/^[\s◦\p{P}\p{S}]*$/u) || !/[:/\p{Sc}〒-]/u.test(text);
  const rest = strip(withoutPlain(text), [ROOMS]);
  const spelled = SPELLED.exec(rest)?.[0] ?? "";
  const letters = (value: string) => value.match(/\p{L}/gu)?.length ?? 0;
  if (hasDigits(rest, 3)) return letters(rest.replace(/\d+/g, "")) <= 8;
  return letters(spelled) >= 3 && letters(rest) - letters(spelled) <= letters(spelled);
}

/** 숫자만 한없이 이어진 글 — 뜻을 볼 것 없이 숨긴다(아래 규칙은 이런 글에서 느리다). */
const ENDLESS_NUMBER = /(?:\d[\s\d,.-]{0,2}){40}/;

/** 비밀 이야기의 시작인가 — 뒤따르는 줄까지 숨긴다. */
function startsSecret(text: string): boolean {
  if (SECRET.test(text) || internetValue(text) || HOW_TO.test(text)) return true;
  if (CODE_WORD.test(INSTEAD.test(text) ? text : text.replace(BENIGN_CODE, " "))) return true;
  if (IN_ORDER.test(withoutPlain(text))) return true;
  if (KEY_PLACE.test(text) && (PRESSING.test(text) || STEPS.test(text) || hasNumber(text.replace(/(?<!\d)\d{1,3}\s?(?:cm|mm|km|kg)(?![a-z])/gi, " ")))) return true;
  return hasNumber(text) && (PRESSING.test(text) || TURNS.test(text));
}

/** 이 문장만 숨길 것인가. */
function holdsNumber(text: string): boolean {
  if (SURE_CODE.test(text) || SPELLED_FOUR.test(text) || IN_ORDER.test(text)) return true;
  if (ENTRY.test(text) && (/\d/.test(strip(text, ENTRY_NUMBERS)) || POINTS_AT_NUMBER.test(text))) return true;
  if (OPENING.test(text) && /\d{3}-\d{4}/.test(text)) return true;
  if ((OPENING.test(text) || DOOR_PLACE.test(text)) && hasBare(text, 2)) return true;
  // 혼자 있는 네 자리 이상 · 「48-21」.
  if (/\d{4,}|(?<!\d)\d{2}[-.の]\d{2}(?!\d)/.test(withoutPlain(strip(text, PHONES)))) return true;
  return mostlyNumber(text);
}

/** 값이 다음에 온다는 말로 문단이 끝났는가 — 다음 문단은 보통 문장처럼 보여도 숨긴다. */
const VALUE_NEXT = /[:=→]\s*$|다음|아래|이하|以下|次の|下記|(?<![a-z])(?:below|following|follows)(?![a-z])/i;
const LIST_MARK = /^(?:[-*•·・▪◦※>|#]|[(（]?[\da-z][.)）]\s|[①-⑳])/i;
/** 다음 문단이 이 줄로 시작하면 비밀 이야기가 끝난 것이다 — 숫자도 표 기호도 없고, 세 마디(띄어쓰기 없는 글은 열두 자) 이상이며, 문장으로 끝난다. */
const isOrdinary = (line: string) =>
  !LIST_MARK.test(line) && !/[\d/:|=]/.test(line) && (line.split(/\s+/).length >= 3 || (!/\s/.test(line) && line.length >= 12)) && /(?:다|요|죠|ます|です|さい|せん|した)[.。!?)」]*$|[a-z]{2}[.!?]$/i.test(line);

/** 줄 · 마침표로 나눈다(구분 글자는 앞 토막에). 주소 · 소수점의 점에서는 나누지 않는다. */
const sentences = (text: string) => text.split(/(?<=\n)|(?<=[。])(?!\n)|(?<=[.!?])(?<!(?<![가-힣])비\.)(?=[ \t]|[ぁ-んァ-ヶ一-龥가-힣])(?!\n)/).filter((part) => part !== "");

/** 안내 글에서 비밀 이야기를 `[…]` 로 바꾼다. 숨길 것이 없으면 받은 글 그대로다(폭 없는 글자만 빠지고 전각 기호는 반각이 된다). */
export function maskGuideText(text: string): string {
  // 다른 나라 숫자(٤) · 그림 숫자(4️⃣) · 폭 없는 글자를 보통 숫자로 보고 판단한다.
  const parts = sentences(plainShape(text));
  const plain = parts.map((part) => part.normalize("NFKC").replace(/[\uFE0F\u20E3]/g, "").replace(/(?!\d)\p{Nd}/gu, "0").trim());
  const endless = plain.map((part) => ENDLESS_NUMBER.test(part));
  const starts = plain.map((part, index) => part !== "" && !endless[index] && startsSecret(part));
  const single = plain.map((part, index) => endless[index]! || (part !== "" && holdsNumber(part)));
  const hidden = plain.map(() => false);

  // 문단(빈 줄 사이)마다 — [첫 자리, 끝 다음 자리].
  const blocks: [number, number][] = [];
  plain.forEach((part, index) => {
    if (part === "") return;
    const last = blocks.at(-1);
    if (last && last[1] === index) last[1] = index + 1;
    else blocks.push([index, index + 1]);
  });
  let open = false;
  let promised = false;
  for (const [from, end] of blocks) {
    // 한 줄이 여러 문장일 수 있다 — 첫 줄 전체로 본다.
    let lineEnd = from;
    while (lineEnd < end - 1 && !parts[lineEnd]!.endsWith("\n")) lineEnd += 1;
    open = open && (promised || !isOrdinary(plain.slice(from, lineEnd + 1).join(" ")));
    if (open) hidden.fill(true, from, end);
    let start = from;
    while (start < end && !starts[start]) start += 1;
    if (start < end) {
      hidden.fill(true, start, end);
      const above = plain.slice(start, end).some((part) => /위(?:의|가|에|는)\s|(?<![a-z])above(?![a-z])|上記|以上/i.test(part));
      for (let at = from; at < start; at += 1) if (above || single[at] || /\d/.test(withoutPlain(plain[at]!))) hidden[at] = true;
      open = true;
    }
    promised = open && VALUE_NEXT.test(plain[end - 1]!);
    for (let at = from; at < end; at += 1) {
      if (!single[at]) continue;
      hidden[at] = true;
      for (const near of [at - 1, at + 1]) if (near >= from && near < end && plain[near]!.length <= 60 && !endless[near] && hasBare(plain[near]!, 3)) hidden[near] = true;
    }
  }
  // 숨긴 문단 사이의 빈 줄.
  blocks.forEach(([from], index) => {
    const before = blocks[index - 1];
    if (before && hidden[before[1] - 1] && hidden[from]) hidden.fill(true, before[1], from);
  });
  const out: string[] = [];
  parts.forEach((part, index) => {
    if (!hidden[index]) return void out.push(part);
    const tail = /\s*$/.exec(part)![0];
    if (out.at(-1)?.startsWith(MASK)) out[out.length - 1] = `${MASK}${tail}`;
    else out.push(`${MASK}${tail}`);
  });
  return out.join("");
}
