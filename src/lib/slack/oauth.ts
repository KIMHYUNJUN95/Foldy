// Slack OAuth(앱 설치 → 봇 토큰) 서버 도우미. 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나) OAuth」.
//
//   * env: SLACK_CLIENT_ID · SLACK_CLIENT_SECRET · SLACK_OAUTH_REDIRECT_URI(필수), SLACK_STATE_SECRET(없으면 client secret).
//     하나라도 없으면 OAuth 꺼짐(null). redirect_uri 는 env 에서만 — 요청 Host 를 쓰지 않는다.
//   * state = base64url(JSON{o: 회사, u: 사용자, n: 난수, e: 만료 ms}) + "." + base64url(HMAC-SHA256).
//     같은 값을 httpOnly 쿠키에도 둔다 — 콜백에서 서명 · 만료 · 회사 · 사용자 · 쿠키 일치를 모두 본다.
//   * 돌려주는 오류는 짧은 코드만. 토큰 · client secret 은 로그 · 결과에 넣지 않는다.

import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { callSlackApi } from "@/lib/slack/web-api";

type Env = Record<string, string | undefined>;

export const SLACK_BOT_SCOPES = [
  "chat:write",
  "chat:write.public",
  "channels:read",
  "groups:read",
  "channels:manage",
  "groups:write",
] as const;

export const SLACK_OAUTH_COOKIE = "foldy_slack_oauth";
export const SLACK_OAUTH_COOKIE_PATH = "/api/integrations/slack";
export const SLACK_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
/**
 * OAuth install · callback 이 돌아갈 화면 — **이 상수 하나**만 쓴다. 연결 화면(/admin/settings/integrations)은 아직 없어서
 * 지금 Slack 받는 곳을 다루는 자동화 관제실로 보낸다(`?slack=<코드>` 는 그대로). 연결 화면을 만드는 단계에서 여기만 바꾼다.
 * 관제실 문(`ops_admin.access`)이 없는 사람은 그 화면이 /admin 으로 돌려보낸다.
 */
export const SLACK_SETTINGS_PATH = "/admin/ops/automation";

export type SlackOAuthConfig = { clientId: string; clientSecret: string; stateSecret: string; redirectUri: string };

export type SlackStateError = "state_invalid" | "state_expired" | "state_org" | "state_user" | "state_cookie";

export function getSlackOAuthConfig(env: Env = process.env): SlackOAuthConfig | null {
  const clientId = env.SLACK_CLIENT_ID?.trim();
  const clientSecret = env.SLACK_CLIENT_SECRET?.trim();
  const redirectUri = env.SLACK_OAUTH_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  try {
    const url = new URL(redirectUri);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
  } catch {
    return null;
  }
  const stateSecret = env.SLACK_STATE_SECRET?.trim() || clientSecret;
  return { clientId, clientSecret, stateSecret, redirectUri };
}

const b64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSlackOAuthState(
  config: SlackOAuthConfig,
  organizationId: string,
  userId: string,
  now: number = Date.now(),
): string {
  const payload = b64url(JSON.stringify({ o: organizationId, u: userId, n: randomBytes(16).toString("base64url"), e: now + SLACK_OAUTH_STATE_TTL_MS }));
  return `${payload}.${sign(payload, config.stateSecret)}`;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 콜백에서 state 확인. 순서: 쿠키 → 서명 → 모양 → 만료 → 회사 → 사용자. */
export function verifySlackOAuthState(
  config: SlackOAuthConfig,
  state: string | null | undefined,
  cookieState: string | null | undefined,
  expected: { organizationId: string; userId: string },
  now: number = Date.now(),
): { ok: true } | { ok: false; error: SlackStateError } {
  if (!state || state.length > 1024) return { ok: false, error: "state_invalid" };
  if (!cookieState || !safeEqual(state, cookieState)) return { ok: false, error: "state_cookie" };
  const dot = state.indexOf(".");
  if (dot <= 0 || dot !== state.lastIndexOf(".")) return { ok: false, error: "state_invalid" };
  const payload = state.slice(0, dot);
  const signature = state.slice(dot + 1);
  if (!safeEqual(signature, sign(payload, config.stateSecret))) return { ok: false, error: "state_invalid" };
  let parsed: { o?: unknown; u?: unknown; n?: unknown; e?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "state_invalid" };
  }
  if (typeof parsed.o !== "string" || typeof parsed.u !== "string" || typeof parsed.n !== "string" || typeof parsed.e !== "number") {
    return { ok: false, error: "state_invalid" };
  }
  if (now > parsed.e) return { ok: false, error: "state_expired" };
  if (parsed.o !== expected.organizationId) return { ok: false, error: "state_org" };
  if (parsed.u !== expected.userId) return { ok: false, error: "state_user" };
  return { ok: true };
}

export function slackAuthorizeUrl(config: SlackOAuthConfig, state: string): string {
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("scope", SLACK_BOT_SCOPES.join(","));
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

/** 설정 화면으로 돌아갈 주소 — env redirect URI 의 origin 만 쓴다(Host 머리글 안 믿음). */
export function slackSettingsRedirect(config: SlackOAuthConfig | null, code: string, fallbackOrigin: string): string {
  const origin = config ? new URL(config.redirectUri).origin : fallbackOrigin;
  const url = new URL(SLACK_SETTINGS_PATH, origin);
  url.searchParams.set("slack", code);
  return url.toString();
}

export type SlackInstall = {
  token: string;
  teamId: string;
  teamName: string | null;
  botUserId: string | null;
  scopes: string[];
};

/** code → 봇 토큰. 실패는 짧은 코드(oauth_<slack error> 아님 — Slack 코드 그대로 · 표 거친 값). */
export async function exchangeSlackCode(config: SlackOAuthConfig, code: string): Promise<{ ok: true; install: SlackInstall } | { ok: false; error: string }> {
  const result = await callSlackApi<{
    access_token?: string;
    token_type?: string;
    scope?: string;
    bot_user_id?: string;
    team?: { id?: string; name?: string } | null;
    is_enterprise_install?: boolean;
  }>("oauth.v2.access", {
    params: { client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: config.redirectUri },
  });
  if (!result.ok) return { ok: false, error: result.error };
  const data = result.data;
  if (data.is_enterprise_install) return { ok: false, error: "enterprise_unsupported" };
  const teamId = data.team?.id;
  if (!data.access_token || data.token_type !== "bot" || !teamId || !/^[A-Z0-9]{1,32}$/.test(teamId)) {
    return { ok: false, error: "bad_install" };
  }
  return {
    ok: true,
    install: {
      token: data.access_token,
      teamId,
      teamName: typeof data.team?.name === "string" ? data.team.name.slice(0, 200) : null,
      botUserId: typeof data.bot_user_id === "string" ? data.bot_user_id : null,
      scopes: (data.scope ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    },
  };
}

/** 토큰 무효화(연결 끊기 · 워크스페이스 바꿈). 실패해도 진행 — 코드만 돌려준다. */
export async function revokeSlackToken(token: string): Promise<{ ok: boolean; error?: string }> {
  const result = await callSlackApi("auth.revoke", { token });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
