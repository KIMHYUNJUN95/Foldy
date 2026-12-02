// Slack OAuth 라우트 둘(install · callback)이 같이 쓰는 권한 확인 · 돌아갈 주소 · 쿠키.
import "server-only";

import { NextResponse } from "next/server";

import { getAdminSessionForApi } from "@/lib/admin-session";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import {
  SLACK_OAUTH_COOKIE,
  SLACK_OAUTH_COOKIE_PATH,
  SLACK_OAUTH_STATE_TTL_MS,
  slackSettingsRedirect,
  type SlackOAuthConfig,
} from "@/lib/slack/oauth";

/** integrations.manage 를 가진 회사 관리자 세션만. 아니면 null. */
export async function slackManagerSession(): Promise<AppSession | null> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok || !hasOrganizationContext(auth.session)) return null;
  return auth.session.capabilities.includes("integrations.manage") ? auth.session : null;
}

function cookieSecure(config: SlackOAuthConfig | null): boolean {
  return config ? new URL(config.redirectUri).protocol === "https:" : true;
}

/** 설정 화면으로 돌려보내며 state 쿠키는 항상 지운다. code 는 짧은 결과 코드만. */
export function redirectToSettings(config: SlackOAuthConfig | null, code: string, requestUrl: string): NextResponse {
  const response = NextResponse.redirect(slackSettingsRedirect(config, code, new URL(requestUrl).origin), 303);
  response.cookies.set(SLACK_OAUTH_COOKIE, "", { httpOnly: true, secure: cookieSecure(config), sameSite: "lax", path: SLACK_OAUTH_COOKIE_PATH, maxAge: 0 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function setStateCookie(response: NextResponse, config: SlackOAuthConfig, state: string) {
  response.cookies.set(SLACK_OAUTH_COOKIE, state, {
    httpOnly: true,
    secure: cookieSecure(config),
    sameSite: "lax", // Slack 에서 돌아오는 최상위 GET 에 실려야 한다
    path: SLACK_OAUTH_COOKIE_PATH,
    maxAge: Math.floor(SLACK_OAUTH_STATE_TTL_MS / 1000),
  });
  response.headers.set("Cache-Control", "no-store");
}
