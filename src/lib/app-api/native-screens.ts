import "server-only";

import { APP_NATIVE_SCREENS, type AppNativeScreen } from "@/lib/app-api/contract/me";

/**
 * 앱이 웹 대신 네이티브로 열 화면 — 서버 환경변수 `STAFF_NATIVE_SCREENS`(쉼표 목록, 예: `home,attendance`)로 켜고 끈다. 앱을 다시 내지 않아도
 * 다음 `/me` 때 반영된다. 비었거나 모르는 값뿐이면 빈 목록 = 모두 웹. 켜면 단계와 상관없이 모두에게 준다.
 * 건물 지도가 없는 옛 앱(홈 묶음 3까지)에도 똑같이 가므로, 지도가 든 앱이 나간 뒤에 켠다(planning/23a §7-21).
 * 이 목록을 모르는 옛 앱은 모르는 이름을 버리고 웹으로 연다(`apps/staff/src/core/parse.ts`) — 근태는 화면이 든 앱이 나간 뒤에 켠다(§7-22).
 */
export function nativeScreensFor(): AppNativeScreen[] {
  const enabled = new Set((process.env.STAFF_NATIVE_SCREENS ?? "").split(",").map((value) => value.trim()));
  return APP_NATIVE_SCREENS.filter((screen) => enabled.has(screen));
}
