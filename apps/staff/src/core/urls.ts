// 주소 판정 — 앱 안 웹 화면에 무엇을 열고 무엇을 밖으로 보낼지. 순수 함수(React Native 없음).
// Hermes 의 URL 은 구현이 덜 되어 있어 직접 나눈다. 사용자 정보(`user@host`)가 든 주소는 받지 않는다.

import { STAFF_APP_CAPTCHA_PATH } from './contract';

export type HttpUrl = { origin: string; path: string; search: string };

const HTTP_RE = /^(https?):\/\/([^/?#\\@\s]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;
const HOST_RE = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/;

export function parseHttpUrl(url: unknown): HttpUrl | null {
  if (typeof url !== 'string' || url.length > 8192) return null;
  const match = HTTP_RE.exec(url.trim());
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  let host = match[2].toLowerCase();
  const hostMatch = HOST_RE.exec(host);
  if (!hostMatch) return null;
  const port = hostMatch[1];
  if (port && ((scheme === 'https' && port === '443') || (scheme === 'http' && port === '80'))) {
    host = host.slice(0, -(port.length + 1));
  }
  return { origin: `${scheme}://${host}`, path: match[3] ?? '/', search: match[4] ?? '' };
}

/** 설정값(서버 주소)을 출처로. 경로가 붙어 있어도 출처만 쓴다. */
export function originOf(url: unknown): string | null {
  return parseHttpUrl(url)?.origin ?? null;
}

/**
 * 경로를 비교할 수 있는 한 모양으로 — 서버(Next)와 브라우저가 같은 화면으로 보는 `%6C` · `//` · `/./` · `\\` · 끝 `/` 를 편다.
 * 풀 수 없는 글자가 있으면 null.
 */
export function normalizePath(path: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  const out: string[] = [];
  for (const part of decoded.split(/[/\\]+/)) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return `/${out.join('/')}`;
}

function within(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}/`);
}

export const HANDOFF_PATH = '/auth/app-session';
const LOGIN_PATH = '/auth/login';
export const SIGN_OUT_PATH = '/auth/sign-out';
/** PC 화면 — 직원 앱과 섞지 않는다(대시보드 · 모바일 분리). */
const DESKTOP_PATHS = ['/admin', '/ops'];

export type Navigation =
  /** 우리 서버의 화면 — 앱 안에서 연다. */
  | { kind: 'app'; path: string; search: string }
  /** 우리 서버의 로그인 · 로그아웃 주소 — 「들어온 뒤」라면 앱도 로그아웃한다. */
  | { kind: 'login'; signOut: boolean }
  | { kind: 'handoff' }
  /** 우리 서버의 PC 화면 — 앱 안에서 열지 않는다. */
  | { kind: 'desktop' }
  /** 페이지가 만든 파일(blob) — 앱에서는 아직 열 수 없다. */
  | { kind: 'file' }
  /** 빈 문서 같은 브라우저 안쪽 주소. */
  | { kind: 'internal' }
  /** 바깥 주소 — 시스템 브라우저 · 전화 · 메일 앱으로. */
  | { kind: 'external'; url: string }
  | { kind: 'blocked' };

export function classifyNavigation(url: unknown, origin: string): Navigation {
  if (typeof url !== 'string') return { kind: 'blocked' };
  const trimmed = url.trim();
  if (trimmed === 'about:blank' || trimmed === 'about:srcdoc') return { kind: 'internal' };
  if (/^blob:/i.test(trimmed)) return { kind: 'file' };
  if (/^(mailto|tel|sms):/i.test(trimmed)) return { kind: 'external', url: trimmed };
  const parsed = parseHttpUrl(trimmed);
  if (!parsed) return { kind: 'blocked' };
  if (parsed.origin !== origin) return { kind: 'external', url: trimmed };
  const path = normalizePath(parsed.path);
  if (!path) return { kind: 'blocked' };
  if (path === HANDOFF_PATH) return { kind: 'handoff' };
  if (path === SIGN_OUT_PATH) return { kind: 'login', signOut: true };
  if (within(path, LOGIN_PATH)) return { kind: 'login', signOut: false };
  if (DESKTOP_PATHS.some((base) => within(path, base))) return { kind: 'desktop' };
  return { kind: 'app', path, search: parsed.search };
}

/** 신호를 보낸 화면이 우리 서버인가(웹 화면 → 앱 메시지의 보낸 곳 확인). */
export function isOwnOrigin(url: unknown, origin: string): boolean {
  return parseHttpUrl(url)?.origin === origin;
}

/** 우리 서버의 바로 그 경로인가. */
export function isOwnPath(url: unknown, origin: string, path: string): boolean {
  const parsed = parseHttpUrl(url);
  return parsed?.origin === origin && parsed.path === path;
}

/**
 * 보안 문자 신호를 받아도 되는가. 보낸 곳은 **출처만** 본다 — Android 는 신호에 경로 없이 출처만 준다.
 * 지금 화면이 보안 문자 화면인지는 앱이 기억한 주소(`pageUrl` — 마지막으로 열린 맨 위 문서)로 본다.
 */
export function captchaSignalAllowed(messageUrl: unknown, pageUrl: unknown, origin: string): boolean {
  return isOwnOrigin(messageUrl, origin) && isOwnPath(pageUrl, origin, STAFF_APP_CAPTCHA_PATH);
}

/** 서버가 준 경로(`/mobile/...`)를 우리 서버 주소로. 경로가 아니면 null — 서버 값이라도 바깥 주소로는 못 간다. */
export function appUrl(origin: string, href: string): string | null {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  return `${origin}${href}`;
}

export function withQuery(url: string, params: Record<string, string>): string {
  const query = Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  if (!query) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

function pathOfHref(href: string): string {
  const cut = href.search(/[?#]/);
  return cut === -1 ? href : href.slice(0, cut);
}

/**
 * 지금 경로에 불을 켤 항목 — 가장 길게 맞는 주소. `/mobile`(홈)은 정확히 같을 때만.
 * 맞는 것이 없으면 null(호출한 쪽이 그 화면을 연 항목을 쓴다).
 */
export function activeIdForPath(path: string, items: readonly { id: string; href: string }[]): string | null {
  let best: { id: string; length: number } | null = null;
  for (const item of items) {
    const base = pathOfHref(item.href);
    const matches = path === base || (base !== '/mobile' && base !== '/' && path.startsWith(`${base}/`));
    if (matches && (!best || base.length > best.length)) best = { id: item.id, length: base.length };
  }
  return best?.id ?? null;
}
