/**
 * 예약 채널이 막는 글(docs/product/51 R2 · R7, 51d §7) — AI 답과 AI 안내 문구가 같은 규칙을 쓴다. 순수 함수.
 *
 * - 고객 연락처(전화 · 이메일 · 주소 · 메신저)를 묻거나 메신저로 부르기: 모든 채널.
 * - 링크 · 전화번호 · 이메일: Airbnb 예약 전.
 * - 링크: Booking.com.
 * 사람이 쓴 답에는 쓰지 않는다. 애매하면 막는 쪽 — 막힌 답은 고객에게 가지 않고 직원이 본다. AI 답은 ko · ja · en 뿐이다.
 */
import { LINK_RE } from "@/config/ai-guest-policy";
import { hasPhoneOrEmail } from "@/lib/ai/mask";

export type ChannelContentIssue = "airbnb_inquiry_link" | "booking_link" | "contact_requested";

/** `//` · `www` 없이 쓴 주소(「maps.app.goo.gl/abc」 · 「haru.tokyo」). 끝 도메인은 소문자만 — 「8pm.Please」 를 주소로 보지 않게. */
const BARE_DOMAIN_RE = /[A-Za-z0-9-]{2,}\.[a-z]{2,24}(?![A-Za-z])/;
/** 채널 이름으로 쓴 「Booking.com」 · 「Airbnb.com」 — 링크가 아니다. */
const CHANNEL_NAME_RE = /(?<![\w./@-])(?:booking|airbnb)\.com(?![\w/])/gi;

/** 「@haru_stay」 같은 계정 이름. */
const HANDLE_RE = /(?<![\w.])@[A-Za-z0-9_.]{3,}/;

function hasLink(text: string): boolean {
  const body = text.replace(CHANNEL_NAME_RE, " ");
  return LINK_RE.test(body) || BARE_DOMAIN_RE.test(body);
}

const CONTACT_REQUEST_RES: readonly RegExp[] = [
  // 메신저 · SNS 이름이 나오면 대화를 밖으로 옮기는 말로 본다.
  /whats ?app|wechat|telegram|\bviber\b|instagram|facebook|kakao|카카오|카톡|왓츠앱|텔레그램|위챗|인스타|페이스북|カカオトーク|ワッツアップ|テレグラム|インスタ|フェイスブック/i,
  // LINE 은 노선 이름과 겹쳐서 연락하는 말과 같이 있을 때만.
  /\b(?:on|via) (?:signal|messenger)\b|\bline (?:account|app|official)\b|\bline ?(?:の ?)?id\b|라인 ?(?:아이디|id\b)|\b(?:add|contact|message|reach|text|dm|chat|call|find)\b[^.!?\n]{0,30}\b(?:on|via|by|through) line\b(?! ?\d)/i,
  /라인(?:으로|에서|을|에)? ?[^.!?\n]{0,12}(?:연락|문의|추가|메시지|톡)/,
  /(?:\bLINE|ライン)(?:で|を|に|から|の)[^。！？\n]{0,12}(?:連絡|問い合わせ|問合せ|追加|登録|メッセージ|友だち|友達|送)/i,
  // 연락처 낱말 + 요청하는 말(같은 문장).
  /\b(?:send|shar(?:e|ing)|provide|give|tell|leave|text|message|type|drop|confirm|enter|fill in|reply with|have|get|need|require|know|what|which|write|add|include)\b[^.!?\n]{0,60}(?<!\b(?:to|at|via|(?<!\bfill )in|on|from) your )(?<!\bour )\b(?:(?:phone|mobile|cell|telephone|contact) (?:number|details|info)|e-?mail\b|your (?:own |best |direct |current )?(?:number(?! of\b)|address)\b|(?:home|mailing|postal) address)/i,
  /\b(?:send|share|provide|give|leave)\b[^.!?\n]{0,30}\byour (?:phone|mobile|contact)\b/i,
  /\byour (?:(?:phone|mobile|cell|contact|home) )?(?:number|e-?mail|address)\b[^.!?\n]{0,15}\bplease\b/i,
  /\bnumber (?:to|we can) (?:reach|call|contact)\b(?! us)/i,
  /(?<!(?:숙소|저희|건물|호스트|긴급) ?)(?:전화 ?번호|휴대폰|핸드폰|연락처|연락 ?(?:가능한|받으실) ?번호|이메일|메일 ?주소|(?:자택|집|고객님|고객님의) ?주소)(?:(?!필요하)[^.!?\n]){0,25}?(?:(?:알려|보내|남겨|적어|(?:공유|입력|회신|말씀|전달|기재|작성|제공)해?) ?(?:주(?!신)|바랍)|남기시|부탁|필요(?:합|해)|어떻게 되|무엇|뭐|몇 ?번)/,
  /(?<!(?:숙소|건물|저희) ?)(?:주소|메일)(?:를|을|도)? ?(?:알려|보내|남겨|적어) ?주(?!신)|(?:^|[.!?\n]\s*)번호(?:를|도)? ?(?:알려|보내|남겨|적어) ?주/,
  /(?:電話番号|携帯番号|電話の番号|連絡先|メールアドレス|住所)(?:(?!必要[なで])[^。！？\n]){0,25}?(?:教え|お知らせ(?:ください|下さい|いただ)|伺|(?:ご連絡|お送り)(?:ください|下さい|いただ)|送って|伝えて|頂戴|お聞かせ|(?:記入|入力|共有|返信|提供|指定)(?:して|ください|下さい|を?お願い|いただ)|書いて|何番|お願い|(?<!確認)(?:いただけ|頂け)|必要です)/,
];

export function channelContentIssues(text: string, target: { channel: string | null; booked: boolean }): ChannelContentIssue[] {
  const body = text.normalize("NFKC");
  const out: ChannelContentIssue[] = [];
  if (target.channel === "airbnb" && !target.booked && (hasLink(body) || hasPhoneOrEmail(body) || HANDLE_RE.test(body))) out.push("airbnb_inquiry_link");
  if (target.channel === "booking" && hasLink(body)) out.push("booking_link");
  if (CONTACT_REQUEST_RES.some((re) => re.test(body))) out.push("contact_requested");
  return out;
}
