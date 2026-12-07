// Slack 앱 설치 돌아오기 — 권한 다시 확인 → state(쿠키 · 서명 · 만료 · 회사 · 사용자) → code 교환 → 토큰은 Vault, 연결 줄 저장.
// 돌려보내는 주소에는 짧은 결과 코드만(토큰 · Slack 원문 오류 없음). 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」.
import type { NextRequest } from "next/server";

import { logActivityAfterResponse } from "@/lib/activity-log";
import { completeSlackInstall } from "@/lib/slack/integration";
import { SLACK_OAUTH_COOKIE, exchangeSlackCode, getSlackOAuthConfig, verifySlackOAuthState } from "@/lib/slack/oauth";

import { redirectToSettings, slackManagerSession } from "../shared";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const config = getSlackOAuthConfig();
  if (!config) return redirectToSettings(null, "oauth_off", request.url);
  const session = await slackManagerSession();
  if (!session) return redirectToSettings(config, "forbidden", request.url);

  const params = request.nextUrl.searchParams;
  const verified = verifySlackOAuthState(config, params.get("state"), request.cookies.get(SLACK_OAUTH_COOKIE)?.value, {
    organizationId: session.organization.id,
    userId: session.user.id,
  });
  if (!verified.ok) return redirectToSettings(config, verified.error, request.url);
  if (params.get("error")) return redirectToSettings(config, "denied", request.url);
  const code = params.get("code");
  if (!code || code.length > 500) return redirectToSettings(config, "exchange_failed", request.url);

  const exchanged = await exchangeSlackCode(config, code);
  if (!exchanged.ok) {
    console.warn("[slack] oauth exchange failed", { error: exchanged.error });
    return redirectToSettings(config, exchanged.error === "enterprise_unsupported" ? "enterprise_unsupported" : "exchange_failed", request.url);
  }
  const saved = await completeSlackInstall(session.organization.id, session.user.id, exchanged.install);
  // 활동 로그(docs/product/57) — 워크스페이스 이름 · 결과 코드만(토큰 · code 없음).
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "integrations",
    action: "integration.slack_connect",
    targetType: "slack_integration",
    targetLabel: exchanged.install.teamName,
    result: saved.ok ? "succeeded" : "failed",
    errorCode: saved.ok ? null : saved.error,
    metadata: { provider: "slack" },
  });
  return redirectToSettings(config, saved.ok ? "connected" : saved.error, request.url);
}
