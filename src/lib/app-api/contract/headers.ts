// 앱이 붙이는 전용 헤더 — 이름 · 모양 · 읽기. 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).

/** 앱 종류 · 버전. 예: `ios/1.2.3`. 활동 로그의 기기 칸에 같이 남는다. */
export const APP_CLIENT_HEADER = "x-foldy-client";

/** 앱 안의 웹 화면 첫 요청(`/auth/app-session`)에만 싣는 웹 화면용 세션. 주소 · 페이지 스크립트 · 기록에 넣지 않는다. */
export const APP_WEB_SESSION_HEADER = "x-foldy-web-session";

export type AppClientInfo = { platform: "ios" | "android"; version: string };

const CLIENT_RE = /^(ios|android)\/(\d{1,4}\.\d{1,4}\.\d{1,4})$/;

/** `ios/1.2.3` 모양만 받는다. 다른 글자가 하나라도 있으면 null(기록에 아무 글이나 들어가지 않게). */
export function parseAppClientHeader(value: string | null | undefined): AppClientInfo | null {
  if (typeof value !== "string") return null;
  const match = CLIENT_RE.exec(value);
  if (!match) return null;
  return { platform: match[1] as AppClientInfo["platform"], version: match[2] };
}

export function formatAppClientHeader(info: AppClientInfo): string {
  return `${info.platform}/${info.version}`;
}

const JWT_PART = "[A-Za-z0-9_-]+";
const JWT_RE = new RegExp(`^${JWT_PART}\\.${JWT_PART}\\.${JWT_PART}$`);
const REFRESH_RE = /^[A-Za-z0-9_-]{1,512}$/;
/** 헤더 전체 길이 한도 — 이보다 길면 읽지 않는다. */
export const APP_WEB_SESSION_MAX_LENGTH = 6000;

export function looksLikeJwt(value: unknown): value is string {
  return typeof value === "string" && value.length <= APP_WEB_SESSION_MAX_LENGTH && JWT_RE.test(value);
}

export type AppWebSessionTokens = { accessToken: string; refreshToken: string };

/**
 * 웹 화면용 세션 헤더 값: `v1 <access_token> <refresh_token>` (빈칸 하나씩). 접근 토큰은 JWT 세 토막, 갱신 토큰은
 * 영문 · 숫자 · `-` · `_` 만. 둘 다 그 글자만 쓰므로 따로 인코딩하지 않는다(길이를 늘리지 않으려고).
 */
export function encodeAppWebSessionHeader(tokens: AppWebSessionTokens): string {
  return `v1 ${tokens.accessToken} ${tokens.refreshToken}`;
}

export function parseAppWebSessionHeader(value: string | null | undefined): AppWebSessionTokens | null {
  if (typeof value !== "string" || value.length > APP_WEB_SESSION_MAX_LENGTH) return null;
  const parts = value.split(" ");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, accessToken, refreshToken] = parts;
  if (!JWT_RE.test(accessToken) || !REFRESH_RE.test(refreshToken)) return null;
  return { accessToken, refreshToken };
}

/** `Authorization: Bearer <jwt>` 만 받는다. 다른 방식 · 모양이면 null. */
export function parseBearerAuthorization(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length > APP_WEB_SESSION_MAX_LENGTH) return null;
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(value);
  if (!match || !JWT_RE.test(match[1])) return null;
  return match[1];
}
