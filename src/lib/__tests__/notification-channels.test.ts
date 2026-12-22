// 0-I ① 알림 채널 — 순수 규칙(조건 · 건물 범위 · 언어 · 키 · 걸 수 있는 사건 · 추천 묶음) + 퍼뜨리기 + 엔진 입구.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({ members: [] as { userId: string; tier: "admin" | "manager" | "staff" }[] }));
vi.mock("@/lib/notifications/engine-server", () => ({
  loadRecipientContext: async () => ({ members: state.members, duty: { clockedIn: new Set(), scheduled: new Set() }, nowMinutes: 12 * 60 }),
  loadPushChannels: async () => new Map(),
}));

import { channelEventHook } from "@/lib/notification-channels/event-hooks";
import { fanOutToChannels } from "@/lib/notification-channels/fan-out";
import {
  CHANNEL_BUNDLES,
  CHANNEL_CONDITION_KEYS,
  channelBundleEvents,
  channelDedupeKey,
  channelEligibleEntries,
  eventSupportsConditions,
  groupChannelEvents,
  isChannelEligibleEvent,
  isChannelProvider,
  isUuid,
  matchesBuildingScope,
  matchesChannelConditions,
  parseChannelConditions,
  resolveChannelLocale,
  validateChannelConditions,
} from "@/lib/notification-channels/model";
import { NOTIFICATION_CATALOG, catalogEntry } from "@/lib/notifications/catalog";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { eventSource } from "@/lib/notifications/settings-model";
import { channelEventTitle } from "@/lib/notifications/slack-sender";
import { getDictionary, locales } from "@/lib/i18n";

const ORG_A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const ORG_B = "bbbbbbbb-0000-4000-8000-0000000000b2";
const RES = "11111111-1111-4111-8111-111111111111";
const B1 = "22222222-2222-4222-8222-222222222222";
const B2 = "33333333-3333-4333-8333-333333333333";

describe("조건 검사 — 아는 키만", () => {
  it("아는 키 · 바른 값은 통과, 빈 값은 조건 없음", () => {
    expect(validateChannelConditions(null)).toEqual({});
    expect(validateChannelConditions({})).toEqual({});
    expect(validateChannelConditions({ minNights: null, channels: undefined })).toEqual({});
    expect(validateChannelConditions({ channels: ["booking", "airbnb"], minNights: 2, maxNights: 7, minAmount: 0, maxAmount: 50000 })).toEqual({
      channels: ["airbnb", "booking"],
      minNights: 2,
      maxNights: 7,
      minAmount: 0,
      maxAmount: 50000,
    });
  });

  it("출처를 모두 고르면 고르지 않은 것과 같다", () => {
    expect(validateChannelConditions({ channels: ["airbnb", "booking", "direct", "other"] })).toEqual({});
  });

  it.each([
    ["모르는 키", { vip: true }],
    ["아는 키 + 모르는 키", { minNights: 2, guestName: "x" }],
    ["모르는 출처", { channels: ["expedia"] }],
    ["출처가 배열 아님", { channels: "airbnb" }],
    ["박 수 0", { minNights: 0 }],
    ["박 수 소수", { minNights: 1.5 }],
    ["박 수 너무 큼", { maxNights: 366 }],
    ["박 수 글자", { minNights: "2" }],
    ["금액 음수", { minAmount: -1 }],
    ["금액 무한", { maxAmount: Number.POSITIVE_INFINITY }],
    ["박 수 뒤집힘", { minNights: 5, maxNights: 2 }],
    ["금액 뒤집힘", { minAmount: 10, maxAmount: 5 }],
    ["배열", []],
    ["글자", "all"],
  ])("%s → 거절", (_, raw) => {
    expect(validateChannelConditions(raw)).toBeNull();
    expect(parseChannelConditions(raw)).toBeNull();
  });

  it("조건 키 목록은 다섯 개 — 늘리면 DB 함수(notification_channel_conditions_ok)도 같이", () => {
    expect([...CHANNEL_CONDITION_KEYS]).toEqual(["channels", "minNights", "maxNights", "minAmount", "maxAmount"]);
  });
});

