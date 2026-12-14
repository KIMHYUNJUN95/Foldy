import "server-only";

import { redirect } from "next/navigation";

import { canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";

/**
 * 모바일 설정 › 알림(N4) 문 — 로그인 · 온보딩 · 회사 확인. 「내 알림」은 회사 구성원 누구나라 권한 확인은 없다.
 * 「회사 알림」 칸은 화면 데이터(`loadNotificationSettingsView`)가 `automation.manage` 일 때만 주고, 저장 액션이 다시 막는다.
 * 메뉴와 같은 `canSeeMobileNavItem` 을 써서 메뉴 · 문이 갈라지지 않는다. 문서 24a.
 */
export async function requireNotificationSettingsSession(path: string) {
  const [state, session] = await Promise.all([getOnboardingState(), getCurrentAppSession()]);
  if (state.status === "unauthenticated") {
    redirect(`/auth/login?next=${encodeURIComponent(path)}`);
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }
  const item = mobileSidebarNavigation.find((i) => i.id === "notification-settings");
  if (!item || !canSeeMobileNavItem(item, session)) {
    redirect("/mobile");
  }
  return session;
}
