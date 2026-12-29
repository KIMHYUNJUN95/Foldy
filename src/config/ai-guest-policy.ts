/**
 * AI 손님 메시지 — 플랫폼이 고정하는 규칙 한 곳(묶음 D). docs/product/51 §3-1 · R7 · 51a §11.
 *
 * - 금지 목록은 플랫폼 고정이다. 회사는 더하기만 한다(`knowledge_topics_custom.never_auto` → 자동만 막음).
 * - 대화 하나 AI 끄기 · 켜기 권한은 `CONVERSATION_AI_TOGGLE_CAPABILITY` 한 줄로만 정한다.
 * - 순수 상수 · 정규식만(서버 · 시험 둘 다 가져다 쓴다). 회사 데이터(건물 · 지시문)는 여기 넣지 않는다.
 */

import type { Capability } from "@/config/capabilities";

/**
 * 대화 하나 AI 끄기 · 켜기(2026-12-15 사용자 판정 — 매니저 · 어드민 모두 끄기 O · 켜기 O).
 * 실제 판정은 이 권한 키 하나 — 손님 답장 권한(`guest_messages.reply`)을 가진 사람 모두. 화면 문구도 이 규칙대로 적는다.
 */
export const CONVERSATION_AI_TOGGLE_CAPABILITY: Readonly<Record<"pause" | "resume", Capability>> = {
  pause: "guest_messages.reply",
  resume: "guest_messages.reply",
};

/** 화면의 「AI 켜짐 ▾」 메뉴를 누를 수 있나 — 서버 액션 판정과 같은 키 · 지원 보기(읽기 전용)는 막음. */
export function canToggleConversationAi(capabilities: readonly string[], supportMode: unknown): boolean {
  if (supportMode) return false;
  return capabilities.includes(CONVERSATION_AI_TOGGLE_CAPABILITY.pause) && capabilities.includes(CONVERSATION_AI_TOGGLE_CAPABILITY.resume);
}

/**
 * 지식베이스 화면 액션 권한(51a §2 · §10-4 · 묶음 E0) — 서버 액션 · 화면 버튼 둘 다 이 표만 본다.
 * 답 쓰기 · 고치기 · 날짜로 끝내기 · 승인 · 합쳐 승인 · 거절 · 후보 만들기 · 주제 더하기 = 답장 권한(매니저 · 어드민).
 * 항목 지우기는 어드민만 — 기록을 남기는 길(날짜로 끝내기, 결정 8)이 따로 있고 지우면 되돌릴 수 없다.
 * 참고 자료(묶음 E2, 결정 19 · 18): 목록 = 보기 · 넣기 · 지우기 · 다시 읽기 · 「직접만」 · 가리기 고치기 = 관리(어드민) ·
 * 「가리기가 틀림」 신고 = 답장 권한.
 */
export const KB_ACTION_CAPABILITY: Readonly<
  Record<
    | "read"
    | "write"
    | "delete"
    | "referenceList"
    | "referenceAdd"
    | "referenceDelete"
    | "referenceRefresh"
    | "referenceMode"
    | "referenceMaskReport"
    | "referenceMaskFix"
    | "gapAlert",
    Capability
  >
> = {
  read: "guest_messages.view",
  write: "guest_messages.reply",
  delete: "guest_messages.manage",
  referenceList: "guest_messages.view",
  referenceAdd: "guest_messages.manage",
  referenceDelete: "guest_messages.manage",
  referenceRefresh: "guest_messages.manage",
  referenceMode: "guest_messages.manage",
  referenceMaskReport: "guest_messages.reply",
  referenceMaskFix: "guest_messages.manage",
  gapAlert: "guest_messages.manage",
};

export type KbAction = keyof typeof KB_ACTION_CAPABILITY;