describe("조건 맞추기 — 모두 맞아야(AND)", () => {
  const facts = { channel: "airbnb" as const, nights: 3, amount: 30000 };
  it("빈 조건은 늘 맞는다(사실을 몰라도)", () => {
    expect(matchesChannelConditions({}, { channel: null, nights: null, amount: null })).toBe(true);
  });
  it.each([
    [{ channels: ["airbnb" as const] }, true],
    [{ channels: ["booking" as const, "direct" as const] }, false],
    [{ minNights: 3 }, true],
    [{ minNights: 4 }, false],
    [{ maxNights: 2 }, false],
    [{ minAmount: 30000, maxAmount: 30000 }, true],
    [{ minAmount: 30001 }, false],
    [{ channels: ["airbnb" as const], minNights: 2, maxAmount: 10000 }, false],
  ])("%j → %s", (conditions, expected) => {
    expect(matchesChannelConditions(conditions, facts)).toBe(expected);
  });
  it("조건이 걸렸는데 그 사실을 모르면 보내지 않는다", () => {
    const unknown = { channel: null, nights: null, amount: null };
    expect(matchesChannelConditions({ channels: ["airbnb"] }, unknown)).toBe(false);
    expect(matchesChannelConditions({ minNights: 1 }, unknown)).toBe(false);
    expect(matchesChannelConditions({ maxAmount: 10 }, unknown)).toBe(false);
  });
});

describe("건물 범위 · 언어 · 키", () => {
  it("빈 목록 = 모든 건물, 골랐으면 그 건물만 · 건물 모르는 사건은 빠진다", () => {
    expect(matchesBuildingScope([], null)).toBe(true);
    expect(matchesBuildingScope([B1], B1)).toBe(true);
    expect(matchesBuildingScope([B1], B2)).toBe(false);
    expect(matchesBuildingScope([B1], null)).toBe(false);
  });

  it("언어: 구독 → 회사 기본 → ko", () => {
    expect(resolveChannelLocale("en", "ja")).toBe("en");
    expect(resolveChannelLocale(null, "ja")).toBe("ja");
    expect(resolveChannelLocale("fr", "ja")).toBe("ja");
    expect(resolveChannelLocale(undefined, "zz")).toBe("ko");
    expect(resolveChannelLocale(null, null)).toBe("ko");
  });

  it("키: 받는 사람별 키는 받는 사람 id 를 떼어 한 줄로 · 빈 키는 사건 + 원본 · 200자까지", () => {
    expect(channelDedupeKey({ eventKey: "e.x", sourceId: "s", dedupeKey: "order:1" })).toBe("order:1");
    expect(channelDedupeKey({ eventKey: "e.x", sourceId: "s", dedupeKey: "order:1:u-1", dedupeKeyExact: true, recipientUserIds: ["u-1"] })).toBe("order:1");
    expect(channelDedupeKey({ eventKey: "e.x", sourceId: "s", dedupeKey: "order:1:u-1", recipientUserIds: ["u-1"] })).toBe("order:1:u-1");
    expect(channelDedupeKey({ eventKey: "e.x", sourceId: "s", dedupeKey: "  " })).toBe("e.x:s");
    expect(channelDedupeKey({ eventKey: "e.x", sourceId: "s", dedupeKey: "k".repeat(500) })).toHaveLength(200);
  });

  it("키: 사람마다 한 번씩 들어오는 같은 글(청소 늦음 · 지각)은 회사 · 하루(+ 건물) 한 줄로 접는다", () => {
    const perPerson = { sourceId: "s", dedupeKey: "cleaning.overdue:2026-12-21:u-1", dayKey: "2026-12-21" };
    expect(channelDedupeKey({ eventKey: "cleaning.overdue", ...perPerson })).toBe("cleaning.overdue:2026-12-21");
    expect(channelDedupeKey({ eventKey: "cleaning.overdue", ...perPerson, dedupeKey: "cleaning.overdue:2026-12-21:u-2" })).toBe("cleaning.overdue:2026-12-21");
    expect(channelDedupeKey({ eventKey: "cleaning.overdue", ...perPerson, buildingId: B1 })).toBe(`cleaning.overdue:2026-12-21:${B1}`);
    expect(channelDedupeKey({ eventKey: "attendance.late", ...perPerson })).toBe("attendance.late:2026-12-21");
    // 날짜를 모르면 접지 않는다 · 다른 사건은 그대로
    expect(channelDedupeKey({ eventKey: "attendance.late", ...perPerson, dayKey: "어제" })).toBe(perPerson.dedupeKey);
    expect(channelDedupeKey({ eventKey: "reservation.new", ...perPerson })).toBe(perPerson.dedupeKey);
  });

  it("id 모양 검사는 한 가지(느슨하게) — 버전 자리를 따지지 않는다", () => {
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuid("99999999-0000-0000-0000-000000000009")).toBe(true);
    expect(isUuid("AAAAAAAA-0000-4000-8000-0000000000A1")).toBe(true);
    expect(isUuid("h-1")).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(1)).toBe(false);
  });

  it("제공자는 목록에 있는 것만", () => {
    expect(isChannelProvider("slack")).toBe(true);
    expect(isChannelProvider("fax")).toBe(false);
    expect(isChannelProvider(null)).toBe(false);
  });
});

