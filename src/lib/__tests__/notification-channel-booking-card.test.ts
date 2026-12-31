import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));
vi.mock("@/lib/buildings/catalog", () => {
  const empty = { byKey: {}, byName: {} };
  return { getOrgBuildingNames: async () => empty, getOrgBuildingNameSets: async () => ({ en: empty, ja: empty, ko: empty }) };
});

import { catalogEntry } from "@/lib/notifications/catalog";
import { runSlackQueue } from "@/lib/notifications/slack-sender";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

/**
 * 0-I ①-b 「예약 정보 포함」 — 대기열 줄 하나가 카드로 가는지 짧은 글로 가는지(실제 보내기 경로 `runSlackQueue`).
 * 카드 = 채널이 켰고 사건이 예약 알림(취소 · 당일 취소 · 당일 새 예약)일 때만. 예약은 그 줄의 회사 안에서만 읽는다.
 * 카드 언어 = 구독의 발송 언어, 금액 = 회사 통화, 취소 시각 = 회사 시간대. 카드를 거절당하면 같은 내용을 글로.
 */

const ORG_A = "aaaaaaaa-0000-4000-8000-0000000000a1"; // ko · 엔 통화 회사
const ORG_B = "bbbbbbbb-0000-4000-8000-0000000000b2"; // en · 달러 통화 회사
const RES_A = "a0000000-0000-4000-8000-00000000000a";
const RES_B = "b0000000-0000-4000-8000-00000000000b";
const TOKEN = "xoxb-aaaa-SECRETTOKENA";
const BASE = "https://foldy.example";
const NOW = Date.parse("2026-12-15T01:10:00.000Z");
const SLOT = "automation.front";
const YEN = String.fromCharCode(0xa5);

type Row = Record<string, unknown>;
const slack = createSlackFetchMock();
const queueRows = () => h.db.tables.notification_slack_queue as Row[];
let logged: string[] = [];

function addOrg(id: string, locale: string, currency: string, timezone: string) {
  h.db.tables.organizations.push({ id, timezone, currency_code: currency, country_code: "ZZ", default_locale: locale });
  h.db.tables.organization_integrations.push({ id: `int-${id}`, organization_id: id, provider: "slack", purpose: "workspace", method: "oauth", status: "connected", external_account_id: `T${id.slice(0, 4)}` });
  h.db.putSecret(id, "slack.bot_token", TOKEN);
  h.db.tables.organization_slack_targets.push({ organization_id: id, target: SLOT, channel_id: `C-${id.slice(0, 2)}`, enabled: true, status: "ok", last_success_at: null, last_error_at: null, last_error_code: null });
}

function addChannel(org: string, includeBooking: boolean, eventKey: string, locale: string | null = null) {
  const id = `ch-${org.slice(0, 2)}`;
  (h.db.tables.notification_channels as Row[]).push({ id, organization_id: org, provider: "slack", provider_ref: SLOT, display_name: null, include_booking_details: includeBooking });
  (h.db.tables.notification_channel_subscriptions as Row[]).push({ id: `sub-${org.slice(0, 2)}`, organization_id: org, channel_id: id, event_key: eventKey, building_ids: [], locale, conditions: {} });
  return id;
}

function addReservation(org: string, id: string, over: Row = {}) {
  (h.db.tables.reservations as Row[]).push({
    id,
    organization_id: org,
    property_name: "Sample Tower",
    room_label: "302",
    guest_name: "PRIVATE GUEST",
    status: "cancelled",
    check_in_date: "2026-12-20",
    check_out_date: "2026-12-23",
    updated_at: "2026-12-15T01:00:00.000Z",
    last_known_amount: 449_550,
    original_reservation_id: "HMBOOKING77",
    rp_price: 0,
    rp_numAdult: 2,
    rp_referer: "Airbnb",
    rp_cancelTime: "2026-12-15T01:00:00Z",
    ...over,
  });
}

