// 0-I ① 알림 채널 서버 액션 — 권한 · 회사 분리 · 끄기 규칙 · 지워진 건물 · env 웹훅은 연결로 치지 않음.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("./slack-test-db").createFakeSlackDb>,
  session: null as null | Record<string, unknown>,
  logs: [] as Array<Record<string, unknown>>,
  buildings: [] as Array<{ id: string; key: string; canonicalName: string }>,
}));

vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));
vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: async () => (h.session ? { ok: true, session: h.session } : { ok: false, status: 401 }),
}));
vi.mock("@/lib/session", () => ({ hasOrganizationContext: (session: { organization?: unknown }) => !!session.organization }));
vi.mock("@/lib/activity-log", () => ({
  logActivityAfterResponse: async (entry: Record<string, unknown>) => {
    h.logs.push(entry);
  },
}));
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: async () => ({ list: h.buildings, byId: new Map(h.buildings.map((b) => [b.id, b])) }),
}));
vi.mock("@/lib/notifications/settings-core", () => ({ selfCheckinEnabled: async () => false }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ defaultLocale: "ko", timezone: "Asia/Tokyo" }) }));

import { createFakeSlackDb } from "./slack-test-db";
import {
  discardChannelSlot,
  enableChannelEvent,
  loadNotificationChannelSettings,
  registerNotificationChannel,
  removeNotificationChannel,
  saveChannelOptions,
  setChannelEvent,
  setNotificationChannelIncludeBooking,
} from "@/actions/notification-channels";
import { channelEligibleEntries } from "@/lib/notification-channels/model";
import { eventSource } from "@/lib/notifications/settings-model";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

h.db = createFakeSlackDb();

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CH = "aaaaaaaa-0000-4000-8000-00000000000a";
const CH_OTHER = "bbbbbbbb-0000-4000-8000-00000000000b";
const B_LIVE = "c0000001-0000-4000-8000-000000000001";
const B_GONE = "c0000002-0000-4000-8000-000000000002";
const HOOK_ENV = "https://hooks.slack.com/services/T000/B000/ENVHOOKSECRET";

const manager = (capabilities = ["integrations.read", "integrations.manage"]) => ({
  capabilities,
  enabledFeatures: [],
  organization: { id: ORG },
  user: { id: "u-1", name: "관리자" },
});
const subs = () => h.db.tables.notification_channel_subscriptions;
const addSub = (org: string, channelId: string, eventKey: string, extra: Record<string, unknown> = {}) =>
  subs().push({ id: `s-${subs().length + 1}`, organization_id: org, channel_id: channelId, event_key: eventKey, building_ids: [], locale: null, conditions: {}, ...extra });