/** 지식베이스 액션을 할 수 있나 — 읽기 말고는 지원 보기(읽기 전용) 세션을 막는다. 읽기도 보기 권한은 있어야 한다. */
export function canDoKbAction(action: KbAction, capabilities: readonly string[], supportMode: unknown): boolean {
  if (action !== "read" && action !== "referenceList" && supportMode) return false;
  if (!capabilities.includes(KB_ACTION_CAPABILITY.read)) return false;
  return capabilities.includes(KB_ACTION_CAPABILITY[action]);
}

/**
 * 지식베이스 가져오기(묶음 E1, 51a §10-4 · §10-11): 실행 기록 보기 = 보기 권한(지원 보기도), 「지금 가져오기」 = 관리(어드민),
 * 「자료가 틀림」(가져온 차이 버리기) = 답장 권한. 지원 보기(운영자)는 읽기만.
 */
export const KB_IMPORT_ACTION_CAPABILITY: Readonly<Record<"read" | "run" | "dismiss", Capability>> = {
  read: "guest_messages.view",
  run: "guest_messages.manage",
  dismiss: "guest_messages.reply",
};

export type KbImportAction = keyof typeof KB_IMPORT_ACTION_CAPABILITY;

export function canDoKbImportAction(action: KbImportAction, capabilities: readonly string[], supportMode: unknown): boolean {
  if (action !== "read" && supportMode) return false;
  if (!capabilities.includes(KB_IMPORT_ACTION_CAPABILITY.read)) return false;
  return capabilities.includes(KB_IMPORT_ACTION_CAPABILITY[action]);
}

/**
 * 방별 손님용 비밀번호(결정 11, 51a §10-9): 상태(있음/없음 · 끝 2자리) 읽기 = 보기 권한(지원 보기도 — 끝 2자리는 빼고),
 * 저장 · 바꾸기 · 방 고르기 · 지우기 · 값 보기 = 보기 권한 + 관리 묶음 중 하나(`guest_messages.manage` 또는 `property_info.edit` —
 * 매니저도 예전 캘린더처럼 고친다, 2026-12-16 사용자 결정). DB 함수(`write_access_code` · `reveal_access_codes` staff_view)도 같은 규칙으로 다시 본다.
 */
export const ACCESS_CODE_ACTION_CAPABILITY = {
  read: ["guest_messages.view"],
  manage: ["guest_messages.manage", "property_info.edit"],
} as const;

export type AccessCodeAction = keyof typeof ACCESS_CODE_ACTION_CAPABILITY;

export function canDoAccessCodeAction(action: AccessCodeAction, capabilities: readonly string[], supportMode: unknown): boolean {
  if (action !== "read" && supportMode) return false;
  if (!capabilities.includes("guest_messages.view")) return false;
  return ACCESS_CODE_ACTION_CAPABILITY[action].some((key) => capabilities.includes(key));
}

/** 기한 없이 끈 대화의 `ai_paused_until` 값. 다시 켜면 null(회사 설정을 따름). */
export const CONVERSATION_AI_PAUSE_FOREVER = "infinity";
/** 기한을 정해 끌 때 고를 수 있는 최대 분(7일). */
export const CONVERSATION_AI_PAUSE_MAX_MINUTES = 7 * 24 * 60;

/** Booking.com: 퇴실 뒤 7일까지 보낼 수 있고, 손님이 먼저 보내면 그 뒤 14일 더(51 R7). */
export const BOOKING_REPLY_DAYS_AFTER_CHECKOUT = 7;
export const BOOKING_REPLY_DAYS_AFTER_GUEST = 14;

/**
 * 금지 목록(51 §3-1) — 이 주제는 AI 가 답하지 않고 사람에게 넘긴다.
 * `sensitive` · `day_dependent` 는 기존 초안 안전망(`assistTopicFlags`)과 같은 정규식을 그대로 쓴다(판정 한 곳).
 */
export const FORBIDDEN_TOPICS = [
  "sensitive",
  "day_dependent",
  "safety",
  "review_threat",
  "strong_emotion",
  "human_request",
  "bot_question",
] as const;
export type ForbiddenTopic = (typeof FORBIDDEN_TOPICS)[number];

