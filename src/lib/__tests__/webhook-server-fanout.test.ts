// 0-I D 웹훅 2단계 — 퍼뜨리기(fanOutToChannels)의 웹훅 갈래. Slack 대기열과 섞이지 않는다.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb } from "./slack-test-db";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications/engine-server", () => ({
  loadRecipientContext: async () => ({ members: [], duty: { clockedIn: new Set(), scheduled: new Set() }, nowMinutes: 12 * 60 }),
  loadPushChannels: async () => new Map(),
}));

import { fanOutToChannels } from "@/lib/notification-channels/fan-out";

const ORG_A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const ORG_B = "bbbbbbbb-0000-4000-8000-0000000000b2";
const RES = "11111111-1111-4111-8111-111111111111";

type Enqueued = { p_organization_id: string; p_channel_id: string; p_event_key: string; p_dedupe_key: string; p_payload: { type: string; timestamp: string; data: Record<string, unknown> } };

describe("퍼뜨리기 — 웹훅 갈래", () => {
  let db: ReturnType<typeof createFakeSlackDb>;
  let enqueued: Enqueued[] = [];
  let enqueueResult: (args: Enqueued) => { data: unknown; error: { code: string; message: string } | null };
  const service = () => db.client as never;
  const slackQueue = () => db.tables.notification_slack_queue;

  const webhook = (org: string, channelId: string, status: string | null, includeBooking = false) => {
    db.tables.notification_channels.push({ id: channelId, organization_id: org, provider: "webhook", provider_ref: `wh_${channelId}`, include_booking_details: includeBooking });
    if (status) db.tables.notification_webhooks.push({ organization_id: org, channel_id: channelId, status });
  };
  const slack = (org: string, channelId: string) =>
    db.tables.notification_channels.push({ id: channelId, organization_id: org, provider: "slack", provider_ref: channelId, include_booking_details: false });
  const sub = (org: string, channelId: string, eventKey: string) =>
    db.tables.notification_channel_subscriptions.push({ organization_id: org, channel_id: channelId, event_key: eventKey, building_ids: [], locale: null, conditions: {} });
  const input = (over: Record<string, unknown> = {}) => ({
    organizationId: ORG_A,
    eventKey: "reservation.new",
    sourceType: "reservation",
    sourceId: RES,
    dedupeKey: `reservation.new:${RES}`,
    href: "/mobile/calendar",
    payload: { roomLabel: "301", buildingName: "Harbor House", checkInDate: "2030-01-15", guestName: "Sample Guest", staffName: "Sample Staff" },
    ...over,
  });

  beforeEach(() => {
    db = createFakeSlackDb();
    Object.assign(db.tables, {
      notification_channels: [],
      notification_webhooks: [],
      notification_channel_subscriptions: [],
      notification_slack_queue: [],
      reservations: [],
      notifications: [],
      organization_features: [],
      organizations: [
        { id: ORG_A, timezone: "Pacific/Auckland", currency_code: "NZD", country_code: "NZ", default_locale: "en" },
        { id: ORG_B, timezone: "Europe/Lisbon", currency_code: "EUR", country_code: "PT", default_locale: "en" },
      ],
    });
    db.putSecret(ORG_A, "slack.bot_token", "xoxb-a");
    enqueued = [];
    enqueueResult = () => ({ data: [{ result: "queued", delivery_id: "d-1" }], error: null });
    db.rpcHandlers.set("notification_webhook_enqueue", (args) => {
      enqueued.push(args as unknown as Enqueued);
      return enqueueResult(args as unknown as Enqueued);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("켜 둔 웹훅은 웹훅 대기열로, Slack 채널은 Slack 대기열로 — 서로 섞이지 않는다", async () => {
    webhook(ORG_A, "wh-1", "active");
    slack(ORG_A, "sl-1");
    sub(ORG_A, "wh-1", "reservation.new");
    sub(ORG_A, "sl-1", "reservation.new");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 2, matched: 2, failed: false });
    expect(enqueued.map((e) => [e.p_organization_id, e.p_channel_id, e.p_event_key])).toEqual([[ORG_A, "wh-1", "reservation.new"]]);
    expect(slackQueue().map((r) => r.channel_id)).toEqual(["sl-1"]);
  });

  it("본문 — 회사 시간대 · 통화가 들어가고, 「예약 정보 포함」이 꺼져 있으면 예약 칸 · 이름이 없다", async () => {
    webhook(ORG_A, "wh-1", "active");
    sub(ORG_A, "wh-1", "reservation.new");
    await fanOutToChannels(service(), input());
    const body = enqueued[0].p_payload;
    expect(body.type).toBe("reservation.new");
    expect(body.data).toEqual({ buildingName: "Harbor House", roomLabel: "301", checkInDate: "2030-01-15", timezone: "Pacific/Auckland", currency: "NZD" });
    expect(JSON.stringify(body)).not.toContain("Sample");
    // 예약 정보를 안 넣는 웹훅만 있으면 예약 표를 읽지 않는다.
    expect(db.calls).not.toContain("reservations.select");
  });

  it("초안(시험 전) 웹훅 · 웹훅 줄이 없는 채널은 건너뛴다", async () => {
    webhook(ORG_A, "wh-draft", "draft");
    webhook(ORG_A, "wh-orphan", null);
    sub(ORG_A, "wh-draft", "reservation.new");
    sub(ORG_A, "wh-orphan", "reservation.new");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 0, failed: false });
    expect(enqueued).toHaveLength(0);
  });

  it("멈춘 웹훅 — DB 가 not_sent 를 주면 넣은 것으로 세지 않는다", async () => {
    webhook(ORG_A, "wh-1", "paused_auto");
    sub(ORG_A, "wh-1", "reservation.new");
    enqueueResult = () => ({ data: [{ result: "not_sent", delivery_id: null }], error: null });
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 1, failed: false });
  });

  it("Slack 을 연결하지 않은 회사도 웹훅은 나간다", async () => {
    webhook(ORG_B, "wh-b", "active");
    sub(ORG_B, "wh-b", "reservation.new");
    expect(await fanOutToChannels(service(), input({ organizationId: ORG_B }))).toEqual({ queued: 1, matched: 1, failed: false });
    expect(enqueued[0].p_payload.data).toMatchObject({ timezone: "Europe/Lisbon", currency: "EUR" });
    expect(slackQueue()).toHaveLength(0);
  });

  it("두 회사 — 다른 회사의 웹훅 구독으로는 넣지 않는다", async () => {
    webhook(ORG_A, "wh-a", "active");
    webhook(ORG_B, "wh-b", "active");
    sub(ORG_A, "wh-a", "reservation.new");
    sub(ORG_B, "wh-b", "reservation.new");
    await fanOutToChannels(service(), input());
    expect(enqueued.map((e) => [e.p_organization_id, e.p_channel_id])).toEqual([[ORG_A, "wh-a"]]);
  });

  it("웹훅이 하나도 없는 회사(빈 회사 포함)는 웹훅 표 · 함수에 손대지 않는다", async () => {
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 0, failed: false });
    slack(ORG_A, "sl-1");
    sub(ORG_A, "sl-1", "reservation.new");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 1, matched: 1, failed: false });
    expect(db.calls).not.toContain("notification_webhooks.select");
    expect(enqueued).toHaveLength(0);
  });

  it("웹훅 넣기가 실패해도 Slack 줄은 들어가고, 실패로 알린다", async () => {
    webhook(ORG_A, "wh-1", "active");
    slack(ORG_A, "sl-1");
    sub(ORG_A, "wh-1", "reservation.new");
    sub(ORG_A, "sl-1", "reservation.new");
    enqueueResult = () => ({ data: null, error: { code: "XX000", message: "boom" } });
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 1, matched: 2, failed: true });
    expect(enqueued).toHaveLength(2); // 한 번 다시 시도
    expect(slackQueue()).toHaveLength(1);
  });

  it("채널 읽기가 실패해도 Slack 줄은 들어간다 — 웹훅은 그 사건에서 건너뛰고 실패로 알린다", async () => {
    webhook(ORG_A, "wh-1", "active");
    slack(ORG_A, "sl-1");
    sub(ORG_A, "wh-1", "reservation.new");
    sub(ORG_A, "sl-1", "reservation.new");
    db.failTables.add("notification_channels");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 1, matched: 1, failed: true });
    expect(slackQueue().map((row) => row.channel_id)).toEqual(["sl-1"]);
    expect(enqueued).toHaveLength(0);
  });

  it("웹훅이 없는 회사 — 채널 읽기가 실패해도 Slack 알림은 예전처럼 들어간다", async () => {
    slack(ORG_A, "sl-1");
    sub(ORG_A, "sl-1", "reservation.new");
    db.failTables.add("notification_channels");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 1, matched: 1, failed: true });
    expect(slackQueue()).toHaveLength(1);
  });

  it("채널 · 웹훅 표를 둘 다 못 읽으면 웹훅 채널은 어느 대기열에도 넣지 않는다 — Slack 구독만 Slack 대기열로", async () => {
    webhook(ORG_A, "wh-1", "active");
    slack(ORG_A, "sl-1");
    sub(ORG_A, "wh-1", "reservation.new");
    sub(ORG_A, "sl-1", "reservation.new");
    db.failTables.add("notification_channels");
    db.failTables.add("notification_webhooks");
    const result = await fanOutToChannels(service(), input());
    expect(result.failed).toBe(true);
    expect(enqueued).toHaveLength(0);
    // 제공자를 알 수 없어 둘 다 Slack 대기열에 들어가지만, Slack 발송기가 보낼 때 제공자를 다시 읽어 웹훅 채널 줄은 보내지 않고 닫는다.
    expect(slackQueue().map((row) => row.channel_id).sort()).toEqual(["sl-1", "wh-1"]);
  });

  it("「예약 정보 포함」을 켠 웹훅만 예약 칸을 받는다 — 그 회사의 예약만 읽는다", async () => {
    db.tables.reservations.push(
      { id: RES, organization_id: ORG_B, source: "Airbnb", check_in_date: "2030-01-15", check_out_date: "2030-01-17", raw_payload: {}, last_known_amount: 1 },
    );
    webhook(ORG_A, "wh-on", "active", true);
    webhook(ORG_A, "wh-off", "active", false);
    sub(ORG_A, "wh-on", "reservation.new");
    sub(ORG_A, "wh-off", "reservation.new");
    await fanOutToChannels(service(), input());
    // 같은 id 의 예약이 다른 회사에 있어도 읽히지 않는다 → 예약 칸 없이 나간다.
    for (const e of enqueued) expect(e.p_payload.data.booking).toBeUndefined();
    expect(db.calls).toContain("reservations.select");
  });
});
