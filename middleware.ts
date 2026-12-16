import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { getDeviceSurfaceFromHeaders } from "@/lib/mobile-device";
import {
  defaultPathForSurface,
  isAdminSurfacePath,
  normalizeNextPathForSurface,
} from "@/lib/surface-routing";
import {
  SUPPORT_MODE_COOKIE,
  SUPPORT_MODE_METHOD_HEADER,
  SUPPORT_MODE_PATH_HEADER,
  checkPlatformAccess,
  createSupportViewDeduper,
  isPrefetchRequest,
  isSupportModeExemptPath,
  isSupportModeSecretPath,
  logSupportScreenView,
  isSupportModeWriteRequest,
  parseSupportModeCookie,
  supportScreenTarget,
} from "@/lib/support-mode";
import {
  createOperatorCache,
  getServicePauseState,
  isServicePauseExemptPath,
  servicePauseBlockKind,
  servicePauseRetryAfterSeconds,
} from "@/lib/service-pause/core";
import { SERVICE_PAUSE_ERROR, SERVICE_PAUSE_PATH } from "@/lib/service-pause/types";
import type { Database } from "@/types/database";

// `/ops` — 플랫폼 운영자 자리(0-G G1 빈 자리 · G5 운영 콘솔). 로그인한 사람만.
const authRoutePrefixes = ["/admin", "/mobile", "/account", "/ops"];
const supabaseCallbackParams = [
  "code",
  "error",
  "error_code",
  "error_description",
];

function isProtectedPath(pathname: string) {
  return authRoutePrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isAuthPage(pathname: string) {
  return pathname === "/auth/login" || pathname.startsWith("/auth/login/");
}

function isBlockedAuthState(request: NextRequest) {
  return request.nextUrl.searchParams.get("view") === "blocked";
}

/**
 * 비밀번호 재설정 링크는 recovery SESSION(인증된 상태)으로 /auth/login 에 도착하므로,
 * 새 비밀번호를 정하기 전에 사용자를 /onboarding 으로 보내면 안 된다.
 * 로그인 페이지가 이 상태를 그리므로 미들웨어도 통과시켜야 한다.
 */
function isPasswordRecoveryState(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return params.get("view") === "email" && params.get("mode") === "new_password";
}

function buildLoginRedirect(request: NextRequest) {
  const redirectUrl = request.nextUrl.clone();
  redirectUrl.pathname = "/auth/login";
  redirectUrl.search = "";
  redirectUrl.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return redirectUrl;
}

/**
 * 이 요청이 «엉뚱한 경로로 떨어진 Supabase 콜백» 인가.
 *
 * Supabase 가 OAuth/매직링크 결과를 잘못된 경로(사이트 루트 등)로 돌려보내는 경우를 `/auth/callback`
 * 으로 다시 보내주기 위한 판정이다.
 *
 * 진짜 Supabase 콜백은 `code`(성공) 또는 `error_description`/`error_code`(실패)를 반드시 함께
 * 싣는다. **`error` 하나만으로는 콜백으로 보지 않는다** — 앱이 스스로 `?error=` 를 쓴다
 * (로그인 실패 `/auth/login?...&error=invalid_credentials`, 관리자 설정 · 모바일 등록 화면의
 * `?error=save_failed` 등). 예전에는 그 URL 이 콜백으로 오인돼 `/auth/callback` → 원래 화면으로
 * 돌아가면서 **오류 파라미터가 지워졌고**, 사용자는 실패 안내 없이 화면만 다시 보게 됐다
 * (로그인 2026-09-04, 그 밖의 화면 2026-10-19 발견). `/auth/callback` 도 `error` 단독은 쓰지 않는다.
 */
export function isMisroutedSupabaseCallback(
  pathname: string,
  params: URLSearchParams,
) {
  if (pathname === "/auth/callback") return false;
  // /api/* 는 Supabase 가 돌려보내는 곳이 아니다. 외부 OAuth(Slack 등)가 자기 `?code=` 를 싣고 돌아오는 자리라
  // 여기서 가로채면 code 가 지워져 연결이 늘 실패한다(Slack 연결 2026-12-03 발견).
  if (pathname.startsWith("/api/")) return false;
  return (
    params.has("code") || params.has("error_code") || params.has("error_description")
  );
}

function buildAuthCallbackRedirect(request: NextRequest) {
  const callbackUrl = request.nextUrl.clone();
  const nextUrl = request.nextUrl.clone();

  callbackUrl.pathname = "/auth/callback";
  supabaseCallbackParams.forEach((param) => nextUrl.searchParams.delete(param));

  if (!callbackUrl.searchParams.has("next")) {
    callbackUrl.searchParams.set(
      "next",
      `${nextUrl.pathname}${nextUrl.search}` || "/",
    );
  }

  return callbackUrl;
}

/**
 * 0-G G3 지원 보기(읽기 전용) 쓰기 막기 — **모든 서버 액션 · 쓰기 route 가 지나는 한 곳**.
 *
 * 서버 액션은 화면 주소로 오는 POST(`Next-Action` 헤더)이고, route 쓰기도 POST · PUT · PATCH · DELETE 라 「읽기 메서드가 아니면
 * 막는다」 하나로 둘 다 덮는다. 공개 주소(`/api/*`)는 아래에서 일찍 돌아가므로 **그보다 먼저** 본다. 쿠키가 시간상 살아 있으면
 * DB 에 묻지 않고 막는다(닫힌 쪽 — 회수된 승인이어도 쓰기는 어차피 안 된다. 끝내기 자리는 연다). 지났거나 틀린 쿠키는 지운다.
 * 덮는 범위 증명: `src/lib/__tests__/support-mode-write-guard.test.ts`.
 */
function supportModeWriteBlock(request: NextRequest): { blocked: NextResponse | null; clear: boolean } {
  const raw = request.cookies.get(SUPPORT_MODE_COOKIE)?.value;
  if (!raw) return { blocked: null, clear: false };
  const parsed = parseSupportModeCookie(raw, Date.now());
  if (parsed.status !== "active") return { blocked: null, clear: true };
  const { pathname } = request.nextUrl;
  // 비밀값 화면(연동 · 초대 코드 · 출퇴근 QR)은 읽기로도 열지 않는다(Q2) — 표면 첫 화면으로.
  if (isSupportModeSecretPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return {
        blocked: NextResponse.json({ error: "forbidden", reason: "support_mode_secret" }, { status: 403 }),
        clear: false,
      };
    }
    const home = request.nextUrl.clone();
    home.pathname = pathname.startsWith("/mobile") ? "/mobile" : "/admin";
    home.search = "";
    return { blocked: NextResponse.redirect(home, 303), clear: false };
  }
  if (isSupportModeExemptPath(pathname) || !isSupportModeWriteRequest(request.method, pathname)) {
    return { blocked: null, clear: false };
  }
  return {
    blocked: NextResponse.json({ error: "forbidden", reason: "support_mode_read_only" }, { status: 403 }),
    clear: false,
  };
}

