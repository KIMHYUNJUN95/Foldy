import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/actions/notification-webhooks", () => ({ loadNotificationWebhooks: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: vi.fn() }));
vi.mock("@/lib/integrations/channel-screen", () => ({
  channelPanelData: vi.fn(),
  channelListRows: () => [
    { id: "c1", name: "#ops", count: 2, lastSent: null, tone: "connected" },
    { id: "c2", name: "a", count: 0, lastSent: null, tone: "failing" },
  ],
}));

import { slackHubDisplay } from "@/components/integrations/screen-display";
import { getDictionary } from "@/lib/i18n";
import { channelNameCopy } from "@/lib/integrations/channel-view";
import type { ChannelScreenData } from "@/lib/integrations/channel-screen";
import type { SlackIntegrationStatusView } from "@/lib/slack/integration";

const copy = getDictionary("ko").integrations;
const channelData = {
  settings: {
    channels: [
      { id: "c1", provider: "slack", providerRef: "automation.ch_c1" },
      { id: "c2", provider: "slack", providerRef: "automation.ch_c2" },
    ],
  },
  meta: { c1: { slackChannelId: "C1" }, c2: { slackChannelId: null } },
  names: channelNameCopy(copy),
  localeTag: "ko-KR",
} as unknown as ChannelScreenData;
const slack = (status: string | null) =>
  ({ connection: status ? { status } : null, targets: [], webhooks: [], oauthAvailable: true }) as unknown as SlackIntegrationStatusView;
const run = (over: { canManage?: boolean; slack?: SlackIntegrationStatusView | null } = {}) =>
  slackHubDisplay({
    copy,
    slack: over.slack === undefined ? slack("connected") : over.slack,
    automationTargetNames: [],
    channelData,
    timezone: "Asia/Tokyo",
    dailyReportOn: true,
    canManage: over.canManage ?? true,
    channelHref: (id, openPicker) => `/x/${id}${openPicker ? "?change=1" : ""}`,
    now: Date.parse("2026-12-25T03:00:00Z"),
  });

describe("Slack 상세 알림 채널 줄 주소(slackHubDisplay)", () => {
  it("「채널 선택 필요」 줄만 채널 고르기를 편 채로 연다 · 할 일 줄이 먼저", () => {
    const rows = run().alertRows ?? [];
    expect(rows.map((r) => [r.id, r.tone, r.href])).toEqual([
      ["c2", "needs_channel", "/x/c2?change=1"],
      ["c1", "connected", "/x/c1"],
    ]);
  });
  it("보기 권한만이면 그냥 상세", () => {
    // 줄 순서는 할 일(채널 선택 필요)이 먼저 — attentionFirst.
    expect((run({ canManage: false }).alertRows ?? []).map((r) => r.href)).toEqual(["/x/c2", "/x/c1"]);
  });
  it("연결이 끊겼으면(다시 연결 필요) · 상태를 못 읽었으면 그냥 상세", () => {
    // 줄 순서는 할 일(채널 선택 필요)이 먼저 — attentionFirst.
    expect((run({ slack: slack("needs_reconnect") }).alertRows ?? []).map((r) => r.href)).toEqual(["/x/c2", "/x/c1"]);
    expect((run({ slack: null }).alertRows ?? []).map((r) => r.href)).toEqual(["/x/c2", "/x/c1"]);
  });
});
