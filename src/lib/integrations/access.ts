import { hasOrganizationContext, type AppSession } from "@/lib/session";

/**
 * 설정 › 연결(PMS 0-C-3)을 열 수 있나 — 보기 권한 `integrations.read` + 회사 맥락(플랫폼 세션 아님).
 * PC 설정 하위 탭 표시 · 설정 첫 화면 이동 · 연결 페이지 문이 모두 이 함수 하나를 쓴다(갈라지지 않게). 문서 56 「권한」.
 * 바꾸기(`integrations.manage`)는 서버 액션이 따로 본다.
 */
export function canOpenIntegrationsSettings(session: AppSession): boolean {
  return session.capabilities.includes("integrations.read") && hasOrganizationContext(session);
}