beforeEach(() => {
  h.db.reset();
  Object.assign(h.db.tables, { organizations: [], notification_channels: [], notification_channel_subscriptions: [] });
  h.db.tables.notification_channels.push(
    { id: CH, organization_id: ORG, provider: "slack", provider_ref: "ops_alert", display_name: null, created_at: "2026-12-01T00:00:00Z" },
    { id: CH_OTHER, organization_id: OTHER, provider: "slack", provider_ref: "ops_alert", display_name: null, created_at: "2026-12-01T00:00:00Z" },
  );
  h.logs.length = 0;
  h.buildings = [{ id: B_LIVE, key: "live", canonicalName: "Live" }];
  h.session = manager();
  resetPlatformHomeWarningForTests();
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", ORG);
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_ENV);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("권한 · 회사 분리", () => {
  it("권한이 없으면 forbidden(redirect 없음) · 읽기 권한만으로는 바꾸지 못한다", async () => {
    h.session = null;
    expect(await loadNotificationChannelSettings()).toEqual({ ok: false, error: "forbidden" });
    h.session = manager(["integrations.read"]);
    expect(await setChannelEvent({ channelId: CH, eventKey: "reservation.new", enabled: true })).toEqual({ ok: false, error: "forbidden" });
    expect(subs()).toHaveLength(0);
  });

  it("다른 회사의 채널 id 로는 켜지도 끄지도 못한다", async () => {
    addSub(OTHER, CH_OTHER, "reservation.new");
    expect(await setChannelEvent({ channelId: CH_OTHER, eventKey: "reservation.new", enabled: true })).toEqual({ ok: false, error: "not_found" });
    expect(await setChannelEvent({ channelId: CH_OTHER, eventKey: "reservation.new", enabled: false })).toEqual({ ok: false, error: "not_found" });
    expect(subs()).toHaveLength(1);
    expect(h.logs).toHaveLength(0);
  });
});

describe("사건 끄기", () => {
  it("목록에 없는 사건 키는 invalid_event", async () => {
    expect(await setChannelEvent({ channelId: CH, eventKey: "zzz.unknown", enabled: false })).toEqual({ ok: false, error: "invalid_event" });
    expect(h.logs).toHaveLength(0);
  });

  it("지운 줄이 있을 때만 활동 기록을 남긴다 · 자기 회사 줄만 지운다", async () => {
    addSub(ORG, CH, "reservation.new");
    addSub(OTHER, CH_OTHER, "reservation.new");
    expect(await setChannelEvent({ channelId: CH, eventKey: "reservation.new", enabled: false })).toEqual({ ok: true });
    expect(subs().map((s) => s.organization_id)).toEqual([OTHER]);
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ organizationId: ORG, action: "integration.channel_event_update", metadata: { event: "reservation.new", enabled: false } });

    expect(await setChannelEvent({ channelId: CH, eventKey: "reservation.new", enabled: false })).toEqual({ ok: true });
    expect(h.logs).toHaveLength(1);
  });

  it("회사가 기능을 끈 뒤에도 걸려 있던 사건은 끌 수 있다(켜기는 안 된다)", async () => {
    const target = channelEligibleEntries().map((e) => e.key).find((k) => eventSource(k) === "work_report");
    if (!target) throw new Error("no feature-sourced channel event");
    addSub(ORG, CH, target);
    expect(await setChannelEvent({ channelId: CH, eventKey: target, enabled: true })).toEqual({ ok: false, error: "invalid_event" });
    expect(await setChannelEvent({ channelId: CH, eventKey: target, enabled: false })).toEqual({ ok: true });
    expect(subs()).toHaveLength(0);
  });
});

describe("지워진 건물 · 연결 판정", () => {
  it("지워진 건물 id 는 빼고 돌려준다 · 고른 건물이 모두 지워졌으면 scopeLost(전체로 넓히지 않는다)", async () => {
    addSub(ORG, CH, "reservation.new", { building_ids: [B_LIVE, B_GONE] });
    addSub(ORG, CH, "reservation.cancelled", { building_ids: [B_GONE] });
    addSub(ORG, CH, "maintenance.urgent");
    const result = await loadNotificationChannelSettings();
    if (!result.ok) throw new Error("load failed");
    const byKey = Object.fromEntries(result.settings.channels[0].subscriptions.map((s) => [s.eventKey, s]));
    expect(byKey["reservation.new"]).toMatchObject({ buildingIds: [B_LIVE], scopeLost: false });
    expect(byKey["reservation.cancelled"]).toMatchObject({ buildingIds: [], scopeLost: true });
    expect(byKey["maintenance.urgent"]).toMatchObject({ buildingIds: [], scopeLost: false });
    expect(result.settings.channels.map((c) => c.id)).toEqual([CH]);
    expect(JSON.stringify(result)).not.toContain("ENVHOOKSECRET");
  });

  it("서버 env 웹훅만 있는 자리는 연결로 치지 않는다 — 플랫폼 기본 회사도 같다", async () => {
    const loaded = await loadNotificationChannelSettings();
    if (!loaded.ok) throw new Error("load failed");
    expect(loaded.settings.channels[0].connected).toBe(false);
    expect(loaded.settings.availableTargets).toEqual([]);
    expect(await registerNotificationChannel({ provider: "slack", providerRef: "daily_report" })).toEqual({ ok: false, error: "not_connected" });

    h.db.putSecret(ORG, "slack.webhook.daily_report", "https://hooks.slack.com/services/T000/B000/ORGHOOK");
    const added = await registerNotificationChannel({ provider: "slack", providerRef: "daily_report" });
    expect(added.ok).toBe(true);
    expect(h.db.tables.notification_channels.filter((c) => c.organization_id === ORG)).toHaveLength(2);
  });
});

