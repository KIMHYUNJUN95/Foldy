// Slack 앱 설치 시작 — 회사 관리자(integrations.manage)만. state(HMAC · 회사 · 사용자 · 10분)를 쿠키에도 두고 Slack 으로 보낸다.
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」.
import { NextResponse } from "next/server";

import { createSlackOAuthState, getSlackOAuthConfig, slackAuthorizeUrl } from "@/lib/slack/oauth";

import { redirectToSettings, setStateCookie, slackManagerSession } from "../shared";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const config = getSlackOAuthConfig();
  const session = await slackManagerSession();
  if (!session) return redirectToSettings(config, "forbidden", request.url);
  if (!config) return redirectToSettings(null, "oauth_off", request.url);
  const state = createSlackOAuthState(config, session.organization.id, session.user.id);
  const response = NextResponse.redirect(slackAuthorizeUrl(config, state), 303);
  setStateCookie(response, config, state);
  return response;
}
