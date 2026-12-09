import { NextResponse, type NextRequest } from "next/server";

import { SUPPORT_MODE_COOKIE, isForeignOrigin } from "@/lib/support-mode";

export const dynamic = "force-dynamic";

/**
 * 0-G G3 지원 보기 끝내기 — 쿠키만 지운다(DB 에 쓰지 않는다). 지원 보기 중 쓰기 막기에서 **이 주소 하나만** 빠진다
 * (`SUPPORT_MODE_EXIT_PATH`). 승인 회수 · 기록은 G5 운영 콘솔 RPC 가 한다. 버튼(화면)은 G5.
 * 다른 사이트에서 보낸 POST 는 받지 않는다(로그아웃 route 와 같은 Origin 확인).
 */
export async function POST(request: NextRequest) {
  if (isForeignOrigin(request.headers.get("origin"), request.nextUrl.origin)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(SUPPORT_MODE_COOKIE);
  return response;
}