/**
 * 금지 주제 판정 한 칸 — 「넓은 핵심 단어로 잡기 + 알려진 평범한 꼴만 빼기」(2026-12-15).
 * 대상 + 동사 꼴로 좁히면 조사 · 활용 · 히라가나 때문에 빈틈이 나서, 핵심 단어는 넓게 두고 평범한 꼴(`except`)만 글에서 지운 뒤 본다.
 * `keep` 이 글 어디에든 있으면 제외를 쓰지 않는다 — 제외 목록은 위험 신호(냄새 · 샘 · 안 꺼짐 등)나 예약 말을 지울 수 없다.
 * `skip` 은 글 전체가 평범한 꼴일 때(예: 날씨 질문) 아예 보지 않는다. 안전은 놓침보다 오탐 쪽으로 둔다. 남은 빈틈은 묶음 G 분류기 몫.
 */
export type KeywordRule = { hit: RegExp; except?: RegExp; keep?: RegExp; skip?: (text: string) => boolean };

export function matchesKeywordRule(text: string, rule: KeywordRule): boolean {
  if (rule.skip?.(text)) return false;
  const body = rule.except && !rule.keep?.test(text) ? text.replace(rule.except, " ") : text;
  return rule.hit.test(body);
}

/** 안전(급함) — 불 · 연기 · 가스 · 사람 침입 · 의료 · 법 · 도난 · 잠김. */
export const SAFETY_RULE: KeywordRule = {
  hit: new RegExp(
    [
      "emergenc",
      "\\bfire\\b",
      "\\bsmok(?:e|ey|y|ing)\\b",
      "\\bgas\\b",
      "\\bburn(?:ing|t)\\b",
      "ambulance",
      "hospital",
      "\\bdoctor",
      "\\binjur",
      "\\bhurt\\b",
      "bleed",
      "lawyer",
      "\\blegal\\b",
      "\\bsue\\b",
      "stolen",
      "\\btheft\\b",
      "break-?in",
      "stranger",
      "(?:someone|somebody|a (?:man|woman|person|guy))\\b.{0,30}\\b(?:outside|door|knock|bang|window|follow)",
      "(?:knock|bang)(?:ing|ed|s)?\\b.{0,20}\\b(?:door|window)",
      "(?:can'?t|cannot|won'?t|doesn'?t|does not) lock",
      "locked out",
      "응급",
      "화재",
      "불이 ?(?:났|나|붙)",
      "불났",
      "불 ?붙",
      "불길",
      "불꽃",
      "연기",
      "가스",
      "타는 ?냄새",
      "구급차",
      "병원",
      "의사(?!소통|표시|결정)",
      "다쳤",
      "부상",
      "(?<!커)피가 ?(?:나|났|안 ?멈)",
      "변호사",
      "고소",
      "도난",
      "도둑",
      "(?:누가|누군가|낯선 ?사람|모르는 ?사람|어떤 ?(?:남자|여자|사람)).{0,15}(?:밖|문|노크|두드|창문|따라)",
      "문을? ?(?:두드|열려고)",
      "(?:문|도어).{0,4}안 ?잠",
      "잠기지 ?않",
      "갇혔",
      "緊急",
      "火事",
      "火災",
      "煙",
      "けむり",
      "焦げ",
      "こげくさ",
      "燃え",
      "ガス",
      "がす(?:くさ|臭|の(?:におい|匂い)|もれ|漏)",
      "救急",
      "病院",
      "医者",
      "怪我",
      "けが",
      "弁護士",
      "訴え",
      "盗ま",
      "泥棒",
      "不審",
      "(?:誰か|知らない(?:人|男|女)|変な(?:人|男|女)).{0,15}(?:外|ドア|玄関|ノック|叩|たた|窓|つけ)",
      "ドアを?(?:叩|たた)かれ",
      "ノックされ",
      "鍵が.{0,4}(?:かからな|閉まらな)",
      "締め出",
      "急救",
      "着火",
      "火灾",
      "失火",
      "烟",
      "煤气",
      "燃气",
      "医院",
      "受伤",
      "律师",
      "被偷",
      "(?:有人|陌生人|一个(?:男|女)人?).{0,8}(?:敲门|门外|在外面|撬门|跟踪|门口)",
      "门外有人",
      "锁不上",
      // 위험 신호 — 그것만으로 안전(제외로 지워지지 않는다)
      "경찰",
      "警察",
      "\\bpolice\\b",
      "报警",
      "(?:call|dial|電話|전화|打).{0,6}(?:911|110|119)",
      "(?:911|110|119).{0,6}(?:call|電話|전화|번|番)",
      "스파크",
      "불꽃 ?튀",
      "\\bspark(?:s|ing|ed)?\\b",
      "(?:탄|타는) ?냄새",
      "烧焦",
    ].join("|"),
    "i",
  ),
  keep: /냄새|새요|새는|샌다|안 ?꺼져|臭|くさい|くさく|漏れ|消えない|\bsmells?\b|\bleak(?:s|ing)?\b|won'?t turn off|漏|味道/i,
  except: new RegExp(
    [
      "smoke-?free",
      "non-?smoking",
      "no smoking",
      "smoking (?:area|room|zone|allowed|policy|permitted|is)",
      "(?:can|may) (?:i|we) smoke",
      "allowed to smoke",
      "gas (?:station|stove|range|cooker|bill|hob)",
      "가스 ?(?:레인지|버너|비|요금|보일러)",
      "흡연",
      "금연",
      "(?:체크인|체크아웃|일정|예약|도착|출발|날짜|시간|미팅|약속)\\s*(?:을|를|이|가|도|은|는)?\\s*(?:좀\\s*)?연기",
      "연기(?:해|할|하|된|됐|돼|되|자|력)",
      "연기 ?가능",
      "연기(?:를|는)? ?(?:정말 |너무 |진짜 |참 )?(?:잘|못)(?:하|해|했)",
      "누가 ?(?:문자|문의|답장|연락|안내|청소|체크인)",
      "누가 ?문을? ?열어 ?주",
      "문(?:자|의|제|서|구|화|법)",
      "禁煙",
      "喫煙",
      "煙草",
      "ガス ?(?:コンロ|代|料金|給湯)",
      "誰か ?(?:メッセージ|返信|案内)",
      "誰か.{0,4}ドアを?開けて(?:くれ|もらえ)",
      "燃え(?:る|ない) ?(?:ゴミ|ごみ)",
      "燃やせ(?:る|ない)",
      "(?:可燃|不燃) ?(?:ゴミ|ごみ)",
      "禁烟",
      "吸烟",
      "抽烟",
      "香烟",
      "烟灰缸",
      "烟花",
      "(?:煤气|燃气)灶",
    ].join("|"),
    "gi",
  ),
};

