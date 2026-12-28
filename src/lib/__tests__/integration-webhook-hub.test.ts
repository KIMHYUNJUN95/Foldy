import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/actions/notification-webhooks", () => ({ loadNotificationWebhooks: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: vi.fn() }));
vi.mock("@/lib/integrations/channel-screen", () => ({ channelListRows: vi.fn(), channelPanelData: vi.fn() }));

import type { NotificationWebhookView } from "@/actions/notification-webhooks";
import { webhookHubDisplay, type WebhookScreenData } from "@/components/integrations/screen-display";
import { getDictionary } from "@/lib/i18n";
import type { ChannelScreenData } from "@/lib/integrations/channel-screen";
import { getWebhookDictionary } from "@/lib/webhook-i18n";

const copy = getDictionary("ko").integrations;
const wh = getWebhookDictionary("ko");

function hook(id: string, over: Partial<NotificationWebhookView> = {}): NotificationWebhookView {
  return {
    id,
    displayName: "",
    status: "active",
    urlHost: `${id}.example.com`,
    urlLast4: "abcd",
    service: null,
    secretLast4: null,
    secretRotatedAt: null,
    includeBookingDetails: false,
    pausedReason: null,
    pausedAt: null,
    lastSuccessAt: null,
    failingSince: null,
    activatedAt: null,
    eventKeys: [],
    subscriptions: [],
    recent7d: null,
    lastFailure: null,
    ...over,
  };
}

function webhookData(hooks: NotificationWebhookView[], over: Partial<WebhookScreenData> = {}): WebhookScreenData {
  return { failed: false, hooks, limit: 5, canManage: true, timezone: "Asia/Tokyo", wh, when: {}, ...over };
}

const channelData = { settings: { eventGroups: [] }, localeTag: "ko-KR" } as unknown as ChannelScreenData;
const run = (data: WebhookScreenData, over: { canManage?: boolean; channel?: ChannelScreenData } = {}) =>
  webhookHubDisplay({ copy, webhookData: data, channelData: over.channel ?? channelData, canManage: over.canManage ?? true, href: (id) => `/x/${id}`, now: Date.parse("2026-12-25T03:00:00Z") });

describe("웹훅 목록 표시(webhookHubDisplay)", () => {
  it("웹훅마다 로고 · 이름 · 주소, 초안은 빠진다", () => {
    const out = run(webhookData([hook("a", { service: "zapier", displayName: "Zap" }), hook("b", { service: "make" }), hook("c"), hook("d", { status: "draft" })]));
    expect(out.rows.map((r) => [r.id, r.logo, r.name, r.href])).toEqual([
      ["a", "zapier", "Zap", "/x/a"],
      ["b", "make", "b.example.com", "/x/b"],
      ["c", "generic", "c.example.com", "/x/c"],
    ]);
    expect(out.add).toBe("open");
    expect(out.blockedText).toBeNull();
  });

  it("멈춘 웹훅(직접 · 자동)은 멈춤 표시", () => {
    const out = run(webhookData([hook("a"), hook("b", { status: "paused" }), hook("c", { status: "paused_auto" })]));
    expect(out.rows.map((r) => [r.stopped, r.tone])).toEqual([
      [false, "connected"],
      [true, "failing"],
      [true, "failing"],
    ]);
    expect(out.stoppedLabel).toBe(wh.stopped);
  });

  it("한도에 닿으면 막고 기존 한도 글을 쓴다", () => {
    const out = run(webhookData([...Array(5)].map((_, i) => hook(`h${i}`))));
    expect(out.add).toBe("blocked");
    expect(out.blockedText).toBe(wh.limitReason.replace("{n}", "5"));
  });

  it("못 읽었으면 줄 없이 못 읽음 글 · 추가도 막는다", () => {
    const out = run(webhookData([hook("a")], { failed: true }));
    expect(out.failed).toBe(true);
    expect(out.rows).toEqual([]);
    expect(out.add).toBe("blocked");
    expect(out.blockedText).toBe(wh.errors.load_failed);
    expect(out.failedText).toBe(wh.errors.load_failed);
  });

  it("채널 설정을 못 읽었으면 추가만 막는다(목록은 보인다)", () => {
    const out = run(webhookData([hook("a")]), { channel: { ...channelData, settings: null } as ChannelScreenData });
    expect(out.rows).toHaveLength(1);
    expect(out.add).toBe("blocked");
  });

  it("바꿀 권한이 없으면 「웹훅 추가」를 숨긴다", () => {
    expect(run(webhookData([]), { canManage: false }).add).toBe("hidden");
  });
});
