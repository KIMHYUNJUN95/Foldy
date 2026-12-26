/**
 * 연결 · 채널 · 웹훅 · 메신저 이름과 도메인 가리기(Y5-9a) — 문서 51c 「Y5-9a 에서 정한 세부」.
 * 이 이름들은 사람이 설정 화면에서 붙인 글이라 주소 · 토큰을 통째로 붙여 넣은 일이 있다. 공용 `text-mask.ts` 앞에 한 번 더 거른다.
 * 확실하지 않으면 덜 보이는 쪽을 고른다. 「#ops-team」 「회계 연동」 같은 보통 이름은 그대로 둔다.
 */
import { HIDDEN_LABEL } from "./text-mask";

const CUT = "…";
/** 나라 끝 마디(두 글자) 앞에 오는 기관 구분 마디 — `shop.co.jp` 는 세 마디가 등록 도메인이다. 모르는 꼴은 두 마디만 보인다. */
const SECOND_LEVEL: ReadonlySet<string> = new Set(["ac", "co", "com", "ed", "edu", "go", "gob", "gov", "gr", "lg", "ltd", "ne", "net", "nom", "or", "org", "plc", "re"]);

/** 등록 도메인만 — 앞마디가 받는 사람만의 열쇠인 서비스가 있다. 숫자 주소 · 도메인이 아닌 것은 통째로 숨긴다. */
export function domainOnly(host: string): string {
  const parts = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "").split(".");
  const last = parts.at(-1)!;
  if (parts.length < 2 || !/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(last) || parts.some((part) => !/^[a-z0-9_-]+$/.test(part))) return CUT;
  const size = last.length === 2 && SECOND_LEVEL.has(parts.at(-2)!) ? 3 : 2;
  const shown = parts.slice(-size).join(".");
  return parts.length > size ? `${CUT}.${shown}` : shown;
}

const HOST = String.raw`(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*`;
const REST = String.raw`[^\s"'<>()「」]*`;
/** 프로토콜 · 사용자 정보 · 도메인(또는 숫자 주소) · 뒤쪽. 뒤쪽 없는 맨 도메인은 세 마디부터(「example.com」 은 이름일 수 있다). */
const ADDRESS = new RegExp(
  [
    String.raw`[a-z][a-z0-9+.-]*:[/\\]{2}${REST}`,
    // 사용자:비밀번호@호스트 — 뒤가 호스트 꼴일 때만(「10:30@로비」 「front:desk@night」 는 이름이다)
    String.raw`[^\s:/@]+:[^\s/@]+@(?=${HOST}|localhost\b|\d{1,3}(?:\.\d{1,3}){3}|\[|[a-z0-9-]+[:/])${REST}`,
    // 대괄호 안의 IPv6 주소
    String.raw`\[[0-9a-f:.]*:[0-9a-f:.]*:[0-9a-f:.]*\]${REST}`,
    // 한 마디 호스트:포트/경로 — 「room:101/102」 는 포트가 아니다
    String.raw`(?<![a-z0-9@._-])(?=[a-z0-9-]*[a-z])[a-z0-9-]+:(?:\d{4,5}|80|443)[/?#]${REST}`,
    String.raw`(?<![a-z0-9@._-])(?:${HOST}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?[/?#]${REST}`,
    String.raw`(?<![a-z0-9@._-])(?:[a-z0-9_-]+\.){2,}[a-z]{2,}(?::\d+)?(?![a-z0-9_-])`,
  ].join("|"),
  "gi",
);
/** 주소 하나 → 등록 도메인. 잘라 낸 뒤쪽이 있으면 「/…」. */
function addressOnly(found: string): string {
  const body = found.replace(/^[a-z][a-z0-9+.-]*:[/\\]{2}/i, "").replace(/^[^/?#\\]*@/, "");
  const host = /^[^/?#\\]*/.exec(body)![0];
  const shown = domainOnly(host);
  return shown === CUT ? HIDDEN_LABEL : `${shown}${body.length > host.length ? `/${CUT}` : ""}`;
}

/** 알려진 토큰 앞머리 · 메신저 웹훅 길(`T…/B…/…`) · UUID. */
const KNOWN_SECRET = new RegExp(
  [
    String.raw`\b[Bb](?:earer|EARER)\s+\S+`,
    // 받는 주소의 경로 — 호스트가 한 마디이거나 없을 때(도메인이 있으면 위에서 잘렸다)
    String.raw`\S*\/(?:hooks?|webhooks?|services)\/\S+`,
    String.raw`(?<![A-Za-z0-9])(?:xox[a-z]-|xapp-|whsec_|eyJ|gh[a-z]_|github_pat_|glpat-|AIza|AKIA|shpat_|hf_|SG\.|[spr]k_(?:live|test)_|sk-(?:ant|proj|or|live|test)-)\S+`,
    String.raw`(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]*[A-Z0-9])[A-Za-z0-9_-]{8,}`,
    // 세 마디이거나 숫자가 섞였을 때만 — 「TEAM/BOOKING」 은 이름이다
    String.raw`(?:services\/)?\bT[A-Z0-9]{3,}\/B[A-Z0-9]{3,}\/\S+`,
    String.raw`\b(?=[A-Z/]*\d)T[A-Z0-9]{3,}\/B[A-Z0-9]{3,}\b`,
    String.raw`\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b`,
    // IPv6 — 「::」 가 있고 숫자가 섞였거나 여덟 토막
    String.raw`(?<![\w:])(?=[0-9a-fA-F:]*\d)(?=[0-9a-fA-F:]*::)[0-9a-fA-F:]{3,}(?![\w:])`,
    String.raw`(?<![\w:])(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}(?![\w:])`,
  ].join("|"),
  "g",
);
/** 사람이 짓지 않는 긴 토막 — 글자와 숫자(또는 대소문자)가 자주 바뀐다. */
function randomLooking(run: string): boolean {
  if (run.length >= 32 || /^\d{14,}$/.test(run)) return true;
  const turns = (kind: (char: string) => string) => [...run].filter((char, index) => index > 0 && kind(char) !== kind(run[index - 1]!)).length;
  if (turns((char) => (/\d/.test(char) ? "0" : "a")) >= 3) return true;
  return run.length >= 16 && turns((char) => (/[A-Z]/.test(char) ? "A" : "a")) >= run.length / 2;
}

/** 폭 없는 글자 — 토큰 사이에 끼면 꼴을 알아보지 못한다. 그림 글자를 잇는 ZWJ 는 둔다. */
const INVISIBLE = /[\u00AD\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF]|(?<!\p{Extended_Pictographic}\uFE0F?)\u200D/gu;

export function maskConnectionText(text: string): string {
  return text
    .replace(INVISIBLE, "")
    // 전각으로 적은 주소 · 토큰도 본다.
    .replace(/[！-～]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(ADDRESS, addressOnly)
    .replace(KNOWN_SECRET, HIDDEN_LABEL)
    .replace(/[A-Za-z0-9+=]{12,}/g, (run) => (randomLooking(run) ? HIDDEN_LABEL : run));
}