/** DB 함수(202701220104) 흉내 — 실제 SQL 은 notification-channels-sql.test.ts(PGlite)가 본다. 여기서는 「한 번 부른다 · 인자」만. */
const rpcArgs: Array<{ name: string; args: Record<string, unknown> }> = [];
function installChannelRpcs() {
  rpcArgs.length = 0;
  h.db.rpcHandlers.set("notification_channel_save_options", (args) => {
    rpcArgs.push({ name: "save_options", args });
    if (!h.db.tables.notification_channels.some((c) => c.id === args.p_channel_id && c.organization_id === args.p_organization_id)) {
      return { data: null, error: { code: "P0002", message: "channel_not_found" } };
    }
    const scoped = args.p_scoped_event_keys as string[];
    const rows = subs().filter((row) => row.organization_id === args.p_organization_id && row.channel_id === args.p_channel_id);
    for (const row of rows) Object.assign(row, { building_ids: scoped.includes(row.event_key as string) ? args.p_building_ids : [], locale: args.p_locale });
    return { data: rows.length, error: null };
  });
  h.db.rpcHandlers.set("notification_channel_enable_event", (args) => {
    rpcArgs.push({ name: "enable_event", args });
    const found = subs().find((row) => row.organization_id === args.p_organization_id && row.channel_id === args.p_channel_id && row.event_key === args.p_event_key);
    if (found) Object.assign(found, { building_ids: args.p_building_ids, locale: args.p_locale });
    else addSub(args.p_organization_id as string, args.p_channel_id as string, args.p_event_key as string, { building_ids: args.p_building_ids, locale: args.p_locale });
    return { data: !found, error: null };
  });
}
const tableWrites = () => h.db.calls.filter((call) => !call.startsWith("rpc.") && !call.endsWith(".select"));
const channelRpcCalls = () => h.db.calls.filter((call) => call.startsWith("rpc.notification_channel_"));