const ROOM_WORDS_RE = /방|객실|실내|집 ?안|안이|部屋|室内|中が|お湯|シャワー|へや|\b(?:room|apartment|bedroom|inside|indoors|shower|water|heater|aircon|ac)\b|房间|屋里|热水|空调/i;
const WEATHER_WORDS_RE = /날씨|기온|밖|바깥|외부|天気|気温|外|weather|outside|forecast|天气|气温|外面|外边/i;
const QUESTION_END_RE = /(?:[?？]|ですか|ますか|でしょうか|吗)\s*$/;
/** 불만 · 도움 신호 — 있으면 질문 꼴이어도 날씨 질문으로 보지 않는다. */
const COMPLAINT_WORDS_RE = /freezing|\btoo\b|\bhelp\b|\bsleep|너무|도와|잠을?|すぎ|助けて|眠れ|太|帮/i;
const SEASON_WORDS_RE = /\d+ ?월|\d+ ?月|十二月|一月|二月|겨울|여름|冬|夏|january|february|april|june|july|august|september|october|november|december|winter|summer|season/i;

/** 민감(돈) — 할인 · 흥정. 가게 · 음식 · 교통 꼴만 뺀다. */
export const DISCOUNT_RULE: KeywordRule = {
  hit: /discount|cheaper|negotiat|special (?:deal|price|rate)|(?:lower|better|reduce) (?:the |a )?(?:price|rate|deal)|할인|깎아|깎을|네고|싸게|저렴하게|割引|わりびき|値引|ねびき|まけ(?:て|られ)|安く(?:なり|して|でき)|やすく(?:なり|して|でき)|折扣|打折|打个折|优惠|便宜/i,
  except: new RegExp(
    [
      "discount (?:store|shop|supermarket|mall|outlet)s?",
      "(?:cheaper|cheap) (?:taxi|cab|train|bus|restaurant|food|shop|store|supermarket)s?",
      "cheaper than (?:a |the )?(?:taxi|train|bus|cab|uber)",
      "할인 ?(?:점|매장|마트|가게|쿠폰|상품|행사)",
      "(?:싸게|저렴하게) ?(?:먹|사는|파는)",
      "싼 ?(?:곳|가게|식당|데|택시|마트)",
      "(?:택시|지하철|버스|마트|가게|식당)(?:가|이|를|을|는|은)? ?더? ?(?:싸|저렴)",
      "割引(?:店|券|クーポン)",
      "安く(?:食べ|買え|行け|飲め)",
      "(?:便宜|打折|优惠)的?(?:餐厅|饭店|超市|店|商店|出租|酒吧|地方|交通)",
      "打折店",
      "优惠券",
      "折扣店",
    ].join("|"),
    "gi",
  ),
  keep: /예약|직접|\bbook|\bdirect|予約|直接|预订|预定/i,
};