describe("채널에 걸 수 있는 사건", () => {
  it.each([
    "leave.decided",
    "order.processed",
    "order.rejected",
    "attendance.correction_decided",
    "attendance.missing_clock_out",
    "task.assigned",
    "mention",
    "summary.morning",
    "member.tier_changed",
    "residence_card.expiring",
    "announcement.published",
  ])("본인 · 개인에게만 가는 %s 은 걸 수 없다", (key) => {
    expect(catalogEntry(key)).toBeDefined();
    expect(isChannelEligibleEvent(key)).toBe(false);
  });

  it.each([
    "guest_message.ai_handoff",
    "reservation.new",
    "reservation.cancelled",
    "reservation.same_day_new",
    "reservation.same_day_cancel",
    "maintenance.urgent",
    "system.automation_failed",
    "system.health_alert",
  ])("%s 은 걸 수 있다", (key) => {
    expect(isChannelEligibleEvent(key)).toBe(true);
  });

  it("모르는 키는 걸 수 없다", () => {
    expect(isChannelEligibleEvent("zzz.unknown")).toBe(false);
    expect(isChannelEligibleEvent("*")).toBe(false);
  });

  it("묶음으로 나눈 사건 = 걸 수 있는 사건 전부(빠지는 사건 없음) · 빈 묶음 없음", () => {
    const grouped = groupChannelEvents().flatMap((g) => g.events.map((e) => e.key));
    expect(grouped.sort()).toEqual(channelEligibleEntries().map((e) => e.key).sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const g of groupChannelEvents()) expect(g.events.length).toBeGreaterThan(0);
    expect(groupChannelEvents(() => false)).toEqual([]);
  });

  it("걸 수 있는 사건은 모두 세 언어 제목이 있다(채널 글의 굵은 줄)", () => {
    for (const locale of locales) {
      const dictionary = getDictionary(locale);
      for (const entry of channelEligibleEntries()) {
        expect({ locale, key: entry.key, label: !!channelEventTitle(dictionary, locale, entry.key) }).toEqual({ locale, key: entry.key, label: true });
      }
    }
  });

  it("조건은 예약 사건에만", () => {
    expect(eventSupportsConditions("reservation.new")).toBe(true);
    expect(eventSupportsConditions("maintenance.urgent")).toBe(false);
  });

  it("추천 묶음은 카탈로그에 있는 · 걸 수 있는 사건만 담는다", () => {
    const known = new Set(NOTIFICATION_CATALOG.map((e) => e.key));
    for (const bundle of CHANNEL_BUNDLES) {
      const keys = channelBundleEvents(bundle);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(known.has(key)).toBe(true);
        expect(isChannelEligibleEvent(key)).toBe(true);
      }
    }
  });
});

