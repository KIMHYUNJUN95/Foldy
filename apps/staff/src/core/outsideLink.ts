// 앱 밖 주소를 무엇으로 여나 — 앱 안 브라우저(SFSafariViewController · Custom Tabs)인가 OS 인가. 순수 함수(여는 일은 native/openOutside.ts).
import { parseHttpUrl } from './urls';

/**
 * 어디서 온 주소인가.
 * - `message` 손님이 보낸 글 — 웹 주소만 연다.
 * - `web` 우리 화면 안의 링크 — 전화 · 메일 · 문자도 연다.
 * - `device` 기기 브라우저에서 이어져야 하는 우리 주소(가입 · 비밀번호 찾기 · PC 화면)와 스토어 — 늘 OS 로.
 */
export type OutsideFrom = 'message' | 'web' | 'device';

/**
 * 그 회사의 앱 연결 파일을 Apple CDN 에서 확인한 국가 도메인만(2026-12-27). 아무 두 글자나 받으면 남이 산 `airbnb.○○` 도 기기 브라우저로 나간다.
 * 여기 없는 곳은 앱 안 브라우저로 열린다 — 못 여는 것은 아니다.
 */
const BOTH = 'com|jp|co\\.kr|co\\.uk|com\\.au|ca|fr|de|it|es|com\\.hk|com\\.sg|nl|com\\.br|co\\.in|co\\.id|com\\.my|com\\.ph|com\\.vn|co\\.nz|ch|at|be|se|dk|no|pl|pt|ie';
const GOOGLE_TLD = `(?:${BOTH}|co\\.jp|com\\.mx|co\\.th)`;
const AIRBNB_TLD = `(?:${BOTH}|mx|cn|com\\.tw)`;
const GOOGLE_RE = new RegExp(`^(?:www\\.)?google\\.${GOOGLE_TLD}$`);
/**
 * 휴대폰에 그 앱이 있으면 앱으로 열리는 편이 나은 곳. 앱 안 브라우저는 첫 주소를 앱으로 넘기지 않고, iOS 에서는 Safari 의 로그인도 쓰지 못한다.
 * 앱이 없으면 OS 가 기기 브라우저로 연다.
 */
const APP_HOST_RE = new RegExp(
  `^(?:maps\\.google\\.${GOOGLE_TLD}|maps\\.app\\.goo\\.gl|maps\\.apple(?:\\.com)?|(?:[a-z0-9-]+\\.)?airbnb\\.${AIRBNB_TLD}|abnb\\.me|(?:[a-z0-9-]+\\.)*booking\\.com|apps\\.apple\\.com|itunes\\.apple\\.com|play\\.google\\.com)$`,
);

function opensInApp(origin: string, path: string): boolean {
  const host = origin.replace(/^https?:\/\//, '');
  if (APP_HOST_RE.test(host)) return true;
  return (host === 'goo.gl' || GOOGLE_RE.test(host)) && /^\/maps(?:\/|$)/.test(path);
}

/** null 이면 열지 않는다. */
export function outsideWay(url: unknown, from: OutsideFrom): 'browser' | 'system' | null {
  if (typeof url !== 'string') return null;
  if (from === 'web' && /^(mailto|tel|sms):/i.test(url.trim())) return 'system';
  const parsed = parseHttpUrl(url);
  if (!parsed) return null;
  return from === 'device' || opensInApp(parsed.origin, parsed.path) ? 'system' : 'browser';
}

export const OPEN_AGAIN_MS = 1000;

/** 빠르게 두 번 누르면 Android 는 브라우저를 두 장 겹쳐 연다 — 잠깐은 한 번만. 닫힘을 기다리지 않아 막힌 채 남지 않는다. */
export function createOpenGate(): (now: number) => boolean {
  let last: number | null = null;
  return (now) => {
    if (last !== null && now >= last && now - last < OPEN_AGAIN_MS) return false;
    last = now;
    return true;
  };
}
