import "server-only";

import { redirect } from "next/navigation";

import { canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";

/**
 * 모바일 설정 › AI(51a §12-1) 문 — 로그인 · 온보딩 · 회사 · 메뉴 「AI」를 볼 수 있는지(`guest_messages.view` = 어드민 · 매니저).
 * 없으면 `/mobile` 로. 메뉴와 같은 `canSeeMobileNavItem` 을 써서 메뉴 · 문이 갈라지지 않는다.
 * 화면의 서버 액션(`@/actions/ai-setup`)은 앱 세션(`getCurrentAppSession`)으로 다시 거른다 — 관리자 웹 권한은 필요 없다.
 */
export async function requireAiSettingsSession(path: string) {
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
  const item = mobileSidebarNavigation.find((i) => i.id === "ai-settings");
  if (!item || !canSeeMobileNavItem(item, session)) {
    redirect("/mobile");
  }
  return session;
}