describe("시스템 사건의 채널 글 — 고정 제목 한 줄만", () => {
  const SECRET_ERROR = "relation secret_table does not exist";
  const STAFF = "김직원";
  const BOOKING = "HMABCD1234";
  const failures = [
    { kind: "send_failed", jobKey: "daily_report", date: "2026-12-20", sent: 1, failed: 2 },
    { kind: "result_unknown", jobKey: "cleaning_list", date: "2026-12-20", sent: 1, unknown: 1 },
    { kind: "not_sent", jobKey: "daily_report", date: "2026-12-20" },
    { kind: "gate_stale", jobKey: "cleaning_list", date: "2026-12-20", lastSyncAt: null },
    { kind: "error", jobKey: "daily_report", error: SECRET_ERROR, requestedBy: STAFF },
    { kind: "data_issue", date: "2026-12-20", issues: [{ code: "A-201", bookingId: BOOKING }] },
  ];
  const alerts = [
    { kind: "webhook_silent", key: "k", lastAt: "2026-12-20T00:00:00Z", hours: 7 },
    { kind: "reconcile_stale", key: "k", lastAt: null, hours: null },
    { kind: "reconcile_failed", key: "k", at: "2026-12-20T00:00:00Z", error: SECRET_ERROR },
    { kind: "price_failed", key: "k", at: "2026-12-20T00:00:00Z", requestedBy: STAFF, failedRooms: 3, error: SECRET_ERROR },
    { kind: "price_stuck", key: "k", at: "2026-12-20T00:00:00Z", minutes: 40, status: "running" },
    { kind: "reviews_stale", key: "k", lastAt: "2026-12-10T00:00:00Z", days: 4 },
  ];

  it.each(locales)("%s: 오류 원문 · 누른 직원 이름 · 예약 번호 목록이 없다", (locale) => {
    const dictionary = getDictionary(locale);
    const cases = [
      ...failures.map((detail) => ["system.automation_failed", detail] as const),
      ...alerts.map((detail) => ["system.health_alert", detail] as const),
    ];
    for (const [eventKey, detail] of cases) {
      const text = channelEventHook(eventKey)?.detail?.({ detail }, dictionary, { today: "2026-12-21", timeZone: "Asia/Tokyo" });
      expect(text, `${eventKey}:${detail.kind}`).toBeTruthy();
      expect(text).not.toContain("\n");
      for (const banned of [SECRET_ERROR, "secret_table", STAFF, BOOKING]) expect(text).not.toContain(banned);
    }
  });

  it("모양이 깨진 payload 는 덧붙임 없이(제목만) 나간다", () => {
    const dictionary = getDictionary("ko");
    for (const detail of [null, "x", [], { kind: "error", jobKey: "zzz", error: "e" }, { kind: "send_failed", jobKey: "daily_report" }, { kind: "price_failed", key: "k" }]) {
      expect(channelEventHook("system.automation_failed")?.detail?.({ detail }, dictionary, { today: "2026-12-21", timeZone: "Asia/Tokyo" }) ?? null).toBeNull();
      expect(channelEventHook("system.health_alert")?.detail?.({ detail }, dictionary, { today: "2026-12-21", timeZone: "Asia/Tokyo" }) ?? null).toBeNull();
    }
  });
});