describe("saveChannelOptions — 채널의 건물 범위 · 언어를 DB 함수 하나로", () => {
  const SCOPED = "reservation.new";
  const UNSCOPED = "system.health_alert";
  beforeEach(installChannelRpcs);

  it("DB 함수를 한 번만 부르고 표를 직접 쓰지 않는다 · 회사는 세션에서 · 건물은 건물 사건에만 · 조건은 그대로 · 다른 채널 · 다른 회사는 그대로", async () => {
    addSub(ORG, CH, SCOPED, { conditions: { minNights: 2 } });
    addSub(ORG, CH, "reservation.same_day_new");
    addSub(ORG, CH, UNSCOPED);
    addSub(OTHER, CH_OTHER, SCOPED);
    h.db.calls.length = 0;
    expect(await saveChannelOptions(CH, { buildingIds: [B_LIVE, B_LIVE], locale: "en" })).toEqual({ ok: true, updated: 3 });
    expect(channelRpcCalls()).toEqual(["rpc.notification_channel_save_options"]);
    expect(tableWrites()).toEqual([]);
    expect(rpcArgs[0].args).toMatchObject({ p_organization_id: ORG, p_channel_id: CH, p_building_ids: [B_LIVE], p_locale: "en" });
    const scoped = rpcArgs[0].args.p_scoped_event_keys as string[];
    expect(scoped).toContain(SCOPED);
    expect(scoped).not.toContain(UNSCOPED);
    const mine = subs().filter((row) => row.channel_id === CH);
    expect(mine.map((row) => [row.event_key, row.building_ids, row.locale])).toEqual([
      [SCOPED, [B_LIVE], "en"],
      ["reservation.same_day_new", [B_LIVE], "en"],
      [UNSCOPED, [], "en"],
    ]);
    expect(mine[0].conditions).toEqual({ minNights: 2 });
    expect(subs().find((row) => row.channel_id === CH_OTHER)).toMatchObject({ building_ids: [], locale: null });
    expect(h.logs).toHaveLength(1);
  });

  it("DB 함수가 실패하면 아무 줄도 바뀌지 않는다 · 기록도 없다 · DB 가 돌려준 코드를 화면 코드로", async () => {
    addSub(ORG, CH, SCOPED);
    addSub(ORG, CH, UNSCOPED, { locale: "ja" });
    const before = JSON.stringify(subs());
    h.db.failRpc.add("notification_channel_save_options");
    expect(await saveChannelOptions(CH, { buildingIds: [B_LIVE], locale: "en" })).toEqual({ ok: false, error: "save_failed" });
    expect(JSON.stringify(subs())).toBe(before);
    h.db.failRpc.clear();
    h.db.rpcHandlers.set("notification_channel_save_options", () => ({ data: null, error: { code: "22023", message: "invalid_buildings" } }));
    expect(await saveChannelOptions(CH, { buildingIds: [B_LIVE], locale: "en" })).toEqual({ ok: false, error: "invalid_buildings" });
    h.db.rpcHandlers.set("notification_channel_save_options", () => ({ data: null, error: { code: "P0002", message: "channel_not_found" } }));
    expect(await saveChannelOptions(CH, { buildingIds: [B_LIVE], locale: "en" })).toEqual({ ok: false, error: "not_found" });
    expect(h.logs).toHaveLength(0);
  });

  it("전체 건물 · 회사 기본 언어로 되돌리기", async () => {
    addSub(ORG, CH, SCOPED, { building_ids: [B_LIVE], locale: "ja" });
    expect(await saveChannelOptions(CH, { buildingIds: [], locale: null })).toEqual({ ok: true, updated: 1 });
    expect(subs()[0]).toMatchObject({ building_ids: [], locale: null });
  });

  it("권한 없음 forbidden · 다른 회사 채널 not_found · 다른 회사 건물 · 꼴이 틀린 값 거부 — DB 함수까지 가지 않는다", async () => {
    addSub(ORG, CH, SCOPED);
    addSub(OTHER, CH_OTHER, SCOPED);
    const before = JSON.stringify(subs());
    h.db.calls.length = 0;
    expect(await saveChannelOptions(CH_OTHER, { buildingIds: [], locale: "en" })).toEqual({ ok: false, error: "not_found" });
    expect(await saveChannelOptions(CH, { buildingIds: [B_GONE], locale: null })).toEqual({ ok: false, error: "invalid_buildings" });
    expect(await saveChannelOptions(CH, { buildingIds: ["x"], locale: null })).toEqual({ ok: false, error: "invalid_buildings" });
    expect(await saveChannelOptions(CH, { buildingIds: "all" as never, locale: null })).toEqual({ ok: false, error: "invalid_buildings" });
    expect(await saveChannelOptions(CH, { buildingIds: [], locale: "fr" })).toEqual({ ok: false, error: "invalid_locale" });
    h.session = manager(["integrations.read"]);
    expect(await saveChannelOptions(CH, { buildingIds: [], locale: "en" })).toEqual({ ok: false, error: "forbidden" });
    h.session = null;
    expect(await saveChannelOptions(CH, { buildingIds: [], locale: "en" })).toEqual({ ok: false, error: "forbidden" });
    expect(channelRpcCalls()).toEqual([]);
    expect(tableWrites()).toEqual([]);
    expect(JSON.stringify(subs())).toBe(before);
  });

  it("구독이 없는 채널은 바뀐 줄 0 · 기록 없음", async () => {
    expect(await saveChannelOptions(CH, { buildingIds: [B_LIVE], locale: "en" })).toEqual({ ok: true, updated: 0 });
    expect(h.logs).toHaveLength(0);
  });
});