/** 지원 보기 화면 기록 줄이기(M1) — 같은 (승인, 주소) 는 10분에 한 번. 서버 메모리(인스턴스마다). */
const supportViewDeduper = createSupportViewDeduper();

/**
 * 다음 단계로 넘길 때 요청 메서드 · 주소를 헤더로 싣는다(H1 둘째 막 — `session.ts` 가 지원 보기 세션을 GET · HEAD 에서만 준다).
 * 바깥에서 같은 이름 헤더를 보내도 여기서 덮어쓴다. `request.cookies.set` 뒤에 부르면 바뀐 쿠키도 함께 실린다.
 */
function nextWithMethod(request: NextRequest): NextResponse {
  const forwarded = new Headers(request.headers);
  forwarded.set(SUPPORT_MODE_METHOD_HEADER, request.method);
  forwarded.set(SUPPORT_MODE_PATH_HEADER, request.nextUrl.pathname);
  return NextResponse.next({ request: { headers: forwarded } });
}

type CookieToSet = { name: string; value: string; options: Parameters<NextResponse["cookies"]["set"]>[2] };

const servicePauseOperators = createOperatorCache();

function matchesOpsPath(pathname: string) {
  return pathname === "/ops" || pathname.startsWith("/ops/");
}

/**
 * 서비스 점검(17e §7-1) — 켜져 있으면 운영자 · 면제 주소(서버끼리 부르는 route · 로그인 · 점검 화면 · 정적 파일) 말고 전부 막는다.
 * 꺼져 있으면 캐시된 상태 하나만 보고 지나간다(DB · Auth 호출 없음). 켜져 있을 때만 토큰을 확인하고 운영자 여부는 사용자별 30초 캐시.
 * 토큰이 갱신되면 그 쿠키를 돌려줘야 하므로(안 그러면 회전된 refresh 토큰으로 로그아웃) `cookies` 로 넘겨 응답에 싣는다.
 */