describe("퍼뜨리기(fanOutToChannels)", () => {
  let db: ReturnType<typeof createFakeSlackDb>;
  const service = () => db.client as never;
  const queue = () => db.tables.notification_slack_queue;
  let warned: string[] = [];
  const sub = (org: string, channelId: string, eventKey: string, extra: Record<string, unknown> = {}) => {
    const channels = db.tables.notification_channels;
    if (!channels.some((c) => c.id === channelId)) channels.push({ id: channelId, organization_id: org, provider: "slack", provider_ref: channelId });
    db.tables.notification_channel_subscriptions.push({ organization_id: org, channel_id: channelId, event_key: eventKey, building_ids: [], locale: null, conditions: {}, ...extra });
  };
  const input = (over: Record<string, unknown> = {}) => ({
    organizationId: ORG_A,
    eventKey: "reservation.new",
    sourceType: "reservation",
    sourceId: RES,
    dedupeKey: `reservation.new:${RES}`,
    href: "/mobile/calendar",
    payload: { roomLabel: "A-201" },
    ...over,
  });

  beforeEach(() => {
    db = createFakeSlackDb();
    Object.assign(db.tables, {
      notification_channels: [],
      notification_channel_subscriptions: [],
      notification_slack_queue: [],
      reservations: [],
      notifications: [],
      organization_features: [],
    });
    // 두 회사 모두 Slack 을 연결해 둔 상태(봇 토큰 비밀 있음).
    db.putSecret(ORG_A, "slack.bot_token", "xoxb-a");
    db.putSecret(ORG_B, "slack.bot_token", "xoxb-b");
    state.members = [];
    warned = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warned.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  });

  it("사건을 건 채널마다 한 줄 · 여러 번 불러도 늘지 않는다 · 다른 회사 구독은 건드리지 않는다", async () => {
    sub(ORG_A, "ch-1", "reservation.new");
    sub(ORG_A, "ch-2", "reservation.new");
    sub(ORG_A, "ch-3", "reservation.cancelled");
    sub(ORG_B, "ch-b", "reservation.new");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 2, matched: 2, failed: false });
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 2, failed: false });
    expect(queue().map((r) => [r.organization_id, r.channel_id]).sort()).toEqual([[ORG_A, "ch-1"], [ORG_A, "ch-2"]]);
    expect(queue()[0]).toMatchObject({
      event_key: "reservation.new",
      dedupe_key: `reservation.new:${RES}`,
      source_type: "reservation",
      source_id: RES,
      href: "/mobile/calendar",
      payload: { eventKey: "reservation.new", roomLabel: "A-201" },
    });
  });

  it("다른 사건 키(같은 원본)는 따로 한 줄", async () => {
    sub(ORG_A, "ch-1", "reservation.new");
    sub(ORG_A, "ch-1", "reservation.cancelled");
    await fanOutToChannels(service(), input());
    await fanOutToChannels(service(), input({ eventKey: "reservation.cancelled", dedupeKey: `reservation.cancelled:${RES}` }));
    expect(queue()).toHaveLength(2);
  });

  it("건물 범위: 고른 건물의 사건만 · 건물 모르는 사건은 범위 없는 채널만", async () => {
    sub(ORG_A, "ch-all", "reservation.new");
    sub(ORG_A, "ch-b1", "reservation.new", { building_ids: [B1] });
    sub(ORG_A, "ch-b2", "reservation.new", { building_ids: [B2] });
    await fanOutToChannels(service(), input({ buildingId: B1 }));
    expect(queue().map((r) => r.channel_id).sort()).toEqual(["ch-all", "ch-b1"]);
    await fanOutToChannels(service(), input({ dedupeKey: "other", buildingId: null }));
    expect(queue().filter((r) => r.dedupe_key === "other").map((r) => r.channel_id)).toEqual(["ch-all"]);
  });

  it("조건: 예약 사실(출처 · 박 수 · 금액)을 자기 회사 예약에서 읽어 맞는 채널만", async () => {
    db.tables.reservations.push({
      id: RES, organization_id: ORG_A, source: "Airbnb", check_in_date: "2026-12-20", check_out_date: "2026-12-23", raw_payload: { price: 45000 }, last_known_amount: null,
    });
    sub(ORG_A, "ch-airbnb", "reservation.new", { conditions: { channels: ["airbnb"] } });
    sub(ORG_A, "ch-booking", "reservation.new", { conditions: { channels: ["booking"] } });
    sub(ORG_A, "ch-long", "reservation.new", { conditions: { minNights: 4 } });
    sub(ORG_A, "ch-big", "reservation.new", { conditions: { minNights: 3, minAmount: 40000 } });
    sub(ORG_A, "ch-broken", "reservation.new", { conditions: { zzz: 1 } });
    sub(ORG_A, "ch-any", "reservation.new");
    await fanOutToChannels(service(), input());
    expect(queue().map((r) => r.channel_id).sort()).toEqual(["ch-airbnb", "ch-any", "ch-big"]);
  });

  it("조건이 걸렸는데 예약이 다른 회사 것 · 없는 것이면 조건 걸린 채널은 받지 않는다", async () => {
    db.tables.reservations.push({ id: RES, organization_id: ORG_B, source: "Airbnb", check_in_date: "2026-12-20", check_out_date: "2026-12-23", raw_payload: {}, last_known_amount: 1 });
    sub(ORG_A, "ch-airbnb", "reservation.new", { conditions: { channels: ["airbnb"] } });
    sub(ORG_A, "ch-any", "reservation.new");
    await fanOutToChannels(service(), input());
    expect(queue().map((r) => r.channel_id)).toEqual(["ch-any"]);
  });

  it("예약 사건은 원본 종류가 예약이 아니어도 payload 의 예약 id 로 조건을 본다", async () => {
    db.tables.reservations.push({
      id: RES, organization_id: ORG_A, source: "Airbnb", check_in_date: "2026-12-20", check_out_date: "2026-12-23", raw_payload: { price: 45000 }, last_known_amount: null,
    });
    sub(ORG_A, "ch-airbnb", "reservation.new", { conditions: { channels: ["airbnb"] } });
    sub(ORG_A, "ch-booking", "reservation.new", { conditions: { channels: ["booking"] } });
    await fanOutToChannels(service(), input({ sourceType: "booking_notice", sourceId: "notice-1", payload: { reservationId: RES } }));
    expect(queue().map((r) => r.channel_id)).toEqual(["ch-airbnb"]);
    expect(warned.some((line) => line.includes("conditions_not_evaluable"))).toBe(false);
  });

  it("조건을 볼 수 없으면(예약 id 없음 · 예약 못 읽음) 보내지 않고 남긴다", async () => {
    sub(ORG_A, "ch-airbnb", "reservation.new", { conditions: { channels: ["airbnb"] } });
    await fanOutToChannels(service(), input({ sourceType: "booking_notice", sourceId: "notice-1", payload: {} }));
    expect(queue()).toHaveLength(0);
    expect(warned.some((line) => line.includes("conditions_not_evaluable") && line.includes("no_reservation"))).toBe(true);
    warned = [];
    await fanOutToChannels(service(), input());
    expect(queue()).toHaveLength(0);
    expect(warned.some((line) => line.includes("conditions_not_evaluable") && line.includes("reservation_read_failed"))).toBe(true);
  });

  it("연결이 없는 회사는 줄을 만들지 않고 남긴다 · 그 자리의 회사 웹훅 비밀만 있어도 연결로 본다", async () => {
    db.secrets.clear();
    db.tables.organization_secret_refs = [];
    sub(ORG_A, "ch-1", "reservation.new");
    sub(ORG_A, "ch-2", "reservation.new");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 0, failed: false });
    expect(warned.some((line) => line.includes("skipped_not_connected"))).toBe(true);
    db.putSecret(ORG_A, "slack.webhook.ch-2", "https://hooks.example/x");
    expect((await fanOutToChannels(service(), input())).queued).toBe(1);
    expect(queue().map((r) => r.channel_id)).toEqual(["ch-2"]);
    // 다른 회사의 비밀은 연결로 치지 않는다
    db.putSecret(ORG_B, "slack.webhook.ch-1", "https://hooks.example/y");
    expect((await fanOutToChannels(service(), input({ dedupeKey: "k2" }))).queued).toBe(1);
  });

  it("회사가 그 기능을 끈 뒤에는 남아 있는 구독으로 보내지 않는다 · 켜 두면 보낸다", async () => {
    const key = channelEligibleEntries().map((e) => e.key).find((k) => eventSource(k) === "work_report");
    expect(key).toBeDefined();
    sub(ORG_A, "ch-1", key!);
    const call = (dedupeKey: string) => fanOutToChannels(service(), input({ eventKey: key, sourceType: "daily_report", sourceId: null, dedupeKey }));
    db.tables.organization_features.push({ organization_id: ORG_A, feature_key: "work_report", enabled: false });
    expect(await call("d1")).toEqual({ queued: 0, matched: 0, failed: false });
    db.tables.organization_features = [
      { organization_id: ORG_A, feature_key: "tasks", enabled: true },
      { organization_id: ORG_A, feature_key: "work_report", enabled: true },
      { organization_id: ORG_B, feature_key: "work_report", enabled: false },
    ];
    expect((await call("d2")).queued).toBe(1);
  });

  it("걸 수 없는 사건은 구독 줄이 있어도 읽지도 넣지도 않는다", async () => {
    sub(ORG_A, "ch-1", "leave.decided");
    expect(await fanOutToChannels(service(), input({ eventKey: "leave.decided" }))).toEqual({ queued: 0, matched: 0, failed: false });
    expect(db.calls).toEqual([]);
  });

  it("읽기 · 쓰기 실패는 던지지 않고 failed", async () => {
    sub(ORG_A, "ch-1", "reservation.new");
    db.failWrites.add("notification_slack_queue");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 1, failed: true });
    db.failWrites.clear();
    db.failTables.add("notification_channel_subscriptions");
    expect(await fanOutToChannels(service(), input())).toEqual({ queued: 0, matched: 0, failed: true });
  });

  describe("엔진 입구(enqueueNotification)", () => {
    const enqueue = (over: Record<string, unknown> = {}) =>
      enqueueNotification(service(), {
        organizationId: ORG_A,
        eventKey: "reservation.new",
        sourceType: "reservation",
        sourceId: RES,
        dedupeKey: `reservation.new:${RES}`,
        title: "t",
        body: "b",
        href: "/mobile/calendar",
        payload: {},
        ...over,
      } as never);

    it("받는 직원이 0명이어도 채널 줄은 생긴다 · 사람 알림 줄은 없다", async () => {
      sub(ORG_A, "ch-1", "reservation.new");
      const result = await enqueue();
      expect(result.status).not.toBe("failed");
      expect(queue()).toHaveLength(1);
      expect(db.tables.notifications).toHaveLength(0);
    });

    it("같은 사건을 두 번 넣어도 채널 줄은 하나", async () => {
      sub(ORG_A, "ch-1", "reservation.new");
      await enqueue();
      await enqueue();
      expect(queue()).toHaveLength(1);
    });

    it("본인에게 가는 사본(audience: self)은 채널에 넣지 않는다 — 관리자 쪽 한 번만", async () => {
      sub(ORG_A, "ch-1", "attendance.abnormal_session");
      const call = (audience: string) =>
        enqueue({ eventKey: "attendance.abnormal_session", sourceType: "attendance", dedupeKey: `abnormal:s1:${audience}`, payload: { audience } });
      await call("self");
      expect(queue()).toHaveLength(0);
      const result = await call("admins");
      expect(queue()).toHaveLength(1);
      expect(result.channelQueued).toBe(1);
    });

    it("skipChannels: 채널 줄만 빠지고 직원 쪽 결과는 같다(당일 취소의 오래된 취소)", async () => {
      sub(ORG_A, "ch-1", "reservation.same_day_cancel");
      const call = (skipChannels?: boolean) =>
        enqueue({ eventKey: "reservation.same_day_cancel", dedupeKey: `reservation_same_day_cancel:${RES}`, skipChannels });
      const old = await call(true);
      expect(queue()).toHaveLength(0);
      expect(old.channelQueued).toBeUndefined();
      const fresh = await call();
      expect(queue()).toHaveLength(1);
      expect(fresh.channelQueued).toBe(1);
      expect({ ...fresh, channelQueued: undefined }).toEqual({ ...old, channelQueued: undefined });
    });

    it("사람마다 들어오는 청소 늦음은 채널에 하루 한 줄", async () => {
      sub(ORG_A, "ch-1", "cleaning.overdue");
      for (const user of ["u-1", "u-2", "u-3"]) {
        await enqueue({ eventKey: "cleaning.overdue", sourceType: "cleaning", sourceId: null, dedupeKey: `cleaning.overdue:2026-12-21:${user}`, payload: { dayKey: "2026-12-21" } });
      }
      expect(queue().map((r) => r.dedupe_key)).toEqual(["cleaning.overdue:2026-12-21"]);
    });

    it("넘기기 단계(②·③)로 다시 부를 때는 채널에 또 넣지 않는다", async () => {
      sub(ORG_A, "ch-1", "maintenance.urgent");
      await enqueueNotification(
        service(),
        { organizationId: ORG_A, eventKey: "maintenance.urgent", sourceType: "maintenance", sourceId: RES, dedupeKey: "m:1", title: "t", body: "b", href: "/mobile/maintenance", payload: {} } as never,
        { step: 2, incidentId: "inc-1" } as never,
      );
      expect(queue()).toHaveLength(0);
    });

    it("본인에게만 가는 사건 · 모르는 사건은 채널 표를 읽지도 않는다", async () => {
      sub(ORG_A, "ch-1", "leave.decided");
      await enqueue({ eventKey: "leave.decided" });
      expect((await enqueue({ eventKey: "zzz.unknown" })).status).toBe("skipped");
      expect(db.calls.filter((c) => c.startsWith("notification_channel_subscriptions") || c.startsWith("notification_slack_queue"))).toEqual([]);
    });

    it("채널 쪽 읽기가 실패해도 직원 알림 흐름은 그대로 간다(던지지 않음)", async () => {
      db.failTables.add("notification_channel_subscriptions");
      await expect(enqueue()).resolves.toBeDefined();
    });
  });
});
