import { cookies } from "next/headers";
import type { NextRequest } from "next/server";

import { authenticateAppToken } from "@/lib/app-api/auth";
import { APP_WEB_SESSION_HEADER, APP_WEB_SESSION_MAX_LENGTH, parseAppWebSessionHeader } from "@/lib/app-api/contract/headers";
import { forgetTrustedDevice } from "@/lib/attendance-trusted-device";
import { forgetDevicePushSubscription } from "@/lib/push-subscription-device";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { SUPPORT_MODE_COOKIE, isForeignOrigin } from "@/lib/support-mode";

export const dynamic = "force-dynamic";

/**
 * 앱 안 웹 화면의 로그인 넘기기(planning/23a §4-4). 앱이 웹 화면의 **첫 요청**에만 전용 헤더 `X-Foldy-Web-Session` 으로
 * 웹 화면용 토큰을 싣고 이 주소를 연다. 확인되면 평소 Supabase 쿠키를 심고 **빈 화면(200)** 을 준다 — 넘기기(3xx)가 아니다
 * (iOS 가 헤더를 다음 주소에도 다시 싣는다). 그다음 `/mobile` 로 옮기는 건 앱이 한다.
 *
 * - 헤더 모양: `v1 <access_token> <refresh_token>`(빈칸 하나씩, `contract/headers.ts`). 주소 · 몸통 · 페이지 스크립트에 토큰을 두지 않는다.
 * - 다른 사이트의 링크 · 폼 · 이미지는 전용 헤더를 붙일 수 없다(CORS 허용 없음) → 헤더가 없으면 403. 남의 계정으로 로그인시키기 막기.
 * - **헤더가 읽히는 순간** 이전 로그인 · 지원 보기 쿠키를 지운다 — 그 뒤 403 · 503 이 나와도 이전 사람이 로그인된 채 남지 않는다.
 * - 사람이 바뀌면 이 기기의 푸시 구독 · 근태 기기 기억도 웹 로그아웃처럼 지운다. 같은 사람이 다시 넘기면 그대로 둔다.
 * - 엄격 확인: Auth 서버 사용자 확인 + 잠금 표. 확인을 못 하면 쿠키를 심지 않는다.
 * - 이 헤더와 토큰은 기록하지 않는다. 응답은 `no-store`.
 */
const PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "text/html; charset=utf-8",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "Content-Security-Policy": "default-src 'none'",
} as const;

const blank = (status: number) => new Response("<!doctype html><title></title>", { status, headers: PAGE_HEADERS });

const isAuthCookie = (name: string) => /^sb-.+-auth-token(?:\.\d+|-code-verifier)?$/.test(name);

type CookieStore = Awaited<ReturnType<typeof cookies>>;

function clearAuthCookies(cookieStore: CookieStore, withSupport: boolean): void {
  for (const { name } of cookieStore.getAll()) {
    if (isAuthCookie(name) || (withSupport && name === SUPPORT_MODE_COOKIE)) cookieStore.delete(name);
  }
}

/** 토큰이 **말하는** 주인(확인 전). 기기 기억을 둘지 정하는 데만 쓴다 — 로그인은 아래 엄격 확인이 정한다. */
function claimedUserId(accessToken: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: unknown };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

/**
 * 이전 로그인 쿠키의 주인이 이번에 넘어오는 사람과 다르면(또는 누구인지 못 읽으면) 이 기기의 푸시 구독 · 근태 기기 기억을 지운다.
 * 푸시 구독 지우기는 이전 세션이 살아 있어야 「내 줄」을 찾으므로 **쿠키를 지우기 전에** 부른다. 실패해도 넘기기는 막지 않는다.
 */
async function forgetPreviousPersonDevice(cookieStore: CookieStore, nextUserId: string | null): Promise<void> {
  if (!cookieStore.getAll().some(({ name }) => isAuthCookie(name))) return;
  try {
    const { data } = await (await getSupabaseServerClient()).auth.getClaims();
    const previousUserId = typeof data?.claims?.sub === "string" ? data.claims.sub : null;
    if (previousUserId && previousUserId === nextUserId) return;
  } catch {
    // 못 읽었으면 바뀐 것으로 본다.
  }
  for (const forget of [forgetDevicePushSubscription, forgetTrustedDevice]) {
    try {
      await forget();
    } catch {
      // 넘기기는 계속한다 — 아래에서 로그인 쿠키는 어차피 지워진다.
    }
  }
}

export async function GET(request: NextRequest) {
  const raw = request.headers.get(APP_WEB_SESSION_HEADER);
  if (!raw) return blank(403);
  if (isForeignOrigin(request.headers.get("origin"), request.nextUrl.origin)) return blank(403);
  if (request.headers.get("sec-fetch-site") === "cross-site") return blank(403);
  const tokens = raw.length <= APP_WEB_SESSION_MAX_LENGTH ? parseAppWebSessionHeader(raw) : null;
  if (!tokens) return blank(403);

  const cookieStore = await cookies();
  await forgetPreviousPersonDevice(cookieStore, claimedUserId(tokens.accessToken));
  clearAuthCookies(cookieStore, true);

  // 누구의 토큰인지 · 계정이 살아 있고 잠기지 않았는지 — 요청의 쿠키는 보지 않는다.
  const authenticated = await authenticateAppToken(
    new Request(request.url, { headers: { authorization: `Bearer ${tokens.accessToken}` } }),
    "strict",
  );
  if (!authenticated.ok) return blank(authenticated.response.status === 503 ? 503 : 403);

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.auth.setSession({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
    });
    if (error || data.user?.id !== authenticated.value.userId) {
      clearAuthCookies(cookieStore, false);
      return blank(403);
    }
  } catch (error) {
    clearAuthCookies(cookieStore, false);
    console.error("[app-session] failed", { name: error instanceof Error ? error.name : "unknown" });
    return blank(503);
  }
  return blank(200);
}
