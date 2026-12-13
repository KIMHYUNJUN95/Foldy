import "server-only";

/**
 * 지원 접근 요청 알림(N3, 24a 2순위 · 잠금 `platform_access.requested`) — Foldy 운영자가 회사 데이터 접근을 요청하면
 * 그 회사의 어드민 단계(운영자 아님)에게. 요청 이유 글 · 운영자 이름은 싣지 않는다(화면에서 본다).
 *
 * 지금 요청은 DB 함수 `request_platform_access` 로만 만든다(운영 콘솔 화면 · 서버 액션이 아직 없음) — 그 액션이 생기면
 * 저장 뒤에 `schedulePlatformAccessRequestedNotification` 을 부른다.
 */
import { enqueueNotification, type EnqueueInput } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

export type PlatformAccessRequestedInput = {
  organizationId: string;
  grantId: string;
  operatorUserId: string;
};

export function platformAccessRequestedEvent(input: PlatformAccessRequestedInput): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "platform_access.requested",
    actorUserId: input.operatorUserId,
    href: "/admin/settings/organization",
    sourceType: "platform_access_grant",
    sourceId: input.grantId,
    dedupeKey: `platform_access_requested:${input.grantId}`,
    payload: { grantId: input.grantId },
  };
}

export function schedulePlatformAccessRequestedNotification(input: PlatformAccessRequestedInput): void {
  scheduleNotificationSource("platform access requested", () =>
    enqueueNotification(getSupabaseServiceClient(), platformAccessRequestedEvent(input)),
  );
}
