/**
 * 손님 메시지 본문 → 조각(글 · 사진 · 링크). docs/product/47-guest-messaging.md §5-8 「사진 · 링크 보이기」.
 *
 * Beds24 는 Airbnb 사진을 `<a href="https://a0.muscache.com/im/pictures-signed/…?X-Amz-…">…</a>` 그대로 본문에 싣는다
 * (서명 주소는 1시간 뒤 죽는다). Booking.com 답장에는 보통 링크 `<a href="…">글</a>` 이 있다.
 * 그런데 본문에는 HTML 이 아닌 꺾쇠 글도 많다 — `<Baby Friendly House>` · `<truncated>` · `<someone@naver.com>`.
 * 그래서 **진짜 `<a href="http(s)://…">…</a>` 만** 조각으로 바꾸고 나머지는 글자 그대로 둔다(꺾쇠를 지우지 않는다).
 * 화면은 이 조각을 React 요소로 그린다(dangerouslySetInnerHTML 없음).
 *
 * **순수 모듈** — 서버 · 화면 · 시험 어디서나.
 */

export type MessageSegment =
  | { type: "text"; text: string }
  | {
      type: "image";
      /** 정본 주소 = origin + path(쿼리 전부 버림 — 서명은 1시간 뒤 죽는다). 사본 찾기 · 저장 경로의 열쇠. */
      url: string;
      /** 이 메시지 안에서 몇 번째 사진인가(0부터) — 저장 경로 `<…>/<index>.<ext>`. */
      index: number;
      /**
       * `/im/pictures-signed/` 사진만 — 본문 href 그대로(엔티티만 풂, 쿼리 그대로). 서명 없이는 403 이라 사본은 이 주소로만 받는다.
       * `/im/pictures/` 사진은 없음(`?im_w=` 만으로 열림).
       */
      signedHref?: string;
      /** 서명이 죽는 때(ISO) = X-Amz-Date + X-Amz-Expires. 못 읽으면 null. 서명 사진만. */
      expiresAt?: string | null;
    }
  | {
      type: "link";
      href: string;
      label: string;
      /** 링크가 실제로 가는 호스트(기본이 아닌 포트 포함) — 글과 다르면 화면이 옆에 같이 보인다(피싱 막기). */
      host: string;
      /** 글(label)이 실제 주소 하나뿐이 아니다 — 호스트를 같이 보여야 한다. */
      showHost: boolean;
    };

/** 사진으로 읽는 Airbnb 사진 호스트 — 받아 오기(SSRF 막기)도 이 호스트 하나만. */
export const AIRBNB_IMAGE_HOST = "a0.muscache.com";
const AIRBNB_IMAGE_PATHS = ["/im/pictures-signed/", "/im/pictures/"] as const;

// `<a … href="…" …>안</a>` — 따옴표 있는 href 만, 안쪽은 태그 없는 글만. 모든 반복에 상한을 둬
// 이상한 본문(닫히지 않은 `<a` 수만 개 등)에서도 시작점마다 다음 `<` · `>` 까지만 본다(선형에 가깝게 — 시험 256KB < 50ms).
// 안쪽에는 글과 `<img …>` 태그만 허용한다 — 운영 Airbnb 본문은 `<a href="사진"><img src="사진" style="height:100px"></a>` 모양이다(2026-11-13 운영에서 확인,
// 처음엔 글만 허용해 사진을 하나도 못 찾았다). 두 갈래가 첫 글자(`<` 와 아닌 것)로 갈려 되돌아가기가 없다.
const ANCHOR_RE = /<a\s[^<>]{0,2000}?\bhref\s*=\s*(["'])([^"'<>]{0,4096})\1[^<>]{0,2000}>((?:[^<]|<img\s[^<>]{0,8192}>){0,4096})<\/a\s*>/gi;
/** 이보다 긴 본문은 앞부분만 앵커를 찾고 나머지는 글 그대로(메시지는 보통 몇 KB). */
const MAX_PARSE_CHARS = 100_000;
const TAG_RE = /<[^<>]*>/g;

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };

/** href · 링크 글에 나오는 몇 가지 HTML 엔티티만 푼다(본문 글자에는 쓰지 않는다 — 그대로 보인다). */
export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower];
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return whole;
  });
}

function parseHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Airbnb 사진 주소면 정본(origin + path), 아니면 null. https 만. */
export function canonicalAirbnbImageUrl(raw: string): string | null {
  const url = parseHttpUrl(raw);
  if (!url || url.protocol !== "https:" || url.hostname !== AIRBNB_IMAGE_HOST || url.port) return null;
  if (!AIRBNB_IMAGE_PATHS.some((prefix) => url.pathname.startsWith(prefix))) return null;
  if (url.pathname.includes("..")) return null;
  return `https://${AIRBNB_IMAGE_HOST}${url.pathname}`;
}

/**
 * 정본 → 크기 지정 주소(`?im_w=N`). `/im/pictures/` 는 서명 없이 `im_w` 만 붙이면 지금은 열린다(`/im/pictures-signed/` 는 403 —
 * 서명 href 로만, `mediaSourceVariant`). (2026-11-13 확인 — 문서에 없는 동작이라
 * 언제 막힐지 모른다 → 사본을 Foldy 저장소에 남긴다, §5-8).
 */
export function airbnbImageVariant(canonical: string, width: number): string {
  // Airbnb 는 정해진 폭만 준다(그 밖은 403 · 404 — 2026-11-13 실측: 720 · 1600 · 1024 거절). 요청보다 크거나 같은 첫 폭.
  const w = AIRBNB_IM_WIDTHS.find((candidate) => candidate >= width) ?? AIRBNB_IM_WIDTHS[AIRBNB_IM_WIDTHS.length - 1];
  return `${canonical}?im_w=${w}`;
}

const SIGNED_IMAGE_PATH = "/im/pictures-signed/";

export function isSignedAirbnbImageUrl(canonical: string): boolean {
  return canonical.startsWith(`https://${AIRBNB_IMAGE_HOST}${SIGNED_IMAGE_PATH}`);
}

/** `X-Amz-Date`(20260505T002603Z) + `X-Amz-Expires`(초) → ISO. 못 읽으면 null. */
export function signedImageExpiresAt(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const date = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(url.searchParams.get("X-Amz-Date") ?? "");
  const expires = url.searchParams.get("X-Amz-Expires") ?? "";
  if (!date || !/^\d{1,7}$/.test(expires)) return null;
  const [, y, mo, d, h, mi, se] = date.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  const start = Date.UTC(y, mo - 1, d, h, mi, se);
  const back = new Date(start);
  // 2월 30일처럼 굴러 넘어간 날짜는 거절(왕복이 같아야 한다).
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return new Date(start + Number(expires) * 1000).toISOString();
}

/** 서명 없이 열리는 `im_w` 값(2026-11-13 실측). */
export const AIRBNB_IM_WIDTHS = [240, 320, 480, 960, 1200, 1440, 1920, 2560] as const;

/**
 * 글자 차례를 억지로 뒤집는 문자 — 남기면 뒤에 붙는 실제 주소까지 거꾸로 보인다. 아랍어 · 히브리어는 이것 없이도 제 방향으로 보이고,
 * 방향 표시(U+200E · 200F · 061C)와 이모지를 잇는 문자(U+200D)는 남긴다.
 */
const FLIP_RE = /[\u202a-\u202e\u2066-\u2069]/g;

