import "server-only";

/**
 * 알림 서버 함수의 세션 거르기 — 한 곳(문서 23 §6-1). 쿠키 세션(웹 서버 액션)과 나중의 Bearer 토큰(앱 API)이 같은 세션 객체를 넘긴다.
 * `cookies()` · `redirect()` 같은 웹 전용 API 를 쓰지 않는다 — 세션을 읽는 일은 부르는 쪽(껍데기) 몫.
 */

import { hiddenNotificationSourceTypes } from "@/config/features";
import type { NotificationScope } from "@/lib/notifications/queries";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";

export type NotificationMemberGate =
  { ok: true; session: AppSession } | { ok: false; errorKey: "forbidden" };

/** 설정 · 따라가기 · 급한 알림 확인 · 푸시 기기 — 회사가 없거나 지원 보기(읽기 전용)면 `forbidden`. */
export function notificationMemberGate(session: AppSession | null | undefined): NotificationMemberGate {
  if (!session || !hasOrganizationContext(session) || session.supportMode) return { ok: false, errorKey: "forbidden" };
  return { ok: true, session };
}

/** 알림 목록 · 안 읽은 수 · 읽음 처리 범위 — 받는 사람 = 나 · 회사 = 세션 회사 · 꺼진 기능의 옛 알림 빼기. 회사가 없으면 null. */
export function notificationScopeForSession(session: AppSession | null | undefined): NotificationScope | null {
  if (!session || !hasOrganizationContext(session)) return null;
  return {
    userId: session.user.id,
    organizationId: session.organization.id,
    excludeSourceTypes: hiddenNotificationSourceTypes(session),
  };
}