async function servicePauseGate(request: NextRequest): Promise<{ blocked: NextResponse | null; cookies: CookieToSet[] }> {
  const cookies: CookieToSet[] = [];
  const { pathname } = request.nextUrl;
  if (isServicePauseExemptPath(pathname, request.method)) return { blocked: null, cookies };
  // 엉뚱한 주소로 온 Supabase 콜백(`/?code=…`)은 아래 runMiddleware 가 면제 주소 `/auth/callback` 으로 돌린다 — 막으면 운영자가 로그인을 못 한다.
  if (isMisroutedSupabaseCallback(pathname, request.nextUrl.searchParams)) return { blocked: null, cookies };
  const state = await getServicePauseState();
  if (!state.active) return { blocked: null, cookies };

  const supabase = createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        cookies.push(...cookiesToSet);
      },
    },
  });
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (userId) {
    let operator = servicePauseOperators.get(userId);
    if (operator === undefined) {
      const { data, error } = await supabase.rpc("is_platform_admin");
      if (!error) servicePauseOperators.set(userId, data === true);
      // RPC 오류 때 `/ops/*`(점검 끄기 화면 · 그 서버 액션이 POST 되는 곳)만 통과 — 운영자가 점검을 못 끄는 일을 막는다.
      // 안전한 이유: `/ops` 화면 · 액션이 운영자인지 서버에서 다시 보고(아니면 forbidden), 쓰기는 RLS(is_platform_admin())가 또 막는다.
      // 다른 주소까지 열면 DB 가 흔들릴 때 일반 사용자가 점검을 지나가므로 그대로 막는다. `/auth/*` 는 처음부터 면제.
      operator = error ? matchesOpsPath(pathname) : data === true;
    }
    if (operator) return { blocked: null, cookies };
  }

  const headers = {
    "Cache-Control": "no-store",
    "Retry-After": String(servicePauseRetryAfterSeconds(state.endsAt)),
  };
  const kind = servicePauseBlockKind(pathname, request.method, request.headers);
  const target = request.nextUrl.clone();
  target.pathname = SERVICE_PAUSE_PATH;
  target.search = "";
  let blocked: NextResponse;
  if (kind === "json") {
    blocked = NextResponse.json({ error: SERVICE_PAUSE_ERROR }, { status: 503, headers });
  } else if (kind === "redirect") {
    // multipart 문서 이동 POST — GET 으로 바꿔 보내야 Next 가 본문을 서버 액션으로 읽지 않는다. 점검이 끝나면 그 화면이 홈으로 보낸다.
    blocked = NextResponse.redirect(target, { status: 303, headers });
  } else {
    // 상태값은 주지 않는다 — Next 16 은 rewrite 한 App Router 화면의 응답 상태를 페이지가 정해 200 으로 나간다(빌드 서버 확인 2026-12-14).
    // 화면 200 은 의도(로그인 앱 · no-store · Android WebView 의 HTTP 오류 errorPath 를 피함). API · 서버 액션은 위에서 503 JSON.
    blocked = NextResponse.rewrite(target, { headers });
  }
  cookies.forEach(({ name, value, options }) => blocked.cookies.set(name, value, options));
  return { blocked, cookies: [] };
}

export async function middleware(request: NextRequest, event?: NextFetchEvent) {
  const pause = await servicePauseGate(request);
  if (pause.blocked) return pause.blocked;
  const response = await runMiddleware(request, event);
  pause.cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
  return response;
}

