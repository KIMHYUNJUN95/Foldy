import { NextResponse, type NextRequest } from "next/server";
import { canOpenRequestImage, checkRequestImageSegments, signRequestImage } from "@/lib/request-image-access";
import { getCurrentAppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 비공개 `request-images` 버킷 사진 열기(2026-11-27). 화면 주소는 `requestImageSrc()` 가 만든다.
 * 세션의 선택 회사(= 경로 첫 칸) 활성 멤버면 열린다(2026-12-08 PMS 0-F — 다른 소속 회사는 403) — 단 근태 정정 · 연차 사진은 그 기록의 본인이나 근태 관리 · 연차 결재 권한만(결정 A),
 * 할 일 · 메모 · 제안 사진은 그 행을 읽을 수 있는 사람이나 올린 사람만, 버그 사진은 신고한 사람 · 검토자만(2026-11-27).
 * 통과하면 5분짜리 서명 주소로 302. 파일이 있는지는 알려 주지 않는다.
 * **누가 열 수 있는지는 `@/lib/request-image-access` 하나가 정한다** — 앱 API(`/api/app/v1/requests/photo-urls`)도 같은 함수를 부른다.
 * 이 두 폴더(와 할 일 · 제안 · 버그 폴더)를 포함해 모든 폴더를 캐시하지 않는다 — 공용 태블릿에서 로그아웃 · 계정 바꾸기 뒤에 남은 302 로 열리지 않게.
 * 문서: docs/engineering/05-rls-permissions.md 「request-images 비공개 버킷」
 */
export const dynamic = "force-dynamic";

const ROUTE_PREFIX = "/api/request-images/";

const NO_STORE = { "Cache-Control": "no-store" };
const ERROR_CODES = {
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
} as const;

function failure(code: keyof typeof ERROR_CODES, asJson: boolean) {
  if (asJson)
    return NextResponse.json(
      { error: ERROR_CODES[code] },
      { status: code, headers: NO_STORE },
    );
  return new NextResponse(null, { status: code, headers: NO_STORE });
}

/** 주소의 날 경로에서 버킷 안 경로 칸을 꺼낸다. 이상하면 null. */
function parseSegments(pathname: string): string[] | null {
  if (!pathname.startsWith(ROUTE_PREFIX)) return null;
  const segments: string[] = [];
  for (const part of pathname.slice(ROUTE_PREFIX.length).split("/")) {
    try {
      segments.push(decodeURIComponent(part));
    } catch {
      return null;
    }
  }
  return checkRequestImageSegments(segments);
}

/** `?as=json` — 앱(Capacitor)이 서명 주소를 받아 앱 안 브라우저로 연다. 302 를 따라가면 WebView 가 Supabase 로 나가 버린다. */
export async function GET(request: NextRequest) {
  const asJson = request.nextUrl.searchParams.get("as") === "json";
  const status = (code: keyof typeof ERROR_CODES) => failure(code, asJson);
  const segments = parseSegments(request.nextUrl.pathname);
  if (!segments) return status(400);
  const path = segments.join("/");

  const session = await getCurrentAppSession();
  if (!session) return status(401);
  const service = getSupabaseServiceClient();

  const allowed = await canOpenRequestImage(session, { service, rls: () => getSessionSupabaseClient(session) }, segments);
  if (!allowed) return status(403);

  const signedUrl = await signRequestImage(service, path);
  if (!signedUrl) return status(404);

  if (asJson)
    return NextResponse.json({ url: signedUrl }, { headers: NO_STORE });
  return NextResponse.redirect(signedUrl, {
    status: 302,
    headers: {
      // 모든 폴더 no-store(2026-12-08 PMS 0-F) — 예전 다른 폴더의 `private, max-age=240` 은 회사 바꾸기 · 로그아웃 뒤 최대 4분 열렸다.
      // 할 일 · 제안 · 버그 · 근태 · 연차 사진은 이미 no-store 였다(같은 목록 화면 성능 문제 없음).
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