describe("enableChannelEvent — 켜기와 건물 범위 · 언어를 한 번에", () => {
  beforeEach(installChannelRpcs);

  it("DB 함수 한 번 · 표를 직접 쓰지 않는다 · 건물 사건이면 범위가 들어간다", async () => {
    h.db.calls.length = 0;
    expect(await enableChannelEvent({ channelId: CH, eventKey: "reservation.new", buildingIds: [B_LIVE, B_LIVE], locale: "ja" })).toEqual({ ok: true, created: true });
    expect(channelRpcCalls()).toEqual(["rpc.notification_channel_enable_event"]);
    expect(tableWrites()).toEqual([]);
    expect(rpcArgs[0].args).toEqual({ p_organization_id: ORG, p_channel_id: CH, p_event_key: "reservation.new", p_building_ids: [B_LIVE], p_locale: "ja" });
    expect(subs()).toHaveLength(1);
    expect(h.logs).toHaveLength(1);
  });

  it("건물이 없는 사건은 범위 없이(전체) 켠다 · 이미 켜져 있으면 created:false", async () => {
    expect(await enableChannelEvent({ channelId: CH, eventKey: "system.health_alert", buildingIds: [B_LIVE], locale: null })).toEqual({ ok: true, created: true });
    expect(rpcArgs[0].args).toMatchObject({ p_building_ids: [], p_locale: null });
    expect(await enableChannelEvent({ channelId: CH, eventKey: "system.health_alert", buildingIds: [], locale: "en" })).toEqual({ ok: true, created: false });
    expect(subs()).toHaveLength(1);
  });

  it("DB 함수가 실패하면 구독이 생기지 않는다(전체 건물로 켜진 채 남지 않는다) · 기록 없음", async () => {
    h.db.failRpc.add("notification_channel_enable_event");
    expect(await enableChannelEvent({ channelId: CH, eventKey: "reservation.new", buildingIds: [B_LIVE], locale: "en" })).toEqual({ ok: false, error: "save_failed" });
    expect(subs()).toHaveLength(0);
    expect(h.logs).toHaveLength(0);
  });

  it("권한 없음 · 다른 회사 채널 · 못 거는 사건 · 다른 회사 건물 · 틀린 언어 — DB 함수까지 가지 않는다", async () => {
    h.db.calls.length = 0;
    const input = { channelId: CH, eventKey: "reservation.new", buildingIds: [] as string[], locale: null as string | null };
    expect(await enableChannelEvent({ ...input, channelId: CH_OTHER })).toEqual({ ok: false, error: "not_found" });
    expect(await enableChannelEvent({ ...input, eventKey: "zzz.unknown" })).toEqual({ ok: false, error: "invalid_event" });
    expect(await enableChannelEvent({ ...input, buildingIds: [B_GONE] })).toEqual({ ok: false, error: "invalid_buildings" });
    expect(await enableChannelEvent({ ...input, locale: "fr" })).toEqual({ ok: false, error: "invalid_locale" });
    h.session = manager(["integrations.read"]);
    expect(await enableChannelEvent(input)).toEqual({ ok: false, error: "forbidden" });
    expect(channelRpcCalls()).toEqual([]);
    expect(subs()).toHaveLength(0);
  });
});

