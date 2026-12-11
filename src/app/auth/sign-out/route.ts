import { NextResponse, type NextRequest } from "next/server";

import { forgetTrustedDevice } from "@/lib/attendance-trusted-device";
import { logAccountEvent } from "@/lib/activity-log-login";
import { forgetDevicePushSubscription } from "@/lib/push-subscription-device";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { SUPPORT_MODE_COOKIE, isForeignOrigin } from "@/lib/support-mode";

export const dynamic = "force-dynamic";

/**
 * 로그아웃 route(POST) — 0-G G3. 지원 보기 중에는 서버 액션이 모두 막히므로(미들웨어) **이 주소가 쓰기 막기에서 빠진다**
 * (`SUPPORT_MODE_SIGN_OUT_PATH`). 지원 보기 쿠키가 있으면 고객 회사에 아무것도 남기지 않는다(로그아웃 기록 · 기기 기억 정리 건너뜀) —
 * 이 기기 세션만 닫고 쿠키를 지운다. 쿠키가 없으면 서버 액션 `signOut` 과 같다. 화면 단추를 이 주소로 바꾸는 건 G5.
 * 다른 사이트에서 보낸 POST 는 받지 않는다(Origin 이 있고 다르면 403).
 */
export async function POST(request: NextRequest) {
  if (isForeignOrigin(request.headers.get("origin"), request.nextUrl.origin)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const support = Boolean(request.cookies.get(SUPPORT_MODE_COOKIE)?.value);
  if (!support) await logAccountEvent("account.logout");
  if (!support) await forgetDevicePushSubscription();
  const supabase = await getSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  if (!support) await forgetTrustedDevice();

  const login = request.nextUrl.clone();
  login.pathname = "/auth/login";
  login.search = "";
  const response = NextResponse.redirect(login, 303);
  response.cookies.delete(SUPPORT_MODE_COOKIE);
  return response;
}
