import type { IntegrationStatus } from "@/lib/org-integration-rules";

/**
 * 손님 메시지가 어느 Beds24 연결을 쓸지(PMS 0-C-1 — **판정만, 아직 어디에도 연결하지 않음**. 0-C-2 에서 메시지 경로가 부른다).
 *
 * - 손님 메시지 전용 연결이 살아 있으면(connected) 그것.
 * - 전용 연결이 고장(needs_reconnect · error)이거나 없으면 **멈춘다** — 조용히 대표(예약용) 연결로 넘어가지 않는다.
 * - 회사 설정 organization_settings.guest_messages_fallback_to_primary 가 켜져 있을 때만 대표 연결을 쓴다
 *   (그 대표 연결도 connected 여야 함). 이 설정은 `integrations.manage` 권한만 바꾼다(src/actions/beds24-connection.ts).
 * - 끊긴(disconnected) 줄은 없는 것으로 본다.
 * - **회사가 다른 줄은 절대 고르지 않는다** — 부르는 회사(organizationId)와 줄의 회사가 다르면 none(organization_mismatch).
 */

export type GuestMessagesConnectionRef = { id: string; organizationId: string; status: IntegrationStatus };

export type GuestMessagesConnectionDecision =
  | { use: "guest_messages"; integrationId: string }
  | { use: "primary"; integrationId: string }
  | {
      use: "none";
      reason: "guest_messages_broken" | "no_guest_messages_connection" | "primary_unavailable" | "organization_mismatch";
    };

export function decideGuestMessagesConnection(input: {
  organizationId: string;
  guestMessages: GuestMessagesConnectionRef | null;
  reservations: GuestMessagesConnectionRef | null;
  fallbackToPrimary: boolean;
}): GuestMessagesConnectionDecision {
  if (
    !input.organizationId ||
    (input.guestMessages && input.guestMessages.organizationId !== input.organizationId) ||
    (input.reservations && input.reservations.organizationId !== input.organizationId)
  ) {
    return { use: "none", reason: "organization_mismatch" };
  }
  const gm = input.guestMessages && input.guestMessages.status !== "disconnected" ? input.guestMessages : null;
  if (gm?.status === "connected") return { use: "guest_messages", integrationId: gm.id };
  if (!input.fallbackToPrimary) {
    return { use: "none", reason: gm ? "guest_messages_broken" : "no_guest_messages_connection" };
  }
  if (input.reservations?.status === "connected") return { use: "primary", integrationId: input.reservations.id };
  return { use: "none", reason: "primary_unavailable" };
}