describe("같은 Slack 채널 두 번 · 이름 · 남는 자리", () => {
  const SLOT = "automation.ch_c0123abcd";
  const MADE = "aaaaaaaa-0000-4000-8000-00000000000c";
  const targets = () => h.db.tables.organization_slack_targets;
  const addSlot = (org: string, target: string, channelName: string | null = "general") =>
    targets().push({ organization_id: org, target, channel_id: "C0123ABCD", channel_name: channelName, is_private: false, enabled: true, status: "ok" });
  const addChannel = (id: string, ref: string, displayName: string | null = null) =>
    h.db.tables.notification_channels.push({ id, organization_id: ORG, provider: "slack", provider_ref: ref, display_name: displayName, created_at: `2026-12-0${h.db.tables.notification_channels.length + 1}T00:00:00Z` });
  const slotList = () => targets().map((t) => `${t.organization_id === ORG ? "mine" : "other"}:${t.target}`).sort();
  beforeEach(() => {
    Object.assign(h.db.tables, { automation_destinations: [] });
  });

  it("올리기: 같은 자리는 exists · 같은 Slack 채널(자리 이름이 달라도)은 already_added", async () => {
    h.db.putSecret(ORG, "slack.webhook.daily_report", "https://hooks.slack.com/services/T000/B000/ORGHOOK");
    h.db.writeErrors.set("notification_channels", { code: "23505", message: 'duplicate key value violates unique constraint "notification_channels_external_key"' });
    expect(await registerNotificationChannel({ provider: "slack", providerRef: "daily_report" })).toEqual({ ok: false, error: "already_added" });
    h.db.writeErrors.set("notification_channels", { code: "23505", message: 'duplicate key value violates unique constraint "notification_channels_ref_key"' });
    expect(await registerNotificationChannel({ provider: "slack", providerRef: "daily_report" })).toEqual({ ok: false, error: "exists" });
    expect(h.logs).toHaveLength(0);
  });

  it("이름: 자리 키를 이름으로 내지 않는다 — 적은 이름 · #채널이름 · 없으면 빈 글 + presetKey", async () => {
    addChannel(MADE, SLOT);
    addChannel("aaaaaaaa-0000-4000-8000-00000000000d", "automation.cancel_alert");
    addChannel("aaaaaaaa-0000-4000-8000-00000000000e", "daily_report", "일지 방");
    addSlot(ORG, SLOT);
    const loaded = await loadNotificationChannelSettings();
    if (!loaded.ok) throw new Error("load failed");
    expect(loaded.settings.channels.map((c) => [c.providerRef, c.presetKey, c.displayName])).toEqual([
      ["ops_alert", "ops_alert", ""],
      [SLOT, null, "#general"],
      ["automation.cancel_alert", null, ""],
      ["daily_report", "daily_report", "일지 방"],
    ]);
    for (const channel of loaded.settings.channels) expect(channel.displayName).not.toMatch(/ops_alert|automation\.|ch_/i);
  });

  it("그만두기: 채널 추가가 만든 빈 자리만 지운다 · 자기 회사 것만", async () => {
    addSlot(ORG, SLOT);
    addSlot(OTHER, SLOT);
    addSlot(ORG, "ops_alert");
    addSlot(ORG, "automation.cancel_alert");
    expect(await discardChannelSlot("ops_alert")).toEqual({ ok: false, error: "invalid" });
    expect(await discardChannelSlot("automation.cancel_alert")).toEqual({ ok: false, error: "invalid" });
    expect(targets()).toHaveLength(4);
    expect(await discardChannelSlot(SLOT)).toEqual({ ok: true, removed: true });
    expect(slotList()).toEqual(["mine:automation.cancel_alert", "mine:ops_alert", `other:${SLOT}`]);
    expect(await discardChannelSlot(SLOT)).toEqual({ ok: true, removed: false });
    h.session = manager(["integrations.read"]);
    expect(await discardChannelSlot(SLOT)).toEqual({ ok: false, error: "forbidden" });
  });

  it("그만두기: 알림 채널로 올린 자리(알림 설정이 걸린 채널) · 자동화 받는 곳이 쓰는 자리는 지우지 않는다", async () => {
    addSlot(ORG, SLOT);
    addChannel(MADE, SLOT);
    addSub(ORG, MADE, "reservation.new");
    expect(await discardChannelSlot(SLOT)).toEqual({ ok: false, error: "in_use" });
    h.db.tables.notification_channels.pop();
    h.db.tables.automation_destinations.push({ id: "d-1", organization_id: ORG, job_key: "daily_report", channel_key: "CH_C0123ABCD" });
    expect(await discardChannelSlot(SLOT)).toEqual({ ok: false, error: "in_use" });
    expect(targets()).toHaveLength(1);
    expect(subs()).toHaveLength(1);
  });

  it("채널 지우기: 채널 추가가 만든 자리는 같이 지운다 · 제품이 정한 자리(ops_alert) · 자동화가 쓰는 자리는 남긴다", async () => {
    addChannel(MADE, SLOT);
    addSlot(ORG, SLOT);
    addSlot(ORG, "ops_alert");
    addSlot(OTHER, SLOT);
    expect(await removeNotificationChannel(MADE)).toEqual({ ok: true });
    expect(await removeNotificationChannel(CH)).toEqual({ ok: true });
    expect(slotList()).toEqual(["mine:ops_alert", `other:${SLOT}`]);

    addChannel(MADE, SLOT);
    addSlot(ORG, SLOT);
    h.db.tables.automation_destinations.push({ id: "d-1", organization_id: ORG, job_key: "daily_report", channel_key: "CH_C0123ABCD" });
    expect(await removeNotificationChannel(MADE)).toEqual({ ok: true });
    expect(slotList()).toContain(`mine:${SLOT}`);
  });
});