function enqueue(org: string, channelId: string, eventKey: string, reservationId: string, payload: Row = {}) {
  queueRows().push({
    id: `q-${queueRows().length + 1}`,
    organization_id: org,
    channel_id: channelId,
    event_key: eventKey,
    source_type: "reservation",
    source_id: reservationId,
    dedupe_key: `reservation:${reservationId}`,
    payload: { eventKey, reservationId, roomLabel: "302", checkInDate: "2026-12-20", guestName: "PRIVATE GUEST", ...payload },
    href: "/mobile/calendar",
    status: "queued",
    attempts: 0,
    next_attempt_at: "2026-12-15T01:00:00.000Z",
    locked_at: null,
    last_error: null,
    sent_at: null,
  });
}

const run = () => runSlackQueue(h.db.client as never, { deadline: NOW + 30_000, clock: () => NOW, baseUrl: BASE });
const posts = () => slack.requests.filter((r) => r.url.includes("chat.postMessage")).map((r) => Object.fromEntries(new URLSearchParams(r.body)));

beforeEach(() => {
  // 날짜 글은 올해가 아니면 연도를 붙인다 — 오늘 날짜도 NOW 로 고정해 해가 바뀌어도 같은 결과.
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  h.db = createFakeSlackDb();
  Object.assign(h.db.tables, {
    organizations: [],
    notification_slack_queue: [],
    notification_channels: [],
    notification_channel_subscriptions: [],
    reservations: [],
    properties: [],
  });
  h.db.rpcHandlers.set("notification_slack_handoff_refill", () => ({ data: [], error: null }));
  h.db.rpcHandlers.set("notification_slack_claim", () => {
    const due = queueRows().filter((r) => r.status === "queued");
    for (const r of due) Object.assign(r, { status: "sending", attempts: Number(r.attempts) + 1 });
    return { data: due.map((r) => ({ ...r })), error: null };
  });
  h.db.rpcHandlers.set("notification_slack_finish", (args) => {
    const row = queueRows().find((r) => r.id === args.p_id);
    if (!row) return { data: "missing", error: null };
    const status = args.p_result === "sent" ? "sent" : args.p_result === "skipped" ? "skipped" : args.p_permanent ? "failed" : "queued";
    Object.assign(row, { status, last_error: args.p_error ?? null });
    return { data: status === "queued" ? "retry" : status, error: null };
  });
  h.db.rpcHandlers.set("notification_slack_release", () => ({ data: 0, error: null }));
  slack.reset();
  resetPlatformHomeWarningForTests();
  vi.stubGlobal("fetch", vi.fn(slack.fetchMock));
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
  addOrg(ORG_A, "ko", "JPY", "Asia/Seoul");
  addOrg(ORG_B, "en", "USD", "America/New_York");
});