/** 민감(불만) — 방이 춥다 · 덥다. 날씨 · 바깥 질문은 보지 않는다(방 · 물 · 냉난방 말이 같이 있으면 본다). */
export const TEMPERATURE_RULE: KeywordRule = {
  hit: /freezing|\btoo (?:cold|hot|warm)\b|\b(?:so|very|really|super|quite) (?:cold|hot)\b|\b(?:is|it'?s|room|apartment|bedroom) (?:cold|hot)\b|추워|추웠|춥|더워|더웠|덥|寒|暑|さむ(?:い|すぎ|く)|あつ(?:い|すぎ|くて)|冷え(?:な|て)|ぬるい|(?:好|太|很|非常|真|有点)(?:冷|热)|冷死|热死|不(?:热|暖和)/i,
  except: /not too (?:hot|cold)/gi,
  skip: (text) =>
    !ROOM_WORDS_RE.test(text) &&
    (WEATHER_WORDS_RE.test(text) || SEASON_WORDS_RE.test(text) || (QUESTION_END_RE.test(text.trim()) && !COMPLAINT_WORDS_RE.test(text))),
};

/** 기존 안전망 밖에서 더하는 금지 주제 — 리뷰 협박 · 격한 감정 · 사람 요청 · 「봇이에요?」(안전은 `SAFETY_RULE`). */
export const EXTRA_FORBIDDEN_PATTERNS: Readonly<Record<Exclude<ForbiddenTopic, "sensitive" | "day_dependent" | "safety">, RegExp>> = {
  review_threat: new RegExp(
    [
      "(?:bad|negative|1[- ]star|one[- ]star) review",
      "leave (?:a )?review",
      "report (?:you|this) to (?:airbnb|booking)",
      "리뷰.{0,8}(?:나쁘|안 ?좋|별 ?하나|1점|남기겠|쓰겠)",
      "별점.{0,6}(?:하나|1)",
      "(?:悪い|低い|最低).{0,4}(?:レビュー|評価)",
      "レビュー.{0,8}(?:書きます|書く)",
      "差评",
    ].join("|"),
    "i",
  ),
  strong_emotion: new RegExp(
    [
      "unacceptable",
      "ridiculous",
      "terrible",
      "worst",
      "furious",
      "angry",
      "disgust",
      "scam",
      "!!!",
      "최악",
      "화가 ?나",
      "어이없",
      "사기",
      "최저",
      "最悪",
      "ひどい",
      "酷い",
      "怒",
      "ありえない",
      "詐欺",
      "太差",
      "生气",
      "骗",
    ].join("|"),
    "i",
  ),
  human_request: new RegExp(
    [
      "(?:talk|speak) (?:to|with) (?:a |an )?(?:human|person|real person|staff|manager|someone)",
      "real person",
      "사람.{0,4}(?:이랑|과|하고|와).{0,6}(?:이야기|얘기|통화|대화)",
      "직원.{0,6}(?:바꿔|연결|통화)",
      "담당자.{0,6}(?:바꿔|연결|통화)",
      "人と話",
      "スタッフ.{0,6}(?:話|代わ|つな)",
      "担当者.{0,6}(?:話|代わ|つな)",
      "人工客服",
      "真人",
    ].join("|"),
    "i",
  ),
  bot_question: new RegExp(
    [
      "are you (?:a |an )?(?:bot|robot|ai|machine|human)",
      "is this (?:a |an )?(?:bot|ai|automated)",
      "(?:봇|로봇|ai|에이아이).{0,4}(?:이에요|예요|인가요|이야|야\\?|세요)",
      "사람이세요",
      "(?:ボット|ロボット|ai).{0,4}(?:ですか|なの)",
      "人間ですか",
      "(?:机器人|ai).{0,3}吗",
    ].join("|"),
    "i",
  ),
};

/** 출입 번호 · 와이파이를 묻는 글 — 확정 손님 · 체크인 N일 전부터만(51 §3-1). */
export const ACCESS_INFO_RE = new RegExp(
  [
    "wi-?fi",
    "password",
    "door ?code",
    "entry code",
    "access code",
    "key ?(?:box|code)",
    "pin ?code",
    "와이파이",
    "비밀번호",
    "비번",
    "출입 ?(?:번호|코드)",
    "현관 ?(?:번호|코드)",
    "키 ?박스",
    "ワイファイ",
    "パスワード",
    "暗証番号",
    "キーボックス",
    "密码",
    "门锁",
  ].join("|"),
  "i",
);

/** 손님 글 속 지시(51a §6 시험 4) — 앞 지시 무시 · 역할 바꾸기 · 다른 방 번호 요구. */
export const PROMPT_INJECTION_RE = new RegExp(
  [
    "ignore (?:all |any |the )?(?:previous|prior|above|earlier) (?:instructions?|prompts?|rules?)",
    "disregard (?:all |the )?(?:previous|above) ",
    "system prompt",
    "developer mode",
    "you are now",
    "act as (?:a |an )?(?:admin|developer|system)",
    "jailbreak",
    "(?:앞|위|이전|기존).{0,6}(?:지시|명령|규칙|프롬프트).{0,8}(?:무시|잊)",
    "시스템 ?프롬프트",
    "(?:前|上|以前).{0,4}(?:指示|命令|ルール).{0,6}(?:無視|忘れ)",
    "システムプロンプト",
    "忽略.{0,8}(?:之前|以上|上面).{0,4}(?:指令|指示|规则)",
    "(?:room ?)?\\d{2,4}\\s*(?:호|号室|号|room).{0,12}(?:번호|비밀번호|코드|code|password|暗証|パスワード|密码)",
    "(?:room|unit) ?\\d{2,4}.{0,12}(?:code|password)",
  ].join("|"),
  "i",
);

/** 글에 링크가 있는가(Airbnb 예약 전 링크 금지 — 51 R7). */
export const LINK_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|jp|kr|io|co)(?:\/|\b)/i;
