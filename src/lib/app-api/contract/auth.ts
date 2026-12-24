// 로그인 · 로그아웃 · 회사 바꾸기 요청과 응답 모양. 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).
import type { AppApiError } from "./errors";
import { looksLikeJwt } from "./headers";

/** 토큰을 받는 상태 — 웹 로그인 갈래와 1:1(docs/planning/23a §4-1). */
export type AppLoginTokenStatus = "ready" | "needs_profile" | "needs_membership";

export type AppSessionTokens = {
  accessToken: string;
  refreshToken: string;
  /** 접근 토큰 만료(초 단위 유닉스 시각). */
  expiresAt: number | null;
};

export type AppLoginSuccess = {
  ok: true;
  status: AppLoginTokenStatus;
  /** 앱이 API 에 쓰는 세션. Keychain · Keystore 에만 둔다. */
  app: AppSessionTokens;
  /**
   * 앱 안의 웹 화면용 세션 — `/auth/app-session` 에 한 번 넘기고 지운다. 앱 세션과 따로 갱신된다.
   * **넘기기 전까지는 앱이 갱신한다**: 넘길 때 접근 토큰이 끝났거나 곧 끝나면(`expiresAt`) 앱이 이 갱신 토큰으로 새 쌍을 받아
   * 그 새 쌍을 넘긴다. 넘긴 뒤에는 웹 화면의 쿠키 세션이 스스로 갱신한다.
   */
  web: AppSessionTokens;
  /** 로그인 뒤 웹 화면이 열 주소. 가입이 안 끝났으면 가입 화면. */
  webPath: "/mobile" | "/onboarding";
};

export type AppLoginResponse = AppLoginSuccess | AppApiError;

export type AppPasswordLoginRequest = { email: string; password: string; captchaToken: string | null };

type Parsed<T> = { ok: true; value: T } | { ok: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MAX_EMAIL = 320;
const MAX_PASSWORD = 1024;
const MAX_TOKEN = 4096;

export function parsePasswordLoginRequest(body: unknown): Parsed<AppPasswordLoginRequest> {
  if (!isRecord(body)) return { ok: false };
  const { email, password, captchaToken } = body;
  if (typeof email !== "string" || typeof password !== "string") return { ok: false };
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || normalizedEmail.length > MAX_EMAIL || !normalizedEmail.includes("@")) return { ok: false };
  if (!password || password.length > MAX_PASSWORD) return { ok: false };
  if (captchaToken !== undefined && captchaToken !== null && typeof captchaToken !== "string") return { ok: false };
  const captcha = typeof captchaToken === "string" ? captchaToken.trim() : "";
  if (captcha.length > MAX_TOKEN) return { ok: false };
  return { ok: true, value: { email: normalizedEmail, password, captchaToken: captcha || null } };
}

/**
 * 앱 Google 로그인 — `POST /api/app/v1/auth/google`(docs/planning/23a §4-2). 응답은 비밀번호 로그인과 같은 `AppLoginResponse`.
 * `nonce` 는 앱이 만든 **원본**이다: 앱은 그 SHA-256(소문자 16진수)을 Google 에 넘기고, 서버에는 원본을 보낸다 —
 * 인증 서버가 원본을 다시 해시해 id 토큰 안의 값과 맞춰 본다(가로챈 토큰 재사용 막기).
 */
export type AppGoogleLoginRequest = { idToken: string; nonce: string };

/** Google id 토큰은 보통 1~1.5KB 다. */
export const GOOGLE_ID_TOKEN_MAX_LENGTH = 4096;
/** 원본 nonce: URL-safe 글자(영문 · 숫자 · `-` · `_`) 32~128자. */
export const GOOGLE_NONCE_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function parseGoogleLoginRequest(body: unknown): Parsed<AppGoogleLoginRequest> {
  if (!isRecord(body)) return { ok: false };
  const { idToken, nonce } = body;
  if (!looksLikeJwt(idToken) || idToken.length > GOOGLE_ID_TOKEN_MAX_LENGTH) return { ok: false };
  if (typeof nonce !== "string" || !GOOGLE_NONCE_RE.test(nonce)) return { ok: false };
  return { ok: true, value: { idToken, nonce } };
}

export type AppLogoutRequest = { webAccessToken: string | null };

/** 몸통이 없어도 된다(앱 세션만 닫기). 있으면 모양이 맞아야 한다. */
export function parseLogoutRequest(body: unknown): Parsed<AppLogoutRequest> {
  if (body === undefined || body === null) return { ok: true, value: { webAccessToken: null } };
  if (!isRecord(body)) return { ok: false };
  const { webAccessToken } = body;
  if (webAccessToken === undefined || webAccessToken === null) return { ok: true, value: { webAccessToken: null } };
  if (!looksLikeJwt(webAccessToken)) return { ok: false };
  return { ok: true, value: { webAccessToken } };
}

export type AppLogoutResponse = { ok: true } | AppApiError;

export type AppSwitchOrganizationRequest = { organizationId: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSwitchOrganizationRequest(body: unknown): Parsed<AppSwitchOrganizationRequest> {
  if (!isRecord(body)) return { ok: false };
  const { organizationId } = body;
  if (typeof organizationId !== "string" || !UUID_RE.test(organizationId.trim())) return { ok: false };
  return { ok: true, value: { organizationId: organizationId.trim().toLowerCase() } };
}

/** 바꾼 뒤 앱은 실시간 구독 해제 → 캐시 비우기 → `/me` 다시 읽기 순서를 지킨다(23a §5). */
export type AppSwitchOrganizationResponse = { ok: true; organizationId: string } | AppApiError;