afterEach(() => {
  vi.useRealTimers();
  for (const line of logged) for (const secret of [TOKEN, "PRIVATE GUEST", "HMBOOKING77"]) expect(line).not.toContain(secret);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("카드로 가는 경우", () => {
  it("켬 + 예약 취소 → 카드: 손님 이름 · 금액(회사 통화) · 채널 예약 번호 · 예약 바로가기", async () => {
    addReservation(ORG_A, RES_A);
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A);
    expect(await run()).toMatchObject({ sent: 1 });
    const [post] = posts();
    const blocks = JSON.parse(post.blocks) as Array<{ type: string; text?: { text: string } }>;
    expect(blocks[0].type).toBe("header");
    expect(blocks[0].text?.text).toBe("❌ 취소 · Sample Tower");
    expect(post.blocks).toContain("PRIVATE GUEST");
    expect(post.blocks).toContain("HMBOOKING77");
    expect(post.blocks).toContain(`${YEN}449,550`);
    expect(post.blocks).toContain("12/20(일) → 23(수) · 3박");
    expect(post.blocks).toContain(`${BASE}/go/reservation/${RES_A}`);
    expect(post.blocks).not.toContain("/mobile");
    // 취소 시각은 회사 시간대(UTC 01:00 = 서울 10:00)
    expect(post.blocks).toContain("10:00");
    expect(post.text).toContain("❌ 취소 · Sample Tower");
    expect(post.text).toContain(`${YEN}449,550`);
  });

  // ⓐ 2026-12-22 — 실제로 보내는 길은 꼭 회사 시간대를 넘긴다. 「시간대가 없으면 취소 시각을 뺀다」는 미리보기 전용.
  it("보내는 취소 카드에는 취소 시각이 있다 — 도쿄 회사는 도쿄 시각(지금과 같은 결과)", async () => {
    const ORG_T = "cccccccc-0000-4000-8000-0000000000c3";
    const RES_T = "c0000000-0000-4000-8000-00000000000c";
    addOrg(ORG_T, "ko", "JPY", "Asia/Tokyo");
    addReservation(ORG_T, RES_T);
    enqueue(ORG_T, addChannel(ORG_T, true, "reservation.cancelled"), "reservation.cancelled", RES_T);
    expect(await run()).toMatchObject({ sent: 1 });
    expect(posts()[0].blocks).toContain("취소 12/15(화) 10:00");
  });

  it.each(["reservation.same_day_cancel", "reservation.same_day_new"])("켬 + %s → 카드", async (eventKey) => {
    addReservation(ORG_A, RES_A, eventKey === "reservation.same_day_new" ? { status: "confirmed", rp_price: 30_000, rp_cancelTime: null } : {});
    enqueue(ORG_A, addChannel(ORG_A, true, eventKey), eventKey, RES_A);
    expect(await run()).toMatchObject({ sent: 1 });
    const blocks = JSON.parse(posts()[0].blocks) as Array<{ type: string; text?: { text: string } }>;
    expect(blocks[0].type).toBe("header");
    expect(blocks[0].text?.text.startsWith(eventKey === "reservation.same_day_new" ? "🟢" : "❌")).toBe(true);
  });

  it("카드 언어 = 구독의 발송 언어(ja) — 회사 기본 언어(ko)가 아니다", async () => {
    addReservation(ORG_A, RES_A);
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled", "ja"), "reservation.cancelled", RES_A);
    await run();
    expect(posts()[0].blocks).toContain("キャンセル");
    expect(posts()[0].blocks).toContain("3泊");
  });

  it("다른 통화 · 시간대 회사 — 그 회사 값으로(엔 · 도쿄를 박지 않는다)", async () => {
    addReservation(ORG_B, RES_B, { last_known_amount: 1200 });
    enqueue(ORG_B, addChannel(ORG_B, true, "reservation.cancelled"), "reservation.cancelled", RES_B);
    await run();
    const [post] = posts();
    expect(post.blocks).toContain("$1,200.00");
    expect(post.blocks).not.toContain(YEN);
    expect(post.blocks).toContain("Cancellation");
    // UTC 01:00 = 뉴욕 전날 20:00
    expect(post.blocks).toContain("20:00");
  });

  it("방 이름은 회사 데이터 그대로 — 다른 회사의 「가부키초」 방에 첫 고객 접두어(K…)를 붙이지 않는다", async () => {
    addReservation(ORG_B, RES_B, { property_name: "가부키초", room_label: "가부키초 302" });
    enqueue(ORG_B, addChannel(ORG_B, true, "reservation.cancelled", "ko"), "reservation.cancelled", RES_B);
    await run();
    const [post] = posts();
    expect(post.text).toContain("가부키초 302 · ");
    expect(post.blocks).toContain("302");
    expect(JSON.stringify(post)).not.toContain("K302");
  });

  it("건물 = 방(독채)이면 객실 칸이 없다", async () => {
    addReservation(ORG_A, RES_A, { property_name: "Whole House", room_label: "Whole House" });
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A);
    await run();
    expect(posts()[0].blocks).not.toContain("*객실*");
    expect(posts()[0].text.startsWith("❌ 취소 · Whole House · ")).toBe(true);
  });

  it("payload 에 예약 id 가 없으면 줄의 source_id 로 읽는다", async () => {
    addReservation(ORG_A, RES_A);
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A, { reservationId: undefined });
    await run();
    expect(posts()[0].blocks).toContain("HMBOOKING77");
  });
});

