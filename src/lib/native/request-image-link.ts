const PREFIXES = ["/api/request-images/", "/api/announcement-images/"];

/**
 * 같은 출처의 `/api/request-images/…` · `/api/announcement-images/…`(2026-12-08) 링크인가 —
 * 앱 WebView 가 이걸 그대로 열면 Supabase 로 리다이렉트되어 시스템 브라우저로 튕긴다. 두 라우트 모두 `?as=json` 을 받는다.
 */
export function isRequestImageLink(url: URL, currentOrigin: string): boolean {
  return url.origin === currentOrigin && PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

/** 서명 주소를 JSON 으로 받는 요청 주소(`?as=json`). */
export function requestImageJsonHref(url: URL): string {
  return `${url.pathname}?as=json`;
}

/** 서버가 준 서명 주소가 우리 Supabase 호스트의 https 주소인가 — 환경값이 없으면 거절. */
export function isTrustedSignedImageUrl(candidate: unknown, supabaseUrl: string | undefined): candidate is string {
  if (typeof candidate !== "string" || !supabaseUrl) return false;
  try {
    const u = new URL(candidate);
    return u.protocol === "https:" && u.host === new URL(supabaseUrl).host;
  } catch {
    return false;
  }
}