async function runMiddleware(request: NextRequest, event?: NextFetchEvent) {
  const supportGate = supportModeWriteBlock(request);
  if (supportGate.blocked) return supportGate.blocked;
  // 지났거나 틀린 쿠키는 응답에서 지우는 것만으로는 모자란다 — 이 요청의 세션 판정(`session.ts`)이 다른 시각으로 다시 읽으면
  // 경계에서 「살아 있음」으로 볼 수 있다(R1). 넘기는 요청 쿠키에서도 뺀다.
  if (supportGate.clear) request.cookies.delete(SUPPORT_MODE_COOKIE);
  const clearSupportCookie = (res: NextResponse) => {
    if (supportGate.clear) res.cookies.delete(SUPPORT_MODE_COOKIE);
    return res;
  };

  const { pathname } = request.nextUrl;
  const surface = getDeviceSurfaceFromHeaders(request.headers);

  if (isMisroutedSupabaseCallback(pathname, request.nextUrl.searchParams)) {
    return NextResponse.redirect(buildAuthCallbackRedirect(request));
  }

  if (surface === "mobile" && isAdminSurfacePath(pathname)) {
    const mobileUrl = request.nextUrl.clone();
    mobileUrl.pathname = "/mobile";
    mobileUrl.search = "";
    return NextResponse.redirect(mobileUrl);
  }

  let response = clearSupportCookie(nextWithMethod(request));

  if (!isProtectedPath(pathname) && !isAuthPage(pathname)) {
    return response;
  }

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );

          response = clearSupportCookie(nextWithMethod(request));

          cookiesToSet.forEach(({ name, options, value }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // `getClaims()` — 접근 토큰 서명을 여기서 검증한다(ES256 공개키 캐시). 만료가 가까우면 갱신해
  // 쿠키를 다시 쓴다. 예전 `getUser()` 는 요청마다 Auth 서버에 왕복했다(2026-10-16 성능 점검).
  const { data: claimsData } = await supabase.auth.getClaims();
  const user = claimsData?.claims?.sub ? { id: claimsData.claims.sub } : null;

  if (isProtectedPath(pathname) && !user) {
    const login = buildLoginRedirect(request);
    // Next 서버 액션은 Location을 따라 로그인 HTML을 받으면 응답을 읽지 못한다.
    if (request.method === "POST" && request.headers.has("next-action")) {
      return new NextResponse(null, {
        status: 303,
        headers: { "x-action-redirect": `${login.pathname}${login.search};replace` },
      });
    }
    const read = request.method === "GET" || request.method === "HEAD";
    return NextResponse.redirect(login, read ? 307 : 303);
  }

  // 0-G G3 지원 보기 화면 기록 — 관리자 · 모바일 화면을 열 때마다(미리 받기 제외) 서버에 다시 묻고, 맞으면 한 줄, 아니면 쿠키를 지운다.
  // 레이아웃은 화면 사이 이동 때 다시 그려지지 않아 여기서 한다. 기록은 DB RPC `log_platform_access_view`(운영자 본인 클라이언트 —
  // DB 가 승인을 다시 확인하고 「Foldy 운영팀 · 이름」으로 남긴다, service 키 안 씀). 기록은 응답을 기다리게 하지 않는다.
  if (user && request.method === "GET" && supportScreenTarget(pathname) && !isPrefetchRequest(request.headers)) {
    const parsed = parseSupportModeCookie(request.cookies.get(SUPPORT_MODE_COOKIE)?.value, Date.now());
    if (parsed.status === "active") {
      if (await checkPlatformAccess(supabase, parsed.value, Date.now())) {
        // 같은 화면을 10분 안에 다시 그리면(`router.refresh()` · 주기 새로고침) 줄을 더하지 않는다. 화면 사이 이동(RSC 요청)은
        // 남긴다 — 레이아웃이 다시 안 그려져 그게 「연 화면」의 유일한 신호다.
        // 「기록함」 표시는 RPC 가 true 를 돌려준 뒤에만 — 실패 · false 면 다음 요청이 다시 시도한다.
        const { grantId } = parsed.value;
        if (supportViewDeduper.shouldLog(grantId, pathname, Date.now())) {
          const write = logSupportScreenView(supabase, {
            organizationId: parsed.value.organizationId,
            grantId,
            pathname,
          }).then((logged) => {
            if (logged) supportViewDeduper.markLogged(grantId, pathname, Date.now());
          });
          if (event) event.waitUntil(write);
          else void write;
        }
      } else {
        response.cookies.delete(SUPPORT_MODE_COOKIE);
      }
    }
  }

  if (isAuthPage(pathname) && user) {
    if (isBlockedAuthState(request) || isPasswordRecoveryState(request)) {
      return response;
    }
    // `next` 와 `lang` 을 유지해서, 온보딩을 끝낸 사용자를 온보딩 페이지(또는 로그인 페이지의
    // 서버 측 검사)가 올바른 목적지로
    // 보낼 수 있게 한다.
    const next = normalizeNextPathForSurface(
      request.nextUrl.searchParams.get("next"),
      surface,
      surface === "mobile" ? defaultPathForSurface(surface) : "",
    );
    const lang = request.nextUrl.searchParams.get("lang") || "";
    const onboardingUrl = request.nextUrl.clone();
    onboardingUrl.pathname = "/onboarding";
    onboardingUrl.search = "";
    if (next) onboardingUrl.searchParams.set("next", next);
    if (lang) onboardingUrl.searchParams.set("lang", lang);
    return NextResponse.redirect(onboardingUrl);
  }

  return response;
}

/**
 * 미들웨어를 건너뛰는 곳은 **진짜 정적 파일만** — Next 빌드 파일 · favicon · `public/` 의 이미지 폴더(brand · icons · splash) ·
 * 맨 위 한 칸 이미지(`/opengraph-image.png` 등). `/admin` · `/mobile` · `/api` 같은 화면 · route 는 끝이 `.png` 여도
 * (`/mobile/users/x.png` 같은 동적 주소) 반드시 지난다 — 지원 보기 쓰기 막기가 여기 달려 있다(0-G G3 H1).
 * `public/` 에 이미지 폴더를 더하면 여기에도 — `support-mode-write-guard.test.ts` 가 public 이미지가 모두 빠지는지 본다.
 */
export const config = {
  matcher: [
    "/",
    "/((?!_next/static|_next/image|favicon.ico|(?:brand|icons|splash)/.*\\.(?:svg|png|jpg|jpeg|gif|webp)$|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
