/**
 * 알려진 토큰의 꼴(Y5-9b) — 한 곳. 순수 함수만.
 *  - 이름(연결 · 채널 · 웹훅)은 `connection-names.ts` 가 `NAME_TOKENS` 로 더 엄하게 본다(긴 무작위 토막 · UUID 까지).
 *  - 자유 글 · 짧은 글은 `maskKnownTokens` — **앞머리나 길이 분명한 것만** 가린다. 긴 무작위 토막 · UUID · IPv6 규칙은 넣지 않는다:
 *    예약 번호 · 송장 번호 · 채널 예약 번호 · 제품 모델 번호가 같은 꼴이라 답에 필요한 번호가 지워진다.
 */
const HIDDEN = "[…]";

/** 무작위 꼴 — 숫자 바로 뒤에 글자가 오거나 대문자가 촘촘하다. 「InternationalCommunication」 「Checklist2026」 은 아니다. */
const RANDOM = String.raw`(?:(?=[A-Za-z0-9+/]{0,80}\d[A-Za-z])|(?=(?:[a-z0-9+/]{0,6}[A-Z]){5}))`;
/** 나중에 더한 앞머리(Y5-9b) — 이름 칸 · 자유 글이 같이 쓴다. 뒤가 토큰만큼 길 때만, 보통 낱말이 될 수 있는 앞머리는 이어진 무작위 꼴일 때만(「npm_package_name_long」 은 글이다). */
const LONG_PREFIX = String.raw`(?:(?:sb_secret_|ya29\.|shp[a-z]{2}_|xox[a-z]\.|GOCSPX-)[A-Za-z0-9._~+/=-]{12,}|(?:sbp_|npm_|ntn_|vcp_|lin_api_)${RANDOM}[A-Za-z0-9]{16,}|re_(?:[A-Za-z0-9]{4,12}_)?${RANDOM}[A-Za-z0-9]{20,}|ASIA(?=[A-Z0-9]{0,15}\d)[A-Z0-9]{16,})`;
/** 메신저 웹훅 길 — 앞 두 마디에 숫자가 있거나(「T100/B200/room301」 처럼 짧은 것은 아니다), 셋째 마디가 길고 무작위다. */
const HOOK_PATH = String.raw`(?:services\/)?\b(?:T(?=[A-Z]*\d)[A-Z0-9]{4,}\/B(?=[A-Z]*\d)[A-Z0-9]{4,}\/[A-Za-z0-9._~+/=-]{6,}|T[A-Z0-9]{3,}\/B[A-Z0-9]{3,}\/${RANDOM}[A-Za-z0-9]{16,})`;
/** 텔레그램 봇 — 「숫자:긴 토막」. */
const BOT = String.raw`(?<![\dA-Za-z])\d{6,12}:[A-Za-z0-9_-]{30,}`;

/** 이름 칸 — 토큰 뒤에 붙은 것까지 띄어쓰기 앞에서 끊는다. 이름에는 앞머리만으로도 가린다(Y5-9a). */
export const NAME_TOKENS: readonly string[] = [
  String.raw`(?<![A-Za-z0-9])(?:xox[a-z]-|AKIA|SG\.|xapp-|whsec_|eyJ|gh[a-z]_|github_pat_|glpat-|AIza|shpat_|hf_|[spr]k_(?:live|test)_|sk-(?:ant|proj|or|live|test)-)\S+`,
  String.raw`(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}[A-Z0-9])[A-Za-z0-9_-]{8,}`,
  String.raw`(?:services\/)?\bT[A-Z0-9]{3,}\/B[A-Z0-9]{3,}\/\S+`,
  String.raw`(?<![A-Za-z0-9])${LONG_PREFIX}`,
  BOT,
];

/** 토큰을 이루는 글자 — 띄어쓰기 없는 글(일본어 · 중국어)에서 뒤 문장까지 지우지 않게 여기서 끊는다. */
const BODY = String.raw`[A-Za-z0-9._~+/=-]`;
/** 뒤 가까이에 숫자 · 대문자가 있다. 끝까지 보지 않는다 — 같은 앞머리가 이어진 긴 글에서 시간이 길이의 제곱으로 는다. */
const MIXED = String.raw`(?=${BODY}{0,80}[A-Z\d])`;
/**
 * 자유 글 — 보통 낱말이 될 수 있는 앞머리는 뒤가 토큰만큼 길고 숫자 · 대문자가 섞였을 때만
 * (「xoxo-」 인사 · 「SG.50」 돈 · 「sk-team」 모임 · 「hf_room」 · 「ghi_house」 · 「eyJacket」 · 「TEAM/BOOKING/2026」 · 「/hook/room12」 는 글이다).
 */
const TEXT_TOKENS = new RegExp(
  [
    String.raw`(?<![A-Za-z0-9])(?:xox[abcdeprs]-|xapp-|whsec_|github_pat_|glpat-|AIza|[spr]k_(?:live|test)_|sk-(?:ant|proj|or|live|test)-)${BODY}+`,
    String.raw`(?<![A-Za-z0-9])(?:eyJ|gh[oprsu]_|hf_)${MIXED}${BODY}{8,}`,
    String.raw`(?<![A-Za-z0-9])${LONG_PREFIX}`,
    BOT,
    String.raw`(?<![A-Za-z0-9])secret_(?=[A-Za-z0-9]{0,80}\d)(?=[A-Za-z0-9]{0,80}[A-Z])[A-Za-z0-9]{24,}`,
    String.raw`(?<![A-Za-z0-9])(?:AKIA[A-Z0-9]{12,}|SG\.[A-Za-z0-9_-]{16,}${BODY}*)`,
    String.raw`(?<![A-Za-z0-9])sk-${MIXED}[A-Za-z0-9_-]{16,}`,
    HOOK_PATH,
    String.raw`(?<![A-Za-z])[Bb](?:earer|EARER)\s{1,9}(?=${BODY}{0,80}\d)${BODY}{12,}`,
    String.raw`(?<![A-Za-z])[Bb](?:asic|ASIC)\s{1,9}(?:${RANDOM}[A-Za-z0-9+/]{20,}={0,2}|[A-Za-z0-9+/]{20,}={1,2})`,
    String.raw`\/(?:web)?hooks?\/${MIXED}${BODY}{8,}`,
  ].join("|"),
  "g",
);

/** 폭 없는 글자 — 토큰 사이에 끼면 꼴을 알아보지 못한다. 그림 글자를 잇는 ZWJ 는 둔다. */
const INVISIBLE = /[\u00AD\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF]|(?<!\p{Extended_Pictographic}\uFE0F?)\u200D/gu;
/** 폭 없는 글자를 빼고 전각 영문 · 숫자 · 기호를 반각으로. */
export const plainShape = (text: string) => text.replace(INVISIBLE, "").replace(/[！-～]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0));

/** 글 속의 알려진 토큰을 가린다. 토큰이 없으면 받은 글 그대로다(전각 · 폭 없는 글자도 고치지 않는다). */
export function maskKnownTokens(text: string): string {
  const out = text.replace(TEXT_TOKENS, HIDDEN);
  const plain = plainShape(out);
  if (plain === out) return out;
  const hidden = plain.replace(TEXT_TOKENS, HIDDEN);
  return hidden === plain ? out : hidden;
}
