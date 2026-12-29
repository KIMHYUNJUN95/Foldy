/**
 * 출입 번호를 사람이 보지 않고 답해도 되나(51d §5-15). 자동 답의 출입 번호 자리는 그 방 번호로 채워진다 — 건물 입구 번호가 따로 있는
 * 숙소에서 입구를 물은 고객에게 나가면 틀린 번호다. 어느 문을 묻는지 낱말로 막으면 새 표현 · 오타마다 새므로, 거꾸로
 * **고객이 방 번호라고 분명히 물었을 때만** 보낸다. 나머지는 직원이 답한다.
 */

import { hasEntryToken } from "@/lib/guest-messages/ai-assist-model";

/** 「방 번호」 · 「部屋の番号」 는 몇 호인지 묻는 말일 수 있어 넣지 않는다. */
const CODE = "codes?\\b|pass(?:word|code)s?|\\bpin\\b|비밀 ?번호|비번|코드|暗証(?:番号)?|パスワード|コード|密码|密碼|código|clave|kennwort|codice";
/** 「방 비밀번호」 「302호 비번」 「code for our room」 「部屋の暗証番号」 — 「방법 · 가방」 은 방이 아니다. */
const ROOM_CODE_RE = new RegExp(
  [
    // 앞말이 아는 말일 때만 — laundry room · storage room 은 객실이 아니다.
    `(?:^|[^a-z\\s]\\s*|\\b(?:my|our|the|your|this|a|is|for|of|and|need|want|send|resend|share|get|give|me|us|have|forgot|lost|remember|please|hi|hello)\\s+)rooms?(?:['’]s)?(?: (?:door|access|entry|lock|key|keypad))? (?:${CODE})`,
    "\\b(?:codes?|password|passcode|pin|keypad number)\\b(?: (?:for|to|of|on))?(?: (?:open|enter|unlock|access|get in(?:to)?))?(?: (?:the )?(?:door|lock|keypad) (?:of|to|for|on))?(?: (?:my|our|the|your|this))? (?:room|(?:unit|apartment|apt) ?#?\\d+)\\b",
    `(?:(?<![가-힣])방(?!법|향|금|침|식)|객실|호실|(?<![가-힣])룸|\\d호)[^.,!?\\n]{0,8}?(?:${CODE})`,
    `(?:お?部屋|へや|客室|号室|(?<![ァ-ヶー])ルーム)[^。、!?\\n]{0,8}?(?:${CODE})`,
    "(?:部屋|へや|客室|号室)の?(?:ドア|鍵|キーパッド|解錠)の?番号",
    `(?:房间|房間|房门|房門|客房)[^。，!?\\n]{0,4}?(?:${CODE})`,
    `(?:${CODE})[^.,!?\\n]{0,30}(?:habitación|chambre|zimmer)|zimmer-?(?:code|nummer)`,
  ].join("|"),
  "iu",
);
/** 건물 입구 · 건물 자체 · 건물 밖 — 방 번호와 함께 묻는 글을 거를 때만 쓴다. 객실 문일 수도 있는 「현관」 · 「front door」 도 넣는다. */
const ENTRANCE_RE = new RegExp(
  [
    "\\b(?:front|main|outside|outer|outdoor|exterior|street|downstairs|first|common|communal|shared|glass|automatic|sliding|entry|entrance|bottom|lower)[ -]*(?:level )?(?:door|gate|keypad|entry)s?\\b|\\bfrontdoor\\b",
    "\\b(?:entrances?|lobby|gates?|auto-?lock|intercom|buzzer|foyer|vestibule|downstairs|ground[- ]floor|1st[- ]floor|first[- ]floor|street[- ]level|outside|buildings?|complex|property)\\b",
    "현관|로비|정문|대문|입구|출입구|출입문|엔트런스|자동문|유리문|공용 ?문|바깥|첫 ?번째 ?문|오토 ?(?:락|록|로크)|인터폰|호출기|건물|빌딩|맨션|1층|일층|아래|밑|메인|밖",
    "玄関|エントランス|オートロック|ロビー|入り?口|自動ドア|インターホン|正面|正門|共用|共同|集合|建物|ビル|マンション|1階|一階|外|下(?:の|に|で|から|まで)|1F|表の|最初|メイン",
    "大门|大門|正门|正門|门禁|門禁|单元门|楼门|樓門|楼下|樓下|大堂|大楼|大樓|公寓|入口|一楼|一樓|外面",
    "en bas|vitrée|abajo|puerta (?:principal|de (?:abajo|la calle|entrada))|portal|entrada|edificio|porte (?:d['’]entrée|en bas|principale)|entrée|immeuble|bâtiment|résidence|digicode|haus(?:tür|tuer)?\\b|ein?gang|gebäude|\\bunten\\b|portone|ingresso|palazzo",
  ].join("|"),
  "iu",
);
/** 문 · 번호 이야기 — 방 번호를 물은 뒤 문장에 또 나오면 다른 문일 수 있다(와이파이는 빼고). */
const DOOR_OR_CODE_RE = new RegExp(`${CODE}|번호|番号|\\bdoors?\\b|\\bone\\b|(?<![가-힣])문(?![가-힣]*(?:의|자|제))|ドア|扉|门|門|puerta|\\bporte\\b|\\btür\\b`, "iu");
const WIFI_RE = /wi-?fi|와이파이|인터넷|ワイファイ|ネット|网络|無線|无线/iu;
/** 고객의 방이 아닌 다른 방. */
const OTHER_ROOM_RE = /친구|일행|다른|옆 ?방|\b(?:them|their|other|another|next|friend|friends|friend's|also for)\b|別の|隣|友|他の|其他|另|朋友|\botra\b|\bautre\b|\bandere/iu;
/** 이미 받은 번호로 안 열리는 고객 — 입구에서 막혔을 수 있어 사람이 본다. */
const STUCK_RE = /받았|어떻게 ?(?:들어|열)|\bhow (?:do|can|should) (?:i|we) (?:get|enter|open)\b|\blocked\b|\bi (?:already )?have (?:the|my|our) room\b|\balready\b|どうやって(?:入|開)|わかりました|怎么(?:进|开)|눌렀|눌러|안 ?열|안 ?맞|안 ?돼|안 ?되|틀렸|\b(?:got|received|entered|tried|works?|working|failed|fails|stuck|won['’]?t|doesn['’]?t|didn['’]?t|not open)\b|開きません|開かない|開かず|入れません|入れない|届きました|もらいました|打不开|打不開|进不去|進不去|收到了|知道了|\bno (?:abre|funciona)\b|bloqué|reçu|geht nicht/iu;
/** 「옥상도요」 「the lobby one too」 — 방 번호에 이어 다른 것도 달라는 말. */
const ALSO_RE = /도요|도 ?(?:알려|부탁)|\b(?:also|too|as well)\b|もお願い|もください|也/iu;
const CODES_RE = new RegExp(`${CODE}|번호|番号`, "giu");
/** 공용 번호 자리는 정해진 시각의 자동 안내에만 있다 — 여기서는 방 번호로 채워지므로 쓰면 안 된다. */
const SHARED_TOKEN_RE = /\{\s*entry_code_shared\s*\}/i;
/** 그 번호로 다른 문도 연다는 말. */
const SAME_CODE_RE = /\bsame (?:code|number|password|pin)\b|\b(?:both|all|every) (?:of the )?doors?\b|같은 ?(?:비밀 ?)?(?:번호|코드)|똑같|(?:두|모든) ?문|同じ(?:番号|暗証|コード|パスワード)|両方/iu;

const sentencesOf = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/([:：])\s+/g, "$1 ")
    .split(/[.!?。]+\s*|\n+/)
    .filter((sentence) => sentence.trim());

/** 방 비밀번호만 말한 문장인가 — 한 문장에 비밀번호가 두 번 나오면 다른 것(택배함 등)도 묻는 글이다(와이파이는 하나 더). */
const onlyRoomCode = (sentence: string) => !ENTRANCE_RE.test(sentence) && !OTHER_ROOM_RE.test(sentence) && (sentence.match(CODES_RE) ?? []).length < (WIFI_RE.test(sentence) ? 3 : 2);

/** 방 번호를 묻지 않는 문장이 괜찮나 — 다른 비밀번호 이야기는 앞뒤 어디서나, 입구 · 문 · 「~도요」 는 방 번호를 물은 뒤에만 안 된다(앞의 「로비예요」 는 괜찮다). */
function harmless(sentence: string, after: boolean): boolean {
  if (after && ENTRANCE_RE.test(sentence)) return false;
  if (WIFI_RE.test(sentence)) return true;
  if ((sentence.match(CODES_RE) ?? []).length > 0) return false;
  return !after || (!DOOR_OR_CODE_RE.test(sentence) && !ALSO_RE.test(sentence));
}

/** 이 고객의 방 비밀번호만 물었나. */
export function asksOnlyRoomCode(guestText: string): boolean {
  if (STUCK_RE.test(guestText.normalize("NFKC"))) return false;
  const sentences = sentencesOf(guestText);
  const first = sentences.findIndex((sentence) => ROOM_CODE_RE.test(sentence));
  return first >= 0 && sentences.every((sentence, i) => (ROOM_CODE_RE.test(sentence) ? onlyRoomCode(sentence) : harmless(sentence, i > first)));
}

/** 이 답을 사람이 보지 않고 보내면 안 되나 — 출입 번호가 든 답에만. 답이 그 번호를 입구에도 쓰라고 하면 역시 안 된다. */
export function misplacesRoomCode(guestText: string, body: string): boolean {
  if (!hasEntryToken(body)) return false;
  if (SHARED_TOKEN_RE.test(body) || SAME_CODE_RE.test(body.normalize("NFKC")) || !asksOnlyRoomCode(guestText)) return true;
  // 번호만 있는 줄이면 바로 앞 문장이 그 번호의 이름이다.
  return sentencesOf(body).some((sentence, i, all) => hasEntryToken(sentence) && ENTRANCE_RE.test(/^\s*\{[^}]*\}\s*$/.test(sentence) && i > 0 ? all[i - 1] : sentence));
}