describe("짧은 글로 가는 경우", () => {
  const expectShort = (post: Record<string, string>) => {
    expect(post.blocks).not.toContain('"header"');
    for (const hidden of ["PRIVATE GUEST", "HMBOOKING77", "449,550", "/go/reservation"]) expect(JSON.stringify(post)).not.toContain(hidden);
  };

  it("끔(기본) + 예약 취소 → 고정 제목 + 방 코드 · 날짜(보내는 언어)만", async () => {
    addReservation(ORG_A, RES_A);
    enqueue(ORG_A, addChannel(ORG_A, false, "reservation.cancelled"), "reservation.cancelled", RES_A);
    expect(await run()).toMatchObject({ sent: 1 });
    expect(posts()[0].text).toBe("예약 취소 · 302 · 12월 20일(일)");
    expectShort(posts()[0]);
    expect(h.db.calls.some((call) => call.includes("reservations"))).toBe(false);
  });

  it("켜 있어도 예약 알림이 아닌 사건은 짧은 글", async () => {
    const eventKey = "reservation.new";
    expect(catalogEntry(eventKey)?.channelEligible).toBe(true);
    addReservation(ORG_A, RES_A, { status: "confirmed" });
    enqueue(ORG_A, addChannel(ORG_A, true, eventKey), eventKey, RES_A);
    expect(await run()).toMatchObject({ sent: 1 });
    expectShort(posts()[0]);
  });

  it("다른 회사의 예약 id 가 실려 와도 읽지 않는다 → 짧은 글", async () => {
    addReservation(ORG_B, RES_B);
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_B);
    expect(await run()).toMatchObject({ sent: 1 });
    expectShort(posts()[0]);
  });

  it("예약이 지워졌으면 짧은 글로 보낸다(알림을 버리지 않는다)", async () => {
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A);
    expect(await run()).toMatchObject({ sent: 1 });
    expectShort(posts()[0]);
  });
});

describe("실패 다루기", () => {
  it("Slack 이 카드 모양을 거절하면(invalid_blocks) 같은 내용을 글로 한 번 더 → sent", async () => {
    addReservation(ORG_A, RES_A);
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A);
    slack.api("chat.postMessage", { ok: false, error: "invalid_blocks" });
    slack.api("chat.postMessage", { ok: true });
    expect(await run()).toMatchObject({ sent: 1, failed: 0, retried: 0 });
    const sent = posts();
    expect(sent).toHaveLength(2);
    expect(sent[1].blocks).toBeUndefined();
    expect(sent[1].text).toContain("❌ 취소 · Sample Tower");
    expect(sent[1].text).toContain(`취소 금액 ${YEN}449,550`);
    expect(sent[1].text).toContain("HMBOOKING77");
  });

  it("손님 이름의 Slack 호출 글(<!channel> · <@U…>)은 글로 가는 줄에서 풀리지 않는다 — 잠금화면 줄 · 거절 뒤 글", async () => {
    addReservation(ORG_A, RES_A, { guest_name: "<!channel> <@U0123ABCD> & co", property_name: "<!here> Tower" });
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A);
    slack.api("chat.postMessage", { ok: false, error: "invalid_blocks" });
    slack.api("chat.postMessage", { ok: true });
    await run();
    const sent = posts();
    expect(sent).toHaveLength(2);
    for (const text of [sent[0].text, sent[1].text]) {
      expect(text).not.toMatch(/<[!@]/);
      expect(text).toContain("&lt;!here&gt; Tower");
    }
    expect(sent[1].text).toContain("&lt;!channel&gt; &lt;@U0123ABCD&gt; &amp; co");
    // 링크는 그대로 열린다
    expect(sent[1].text).toContain(`${BASE}/go/reservation/${RES_A}`);
  });

  it("예약 읽기 오류 → 보내지 않고 다시 시도(짧은 글로 떨어뜨리지 않는다)", async () => {
    addReservation(ORG_A, RES_A);
    enqueue(ORG_A, addChannel(ORG_A, true, "reservation.cancelled"), "reservation.cancelled", RES_A);
    h.db.failTables.add("reservations");
    expect(await run()).toMatchObject({ sent: 0, retried: 1 });
    expect(posts()).toEqual([]);
    expect(queueRows()[0].status).toBe("queued");
  });
});
