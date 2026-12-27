// 손님 메시지 본문 → 조각(글 · 사진 · 링크). 웹(src/lib/guest-messages/message-body.ts)의 규칙을 옮겼다. 순수 로직.
// 진짜 `<a href="http(s)://…">…</a>` 만 조각으로 바꾸고 나머지 꺾쇠 글(`<truncated>` 등)은 글자 그대로 둔다.
// 화면은 조각을 네이티브 요소로 그린다 — HTML 을 그대로 그리는 일은 없다.
// 웹과 다른 점 ①: 링크 글이 실제 주소 하나뿐일 때만 실제 주소를 숨긴다(`needsHost`) — 웹은 일부만 같아도 숨긴다. 글자 차례를 뒤집는 문자도 뺀다.
// 웹과 다른 점 ②: Hermes 의 URL 이 덜 되어 있어 `core/urls.ts` 의 `parseHttpUrl` 로 나눈다(링크 주소는 본문에 적힌 그대로).
import { parseHttpUrl } from '../core/urls';

export type MessageSegment =
  | { type: 'text'; text: string }
  /** `url` = 정본 주소(쿼리 없음) — 응답의 `images[].sourceUrl` 과 같은 열쇠. */
  | { type: 'image'; url: string; index: number }
  | { type: 'link'; href: string; label: string; host: string; showHost: boolean };

const AIRBNB_IMAGE_ORIGIN = 'https://a0.muscache.com';
const AIRBNB_IMAGE_PATHS = ['/im/pictures-signed/', '/im/pictures/'] as const;

const ANCHOR_RE = /<a\s[^<>]{0,2000}?\bhref\s*=\s*(["'])([^"'<>]{0,4096})\1[^<>]{0,2000}>((?:[^<]|<img\s[^<>]{0,8192}>){0,4096})<\/a\s*>/gi;
const MAX_PARSE_CHARS = 100_000;
const TAG_RE = /<[^<>]*>/g;

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower];
    const code = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : lower.startsWith('#') ? Number.parseInt(lower.slice(1), 10) : NaN;
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function canonicalImageUrl(url: { origin: string; path: string }): string | null {
  if (url.origin !== AIRBNB_IMAGE_ORIGIN) return null;
  if (!AIRBNB_IMAGE_PATHS.some((prefix) => url.path.startsWith(prefix))) return null;
  if (url.path.includes('..')) return null;
  return `${AIRBNB_IMAGE_ORIGIN}${url.path}`;
}

/**
 * 글자 차례를 억지로 뒤집는 문자 — 남기면 뒤에 붙는 실제 주소까지 거꾸로 보인다. 아랍어 · 히브리어는 이것 없이도 제 방향으로 보이고,
 * 방향 표시(U+200E · 200F · 061C)와 이모지를 잇는 문자(U+200D)는 남긴다.
 */
const FLIP_RE = /[\u202a-\u202e\u2066-\u2069]/g;

function linkLabel(inner: string, host: string): string {
  const text = decodeHtmlEntities(inner.replace(TAG_RE, '')).replace(FLIP_RE, '').replace(/\s+/g, ' ').trim();
  if (!text || /^https?:\/\//i.test(text) || text.length > 200) return host;
  return text;
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');

/**
 * 호스트를 같이 보여야 하나(가는 곳을 속이지 못하게). 글이 실제 주소 하나뿐일 때만 숨긴다(`www.` · 끝 `/` 는 달라도 된다).
 * 다른 말이 한 글자라도 섞이면 보인다.
 */
function needsHost(label: string, host: string): boolean {
  return bareHost(label.replace(/\/$/, '')) !== bareHost(host);
}

export function parseMessageBody(body: string | null | undefined): MessageSegment[] {
  const source = typeof body === 'string' ? body : '';
  if (!source) return [];
  const out: MessageSegment[] = [];
  let cursor = 0;
  let imageIndex = 0;
  const pushText = (raw: string) => {
    const text = raw.replace(FLIP_RE, '');
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.type === 'text') last.text += text;
    else out.push({ type: 'text', text });
  };
  const scan = source.length > MAX_PARSE_CHARS ? source.slice(0, MAX_PARSE_CHARS) : source;
  if (/<a\s/i.test(scan)) {
    ANCHOR_RE.lastIndex = 0;
    for (let match = ANCHOR_RE.exec(scan); match; match = ANCHOR_RE.exec(scan)) {
      const [whole, , rawHref, inner] = match;
      const href = decodeHtmlEntities(rawHref.trim());
      const url = parseHttpUrl(href);
      if (!url) continue; // http(s) 가 아니거나 사용자 정보가 든 주소 — 글자 그대로 둔다.
      pushText(source.slice(cursor, match.index));
      const canonical = canonicalImageUrl(url);
      if (canonical) out.push({ type: 'image', url: canonical, index: imageIndex++ });
      else {
        const host = url.origin.replace(/^https?:\/\//, '');
        const label = linkLabel(inner, host);
        out.push({ type: 'link', href, label, host, showHost: needsHost(label, host) });
      }
      cursor = match.index + whole.length;
    }
  }
  pushText(source.slice(cursor));

  // 사진은 덩어리라 맞닿은 글의 앞뒤 공백 · 줄바꿈만 정리하고, 공백만 남은 글은 버린다. 링크는 글 안이라 그대로.
  if (!out.some((segment) => segment.type === 'image')) return out;
  const cleaned: MessageSegment[] = [];
  out.forEach((segment, i) => {
    if (segment.type !== 'text') {
      cleaned.push(segment);
      return;
    }
    let text = segment.text;
    if (out[i - 1]?.type === 'image') text = text.replace(/^\s+/, '');
    if (out[i + 1]?.type === 'image') text = text.replace(/\s+$/, '');
    if (text.trim()) cleaned.push({ type: 'text', text });
  });
  return cleaned;
}

/** 글로만 보여 줄 자리(목록 한 줄) — 글 + 링크 글. 사진은 세기만. */
export function messagePlainText(body: string | null | undefined): { text: string; imageCount: number } {
  let imageCount = 0;
  let text = '';
  for (const segment of parseMessageBody(body)) {
    if (segment.type === 'image') {
      imageCount += 1;
      text += ' ';
    } else if (segment.type === 'link') text += segment.label;
    else text += segment.text;
  }
  return { text: text.trim(), imageCount };
}
