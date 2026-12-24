import { describe, expect, it } from "vitest";
import { actionText, webhookActionKey } from "../activity-log-format";
import { getDictionary } from "@/lib/i18n";
import { eventNotificationText } from "@/lib/notifications/event-display";

const row = (action: string, metadata: Record<string, unknown> | null) => ({ action, metadata });

describe("웹훅 활동 기록 이름(0-I D)", () => {
  it("setting · status 로 무엇을 했는지 고른다", () => {
    expect(webhookActionKey(row("integration.channel_add", { provider: "webhook" }))).toBe("add");
    expect(webhookActionKey(row("integration.channel_remove", { provider: "webhook" }))).toBe("remove");
    const update = (m: Record<string, unknown>) => webhookActionKey(row("integration.channel_event_update", { provider: "webhook", ...m }));
    expect(update({ setting: "webhook_status", status: "active" })).toBe("active");
    expect(update({ setting: "webhook_status", status: "paused" })).toBe("paused");
    expect(update({ setting: "webhook_test" })).toBe("test");
    expect(update({ setting: "webhook_url" })).toBe("url");
    expect(update({ setting: "webhook_secret" })).toBe("secret");
    expect(update({ setting: "webhook_resend" })).toBe("resend");
    expect(update({ setting: "something_else" })).toBeNull();
  });

  it("Slack 채널 · 메타 없는 줄은 원래 이름 그대로", () => {
    const d = getDictionary("ko").activityLog;
    expect(webhookActionKey(row("integration.channel_add", { provider: "slack" }))).toBeNull();
    expect(actionText(row("integration.channel_add", null), d)).toBe(d.actions["integration.channel_add"]);
    expect(actionText({ action: "integration.channel_add" }, d)).toBe(d.actions["integration.channel_add"]);
  });

  it("세 언어 모두 웹훅 이름이 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const d = getDictionary(locale).activityLog;
      const text = actionText(row("integration.channel_event_update", { provider: "webhook", setting: "webhook_url" }), d);
      expect(text).toBe(d.webhookActions.url);
      expect(text.length).toBeGreaterThan(0);
    }
  });
});

describe("웹훅 자동 중지 앱 알림 문구(56b W4)", () => {
  it("웹훅이면 전용 문구, 다른 연결은 예전 「다시 연결」 문구", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const hook = eventNotificationText({ eventKey: "integration.disconnected", integrationId: "x", provider: "webhook" }, locale, {})!;
      const slack = eventNotificationText({ eventKey: "integration.disconnected", integrationId: "x", provider: "slack" }, locale, {})!;
      expect(hook.title).not.toBe(slack.title);
      expect(hook.object).not.toBe(slack.object);
      expect(hook.title.length).toBeGreaterThan(0);
    }
  });
});
