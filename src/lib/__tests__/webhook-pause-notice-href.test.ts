import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { webhookPausedEvent } from "@/lib/notification-channels/webhook-pause-notice";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";

/** 자동 중지 알림(56b §4 W4) — 저장 주소는 모바일 화면 그대로 두고, 대시보드는 읽을 때 자기 화면으로 바꾼다. */
describe("웹훅 자동 중지 알림 주소", () => {
  it("대시보드에서는 /admin/settings/integrations 로 열린다(저장 주소는 그대로)", () => {
    const event = webhookPausedEvent({
      organization_id: "11111111-1111-4111-8111-111111111111",
      channel_id: "22222222-2222-4222-8222-222222222222",
      paused_at: "2030-01-10T00:00:00+00:00",
    } as Parameters<typeof webhookPausedEvent>[0]);
    expect(event.href).toBe("/mobile/settings/integrations");
    // 저장될 때 payload 에 eventKey 가 덧붙는다(enqueue) — 대시보드는 그 키로 화면을 고른다.
    expect(resolveAdminNotificationHref(event.href, { type: event.sourceType, payload: { ...event.payload, eventKey: event.eventKey } })).toBe(
      "/admin/settings/integrations",
    );
  });
});
