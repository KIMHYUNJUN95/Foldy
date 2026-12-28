import "server-only";

import { hasAdminWebAccess } from "@/config/capabilities";
import { APP_NATIVE_SCREENS, type AppNativeScreen } from "@/lib/app-api/contract/me";
import type { AppSession } from "@/lib/session";

/**
 * 앱이 웹 대신 네이티브로 열 화면 — 서버 환경변수 `STAFF_NATIVE_SCREENS`(쉼표 목록, 예: `home`)로 켜고 끈다. 앱을 다시 내지 않아도
 * 다음 `/me` 때 반영된다. 비었거나 모르는 값뿐이면 빈 목록 = 모두 웹.
 * `home` 은 건물 지도가 네이티브에 아직 없어 `admin_web.access` 가 있는 사람(웹 홈에 지도가 보이는 사람)에게는 주지 않는다.
 */
export function nativeScreensFor(session: Pick<AppSession, "capabilities">): AppNativeScreen[] {
  const enabled = new Set((process.env.STAFF_NATIVE_SCREENS ?? "").split(",").map((value) => value.trim()));
  return APP_NATIVE_SCREENS.filter((screen) => enabled.has(screen) && !(screen === "home" && hasAdminWebAccess(session)));
}