function linkLabel(inner: string, url: URL): string {
  const text = decodeHtmlEntities(inner.replace(TAG_RE, "")).replace(FLIP_RE, "").replace(/\s+/g, " ").trim();
  if (!text || /^https?:\/\//i.test(text) || text.length > 200) return url.host;
  return text;
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

/**
 * 호스트를 같이 보여야 하나(가는 곳을 속이지 못하게). 글이 실제 주소 하나뿐일 때만 숨긴다(`www.` · 끝 `/` 는 달라도 된다).
 * 일부만 견주면 글 「booking.com」 → 실제 `booking.co` 를 놓친다. 직원 앱(`apps/staff/src/messages/body.ts`)과 같은 규칙.
 */
function needsHost(label: string, host: string): boolean {
  return bareHost(label.replace(/\/$/, "")) !== bareHost(host);
}

/**
 * 본문 → 조각. 진짜 앵커만 바꾸고 나머지는 글자 그대로(꺾쇠 글도). 글 조각은 사진 · 링크와 맞닿은 앞뒤 빈 줄만 정리하고,
 * 공백만 남은 글 조각은 버린다.
 */
export function parseMessageBody(body: string | null | undefined): MessageSegment[] {
  const source = typeof body === "string" ? body : "";
  if (!source) return [];
  const out: MessageSegment[] = [];
  let cursor = 0;
  let imageIndex = 0;
  const pushText = (raw: string) => {
    const text = raw.replace(FLIP_RE, "");
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.type === "text") last.text += text;
    else out.push({ type: "text", text });
  };
  const scan = source.length > MAX_PARSE_CHARS ? source.slice(0, MAX_PARSE_CHARS) : source;
  if (/<a\s/i.test(scan)) {
    ANCHOR_RE.lastIndex = 0;
    for (let match = ANCHOR_RE.exec(scan); match; match = ANCHOR_RE.exec(scan)) {
      const [whole, , rawHref, inner] = match;
      const href = decodeHtmlEntities(rawHref.trim());
      const url = parseHttpUrl(href);
      if (!url) continue; // http(s) 아님(mailto · javascript 등) — 글자 그대로 남긴다.
      pushText(source.slice(cursor, match.index));
      const canonical = canonicalAirbnbImageUrl(href);
      if (canonical && isSignedAirbnbImageUrl(canonical)) {
        out.push({ type: "image", url: canonical, index: imageIndex++, signedHref: href, expiresAt: signedImageExpiresAt(href) });
      } else if (canonical) out.push({ type: "image", url: canonical, index: imageIndex++ });
      else {
        const label = linkLabel(inner, url);
        out.push({ type: "link", href: url.toString(), label, host: url.host, showHost: needsHost(label, url.host) });
      }
      cursor = match.index + whole.length;
    }
  }
  pushText(source.slice(cursor));

  // 사진 · 링크와 맞닿은 줄바꿈 정리 · 빈 글 조각 버리기(글 안쪽 줄바꿈 · 꺾쇠는 그대로).
  // 사진은 덩어리(블록)라 맞닿은 글의 앞뒤 공백 · 줄바꿈만 정리한다. 링크는 글 안(인라인)이라 그대로.
  if (!out.some((segment) => segment.type === "image")) return out;
  const cleaned: MessageSegment[] = [];
  out.forEach((segment, i) => {
    if (segment.type !== "text") {
      cleaned.push(segment);
      return;
    }
    let text = segment.text;
    if (out[i - 1]?.type === "image") text = text.replace(/^\s+/, "");
    if (out[i + 1]?.type === "image") text = text.replace(/\s+$/, "");
    if (text.trim()) cleaned.push({ type: "text", text });
  });
  return cleaned;
}

export function messageImages(body: string | null | undefined): Array<Extract<MessageSegment, { type: "image" }>> {
  return parseMessageBody(body).filter((segment): segment is Extract<MessageSegment, { type: "image" }> => segment.type === "image");
}

/** 본문에 Airbnb 사진 앵커가 있을 수 있나(빠른 거르기 — DB 트리거의 like 와 같은 조건). */
export function mayContainAirbnbImage(body: string | null | undefined): boolean {
  return typeof body === "string" && body.includes(`${AIRBNB_IMAGE_HOST}/im/pictures`);
}

/**
 * 번역에 보낼 글 — 글 + 링크 글(사진 · 링크 주소는 빼고). 없으면 빈 글.
 */
export function messageTextForTranslation(body: string | null | undefined): string {
  // 링크 글은 문장 안에 그대로(문장을 끊지 않게), 사진 자리만 줄바꿈. 주소는 보내지 않는다.
  let out = "";
  for (const segment of parseMessageBody(body)) {
    if (segment.type === "image") out += "\n";
    else if (segment.type === "link") out += segment.label;
    else out += segment.text;
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * 글로만 보여 줄 자리(목록 미리 보기 · 고른 말 · 업무 미리 채움) — 글 조각 + 링크 글. 사진은 세기만.
 * 사진만 있는 말이면 `text` 가 빈 글이고 `imageCount > 0` — 화면이 「사진」 글자를 쓴다.
 */
export function messagePlainText(body: string | null | undefined): { text: string; imageCount: number } {
  let imageCount = 0;
  let text = "";
  for (const segment of parseMessageBody(body)) {
    if (segment.type === "image") {
      imageCount += 1;
      text += " ";
    } else if (segment.type === "link") text += segment.label;
    else text += segment.text;
  }
  return { text: text.trim(), imageCount };
}
