/**
 * 유라가 읽는 글을 가리는 공용 함수 — 요청 묶음(`requests-loaders.ts`)과 내 근무 묶음(`my-work-loaders.ts`)이 같이 쓴다.
 * 자유 글은 `maskFree`(주소를 도메인만 남긴 뒤 공용 가리기), 이름 · 위치 같은 짧은 글은 `maskShort`.
 * 실제 가리기는 `maskTexts`(알려진 토큰 · 등록된 비밀값 · 전화 · 메일) 하나다 — 여기서 규칙을 따로 만들지 않는다.
 */
import "server-only";

import type { AppSession } from "@/lib/session";
import type { OutsideMaskOptions } from "../tools/outside-text";
import { maskTexts, type MaskItem } from "./guest-messages-loaders";

/** 회사 사람이 쓴 짧은 글(건물 · 방 이름 · 송장 번호) — 숙소 주소는 남긴다. */
export const ORG_MASK: OutsideMaskOptions = { source: "org" };
/** 통째로 숨긴 글의 자리. */
export const HIDDEN_LABEL = "[…]";

/** 짧은 글이 「숫자뿐인 짧은 글」 규칙에 걸리지 않게 덧붙이는 뜻 없는 줄 — 가린 뒤 떼어 낸다. */
const SHORT_PAD = `\n${"·".repeat(48)}`;
/**
 * 이름 · 위치처럼 짧은 글을 가린다. 등록된 비밀값(출입 번호 · 와이파이 · 건물 값) · 전화 · 메일은 가리되,
 * 「999」 「1204」 처럼 짧은 번호 모양이라는 이유만으로는 가리지 않는다(`outside-text.ts` 의 동작은 그대로 두고 여기서만 덧줄을 붙인다).
 * 붙여 넣은 주소는 자유 글과 같이 도메인만 남긴다.
 * 바깥 사람(지원자)이 쓴 이름은 `options` 에 `source: "guest"` 를 준다.
 * `changed` = 가리면서 글이 바뀌었다.
 */
export async function maskShort(session: AppSession, labels: readonly string[], options: OutsideMaskOptions = ORG_MASK): Promise<{ text: string; changed: boolean }[]> {
  const masked = await maskTexts(session, labels.map((label): MaskItem => (label ? { options, text: `${hostOnlyUrls(label)}${SHORT_PAD}` } : "")));
  return masked.map((text, index) => {
    const label = labels[index]!;
    if (!label) return { changed: false, text: "" };
    if (!text.endsWith(SHORT_PAD)) return { changed: true, text: HIDDEN_LABEL };
    const out = text.slice(0, -SHORT_PAD.length);
    return { changed: out !== label, text: out || HIDDEN_LABEL };
  });
}