// 0-I ①-b 「예약 정보 포함」 — 채널마다 켜고 끄기. integrations.manage · 자기 회사 채널만 · 기록.
describe("setNotificationChannelIncludeBooking", () => {
  const flag = (id: string) => h.db.tables.notification_channels.find((c) => c.id === id)!.include_booking_details;

  it("로그인 안 됨 · integrations.manage 없음(읽기만 · 다른 권한만) → forbidden, 값은 그대로", async () => {
    for (const session of [null, manager(["integrations.read"]), manager(["ops_admin.access", "settings.manage"]), manager([])]) {
      h.session = session;
      expect(await setNotificationChannelIncludeBooking(CH, true)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(flag(CH)).toBeUndefined();
    expect(h.logs).toEqual([]);
  });

  it("켜기 → 그 채널만 바뀌고 기록이 남는다 · 다시 끄기", async () => {
    expect(await setNotificationChannelIncludeBooking(CH, true)).toEqual({ ok: true });
    expect(flag(CH)).toBe(true);
    expect(flag(CH_OTHER)).toBeUndefined();
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ action: "integration.channel_event_update", organizationId: ORG });
    expect(JSON.stringify(h.logs[0])).toContain("include_booking_details");
    expect(await setNotificationChannelIncludeBooking(CH, false)).toEqual({ ok: true });
    expect(flag(CH)).toBe(false);
  });

  it("다른 회사 채널 · 없는 채널 · 이상한 id → not_found, 그 회사 값은 그대로", async () => {
    for (const id of [CH_OTHER, "cccccccc-0000-4000-8000-00000000000c", "not-a-uuid"]) {
      expect(await setNotificationChannelIncludeBooking(id, true)).toEqual({ ok: false, error: "not_found" });
    }
    expect(flag(CH_OTHER)).toBeUndefined();
    expect(h.logs).toEqual([]);
  });

  it("값이 boolean 이 아니면 failed · 쓰기 실패도 failed", async () => {
    expect(await setNotificationChannelIncludeBooking(CH, "yes" as never)).toEqual({ ok: false, error: "failed" });
    h.db.failWrites.add("notification_channels");
    expect(await setNotificationChannelIncludeBooking(CH, true)).toEqual({ ok: false, error: "failed" });
    expect(h.logs).toEqual([]);
  });

  it("화면 데이터에 includeBookingDetails 가 실린다(기본 false)", async () => {
    const before = await loadNotificationChannelSettings();
    expect(before.ok && before.settings.channels.find((c) => c.id === CH)?.includeBookingDetails).toBe(false);
    await setNotificationChannelIncludeBooking(CH, true);
    const after = await loadNotificationChannelSettings();
    expect(after.ok && after.settings.channels.find((c) => c.id === CH)?.includeBookingDetails).toBe(true);
    expect(after.ok && after.settings.channels.some((c) => c.id === CH_OTHER)).toBe(false);
  });
});
