// 세션 객체만 보는 순수 판정 — next/* · 쿠키 모듈 없음(문서 23 §6-1). 쿠키 세션 · 앱 API 세션이 같이 쓴다. `@/lib/session` 이 다시 내보낸다.
import type { AppSession } from "@/lib/session";

/**
 * 세션에 회사가 있는가 — 0-G G1(2026-12-08)부터 세션은 **늘 활성 회사 멤버십이 있을 때만** 만들어지므로 항상 true 다
 * (예전 가짜 회사 "platform" 은 없앴다 — 멤버십 없는 운영자는 세션 없이 `/ops` 로 간다). 부르는 곳이 많아 함수는 남긴다.
 */
export function hasOrganizationContext(session: AppSession) {
  return session.organization.id.length > 0;
}