const URL_TAIL = /[.,;:!?)\]}>"'`”’。、！？）」』]+$/;
/** 주소 글자 — 따옴표에서 끊지 않는다(끊기면 따옴표 뒤의 토큰이 남는다). 공백 · 꺾쇠 · 전각 문장부호에서 끝난다. */
const URL_BODY = String.raw`[^\s<>「」『』、。]`;
const URL_PATTERN = new RegExp(
  [
    // ① 프로토콜이 있는 주소(http · https · ftp 등)와 `//host` 꼴 — 빗금을 거꾸로 적은 것(`https:\\host\…`)도 같다
    String.raw`(?:[a-z][a-z0-9+.-]{1,15}:)?(?:\/\/|\\\\)${URL_BODY}+`,
    // ② www. 로 시작하는 주소
    String.raw`(?<![a-z0-9@._-])www\.${URL_BODY}+`,
    // ③ 프로토콜 없는 「도메인/경로」 · 「도메인?쿼리」 — 끝 마디가 글자 2자 이상일 때만(「3/5」 「1.5L/개」 「a.m./p.m.」 는 아니다)
    String.raw`(?<![a-z0-9@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?[/?#]${URL_BODY}*`,
  ].join("|"),
  "gi",
);
/** 글 속 주소는 도메인만 남긴다 — 주소 뒤쪽 · 사용자 정보(user:pass@)에 토큰이 섞일 수 있다. 끝의 문장부호는 그대로 둔다. 도메인을 못 읽으면 통째로 숨긴다. */
export function hostOnlyUrls(text: string): string {
  return text.replace(URL_PATTERN, (found) => {
    const tail = URL_TAIL.exec(found)?.[0] ?? "";
    const body = tail ? found.slice(0, -tail.length) : found;
    if (!body) return found;
    const host = textHost(body);
    // `//` 뒤가 도메인 꼴이 아니면 주소가 아니다(「//참고」).
    if (/^(?:\/\/|\\\\)/.test(body) && !host?.includes(".")) return found;
    const rest = urlRest(body);
    // 프로토콜도 www. 도 없는 「낱말.낱말/…」 은 주소 꼴일 때만 자른다 — 「Mr.Kim/Ms.Lee」 「node.js/react」 「report.final/v2.pdf」 는 글이다.
    const bare = rest === body && !/^www\./i.test(body);
    if (bare && !(host && looksLikeAddress(host, body)) && !/[?=]/.test(body)) return found;
    if (!host) return `${HIDDEN_LABEL}${tail}`;
    // 자른 자리에는 「/…」 를 남긴다(주소 뒤가 있었다는 표시).
    const after = rest.replace(/^[^/?#]*/, "");
    return `${host}${after && after !== "/" ? "/…" : ""}${tail}`;
  });
}
/** 프로토콜 없는 「도메인/경로」 를 주소로 보는 끝 마디 — 사람 이름 · 파일 이름 · 영어 낱말 끝(「check.in/」 「look.at/」)과 헷갈리지 않는 것만(전부가 아니다). */
const ADDRESS_TLDS = new Set(
  "com net org jp kr io co ly me app dev ai cn tw hk uk us de fr edu gov info biz xyz link page site shop tv cc gl gg cloud online store tech host website space digital network systems services solutions software agency hosting email zone tools codes finance company group global asia hotel travel rentals properties tokyo osaka kyoto eu icu club vip".split(" "),
);
/** 끝 마디가 드물어도 주소로 보는 꼴 — 도메인이 세 마디 이상이거나(「e.g.」 같은 한 글자 마디는 아니다), 뒤가 웹훅 길이거나, 뒤에 글자 · 숫자가 자주 바뀌는 긴 토막이 있다. */
function looksLikeAddress(host: string, body: string): boolean {
  const parts = host.toLowerCase().split(".");
  if (ADDRESS_TLDS.has(parts.at(-1)!) || (parts.length >= 3 && parts.every((part) => part.length >= 2))) return true;
  const path = body.slice(body.search(/[/?#]/));
  // 채널 예약 번호(10자 안팎)는 여기 들지 않는다.
  return /\/(?:web)?hooks?\//i.test(path) || (path.match(/[A-Za-z0-9]{12,}/g) ?? []).some((run) => (run.match(/\d(?=[A-Za-z])|[A-Za-z](?=\d)/g) ?? []).length >= 3);
}
/** 주소에서 프로토콜 · `//` 를 뗀 나머지(거꾸로 적은 빗금은 바로 세운다). 뗄 것이 없으면 그대로 돌려준다. */
const urlRest = (found: string) => (/^(?:[a-z][a-z0-9+.-]*:)?(?:\/\/|\\\\)/i.test(found) ? found.replace(/\\/g, "/").replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//i, "") : found);
/** 글에서 찾은 주소의 도메인(적힌 대소문자 그대로). 프로토콜이 없으면 붙여서 읽는다. */
function textHost(found: string): string | null {
  const rest = urlRest(found).replace(/\\/g, "/");
  try {
    const host = new URL(`https://${rest}`).hostname.toLowerCase();
    if (!host || /[^a-z0-9.\-[\]:]/.test(host)) return null;
    // 적힌 글에서 같은 도메인을 찾아 그 대소문자로 돌려준다(사용자 정보 · 포트는 뺀다).
    const written = rest.replace(/[/?#].*$/, "").replace(/^.*@/, "");
    const at = written.toLowerCase().indexOf(host);
    return at >= 0 ? written.slice(at, at + host.length) : host;
  } catch {
    return null;
  }
}
/** 자유 글 가리기 — 주소를 도메인만 남긴 뒤 공용 가리기를 거친다. */
export function maskFree(session: AppSession, items: readonly MaskItem[]): Promise<string[]> {
  return maskTexts(
    session,
    items.map((item): MaskItem => (typeof item === "string" ? hostOnlyUrls(item) : item && typeof item === "object" && typeof item.text === "string" ? { ...item, text: hostOnlyUrls(item.text) } : item)),
  );
}
