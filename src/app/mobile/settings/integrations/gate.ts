import "server-only";

import { redirect } from "next/navigation";

import { canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { canManageSupportAccess } from "@/lib/support-access";

/**
 * 모바일 설정 › 연결(PMS 0-C-3) 문 — 로그인 · 온보딩 · 회사 · `integrations.read` + 관리자 웹(`admin_web.access`) 확인.
 * 없으면 `/mobile` 로. 관리자 웹까지 보는 까닭: 화면의 서버 액션이 `getAdminSessionForApi()` 를 거친다. 메뉴와 같은
 * `canSeeMobileNavItem` 을 써서 메뉴 · 문이 갈라지지 않는다.
 * 바꾸기 권한(`integrations.manage`)은 화면이 단추를 숨기는 데만 쓰고, 막는 건 서버 액션이 다시 한다. 문서 56.
 */
export async function requireIntegrationsSession(path: string) {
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
  const item = mobileSidebarNavigation.find((i) => i.id === "integrations");
  if (!item || !canSeeMobileNavItem(item, session)) {
    redirect("/mobile");
  }
  return session;
}

/**
 * 모바일 설정 › 연결 › Foldy 지원 접근(0-G G5) 문 — 로그인 · 온보딩 · 회사 + **어드민 단계**. 아니면 `/mobile` 로.
 * 연결 보기 권한(`integrations.read`)과는 별개로 어드민 단계만(승인 · 거절은 회사 대표급 결정). 화면의 액션 · DB 함수가 다시 막는다.
 */
export async function requireSupportAccessSession(path: string) {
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
  if (!canManageSupportAccess(session)) {
    redirect("/mobile");
  }
  return session;
}
