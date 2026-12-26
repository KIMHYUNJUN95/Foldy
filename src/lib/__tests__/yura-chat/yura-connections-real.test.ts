/**
 * 유라 연결 · 자동화 · AI 설정 보기(Y5-9a) — 화면 본체를 대역하지 않고 가짜 DB 위에서 도구를 돌려 화면 값과 비교한다.
 * 문서 51c 「Y5-9a 에서 정한 세부」. 도구 쪽 규칙(입력 · 근거 · 묶음 고르기)은 `yura-connections.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (read: unknown) => read }));

import { db, fakeClient, type FakeCall, resetDb } from "./yura-fake-db";

const now = vi.hoisted(() => ({ dbLacks: [] as string[], logs: [] as unknown[][], session: null as unknown }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient(false) }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => now.session, hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id.length > 0 }));
vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => ({ ok: true, session: now.session }) }));
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/announcements/actions", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", async (original) => ({ ...(await original<object>()), maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", async (original) => ({ ...(await original<object>()), loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/capabilities-server", async (original) => {
  const real = await original<typeof import("@/lib/capabilities-server")>();
  return { ...real, memberCapabilities: async (...args: Parameters<typeof real.memberCapabilities>) => (await real.memberCapabilities(...args)).filter((key) => !now.dbLacks.includes(key)) };
});
vi.mock("@/lib/activity-log", () => ({ logActivity: () => void db.writes.push("activity"), logActivityAfterResponse: () => void db.writes.push("activity") }));

import { getAutoReplyView, listWaitingAutoReplies } from "@/actions/ai-auto-reply";
import { getAiSettingsPage, getPastConversationImport } from "@/actions/ai-setup";
import { loadBeds24CreditDetail } from "@/actions/beds24-credit";
import { getBeds24IntegrationStatus } from "@/actions/beds24-integration";
import { loadNotificationWebhooks } from "@/actions/notification-webhooks";
import { loadAutomationLive } from "@/actions/ops-automation";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import { aiSettingsStatus } from "@/lib/ai/ai-settings-model";
import { aiStatusLoaders } from "@/lib/ai-yura/chat/ai-status-loaders";
import { connectionsLoaders } from "@/lib/ai-yura/chat/connections-loaders";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { nextScheduledSend } from "@/lib/automation/schedule";
import { loadJobs } from "@/lib/automation/data";
import { computeCapabilities } from "@/lib/capabilities-server";
import { channelListRows, loadChannelScreen } from "@/lib/integrations/channel-screen";
import { beds24Tone } from "@/lib/integrations/status-rules";
import { readSlackIntegrationStatus } from "@/lib/slack/integration";

const KEYS = ["integrations", "automation", "ai_settings", "auto_reply"];
const TOOLS = YURA_BUNDLES.filter((bundle) => KEYS.includes(bundle.key)).flatMap((bundle) => bundle.tools);
const NAMES = ["integration_status", "notification_channels", "webhook_delivery_status", "automation_status", "connection_usage", "ai_settings_status", "auto_reply_status"];
const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BOSS, MGR, STAFF] = [ID(1), ID(2), ID(3)];
const [BOOKING, SLACK, CH1, CH2, HOOK1, HOOK2, DRAFT, B1, B2, OTHER_CH] = [11, 13, 21, 22, 31, 32, 33, 41, 42, 99].map(ID) as [string, string, string, string, string, string, string, string, string, string];
/** 결과 어디에도 나오면 안 되는 값. */
const MARKS = ["zz91", "sk77", "bt55", "ACCT-555123", "T0TEAMID", "C0SECRETID", "UBOTUSER", "PROP-778899", "RUN-TEXT", "PAYLOAD-TEXT", "leak_token_xyz", "SIGNER-NAME", "OTHER-COMPANY", "ANSWER-BODY", "HANDOFF-WORD", "SIGNATURE-TEXT", "secretsub", "STAFF-IN-CREDIT", "chat.leak", "4471#"];

type Tier = "admin" | "manager" | "staff";
const sessionOf = (tier: Tier = "admin", over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: { admin: BOSS, manager: MGR, staff: STAFF }[tier], name: "나", orgTier: tier, preferredLanguage: "ko" }, ...over });
type Out = { ok: boolean; error?: string; data: Record<string, unknown>; evidence: unknown[] };
const run = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf(), surface = "admin") => {
  now.session = session;
  return (await runYuraTool(name, input, { context: null, session, surface, today: "2026-12-25" } as never, { ...connectionsLoaders, ...aiStatusLoaders } as never, TOOLS)) as unknown as Out;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 결과의 깊은 칸을 견준다.
type Data = Record<string, any>;
const ok = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf(), surface = "admin"): Promise<Data> => {
  const result = await run(name, input, session, surface);
  expect(result.ok, `${name} ${JSON.stringify(result)}`).toBe(true);
  return result.data;
};
const channelScreen = async () => loadChannelScreen(sessionOf() as never, await readSlackIntegrationStatus(ORG, false), false);
const table = (name: string) => db.tables[name] as Data[];
const row = (name: string, match: Data) => table(name).find((item) => Object.entries(match).every(([key, value]) => item[key] === value))!;

const integration = (id: string, provider: string, purpose: string, over: Data = {}) => ({ created_at: "2026-10-01T00:00:00Z", external_account_id: provider === "slack" ? "T0TEAMID" : "ACCT-555123", id, last_error_at: null, last_error_code: null, last_success_at: "2026-12-25T04:00:00Z", last_webhook_at: null, metadata: {}, method: "invite_code", organization_id: ORG, provider, purpose, scopes: [], status: "connected", ...over });
const target = (name: string, over: Data = {}) => ({ channel_id: "C0SECRETID", channel_name: "ops-room", enabled: true, is_private: false, last_error_at: null, last_error_code: null, last_success_at: "2026-12-24T22:05:00Z", organization_id: ORG, status: "ok", target: name, ...over });
const subscription = (channel_id: string, event_key: string, over: Data = {}) => ({ building_ids: [], channel_id, conditions: {}, event_key, locale: null, organization_id: ORG, ...over });
const hook = (channel_id: string, over: Data = {}) => ({ activated_at: "2026-11-01T00:00:00Z", channel_id, failing_since: null, last_success_at: "2026-12-20T00:00:00Z", organization_id: ORG, paused_at: null, paused_reason: null, secret_last4: "sk77", secret_rotated_at: null, service: "zapier", status: "active", url_host: "hooks.example.com", url_last4: "zz91", ...over });
const delivery = (n: number, channel_id: string, over: Data = {}) => ({ attempts: 3, channel_id, created_at: "2026-12-24T20:00:00Z", event_key: "reservation.cancelled", id: `d-${n}`, is_resend: false, last_attempt_at: "2026-12-24T21:00:00Z", last_error: null, last_response_code: 500, next_attempt_at: null, organization_id: ORG, payload: "PAYLOAD-TEXT", sent_at: null, status: "failed", ...over });
const job = (job_key: string, over: Data = {}) => ({ enabled: true, enabled_at: "2026-10-01T00:00:00Z", event_cursor: null, job_key, last_done_on: "2026-12-24", next_wake_at: null, organization_id: ORG, retry_until: "09:00:00", send_time: "06:30:00", settings: {}, updated_at: "2026-10-01T00:00:00Z", weekdays: [1, 2, 3, 4, 5, 6, 7], ...over });
const runRow = (n: number, created_at: string, status: string, reason: string | null, over: Data = {}) => ({ channel_key: "DAILY_REPORT", created_at, id: `r-${n}`, job_key: "daily_report", locale: "ko", message: "RUN-TEXT", organization_id: ORG, reason, status, target_date: "2026-12-23", trigger: "scheduled", ...over });
const consent = (kind: keyof typeof AI_CONSENT_VERSIONS, over: Data = {}) => ({ id: `c-${kind}`, kind, organization_id: ORG, revoked_at: null, revoked_by: null, signed_at: "2026-11-01T00:00:00Z", signed_by: BOSS, text_version: AI_CONSENT_VERSIONS[kind], ...over });
const waiting = (n: number, mode: string, status: string, organization_id = ORG) => ({ body: "ANSWER-BODY", conversation_id: `cv-${n}`, guest_sent_at: "2026-12-25T01:00:00Z", id: `w-${n}`, mode, organization_id, status });
const credit = (over: Data) => ({ actor_job: null, actor_kind: "user", actor_name: "STAFF-IN-CREDIT", actor_user_id: STAFF, calls: 2, cost: 12, credential_key: `integration:${BOOKING}`, feature: "rates_write", first_called_at: "2026-12-25T04:56:00Z", last_called_at: "2026-12-25T04:57:00Z", min_remaining: 150, window_resets_at: "2026-12-25T05:01:00Z", ...over });

function seed() {
  resetDb();
  db.tables = {
    ai_auto_building_settings: [{ building_id: B1, channels: null, enabled: true, excluded_topics: [], organization_id: ORG, schedule: null, stages: null, wait_minutes: null }],
    ai_auto_policies: [{ auto_stopped_at: null, auto_stopped_reason: null, building_id: null, channel: null, mode: "auto", organization_id: ORG, topic_key: "wifi" }, { auto_stopped_at: null, auto_stopped_reason: null, building_id: null, channel: null, mode: "auto", organization_id: ORG, topic_key: "parking" }],
    ai_auto_replies: [waiting(1, "auto", "waiting"), waiting(2, "confirm", "confirm"), waiting(3, "confirm", "confirm"), waiting(4, "confirm", "sent"), waiting(5, "confirm", "confirm", OTHER)],
    ai_consents: [consent("overseas_processing"), consent("past_conversation_use"), consent("auto_send_terms")],
    ai_handoffs: [],
    ai_import_jobs: [{ candidate_count: 7, created_at: "2026-12-01T00:00:00Z", error_code: null, finished_at: "2026-12-01T03:00:00Z", id: "j-1", kind: "past_conversations", organization_id: ORG, processed_count: 90, range_from: "2026-06-01", range_to: "2026-11-30", started_at: "2026-12-01T00:00:00Z", status: "done", total_count: 90 }],
    ai_org_settings: [{ access_info_days_before: 1, auto_channels: ["airbnb"], auto_handoff_words: ["HANDOFF-WORD"], auto_max_reask_pct: null, auto_min_match_pct: null, auto_min_samples: null, auto_paused_at: null, auto_stages: ["staying"], auto_started_at: "2026-12-01T00:00:00Z", auto_wait_minutes: 15, disclosure_text: null, emoji: false, enabled: true, guest_display_name: null, languages: [], organization_id: ORG, paused_at: null, paused_by: null, profile_saved_at: null, schedule: null, setup_completed_at: "2026-11-01T00:00:00Z", setup_step: 6, signature: { ko: "SIGNATURE-TEXT" }, tone: "polite" }],
    ai_runs: [{ created_at: "2026-12-10T00:00:00Z", eval_set_id: null, id: "run-1", kind: "yura_chat", organization_id: ORG }],
    automation_destinations: [{ channel_key: "DAILY_REPORT", id: "ad-1", job_key: "daily_report", locales: ["ko", "en"], organization_id: ORG }],
    automation_jobs: [job("daily_report")],
    automation_runs: [
      runRow(1, "2026-12-24T14:30:00Z", "sent", null),
      runRow(2, "2026-12-23T14:30:00Z", "failed", "fetch_failed"),
      runRow(3, "2026-12-23T14:31:00Z", "failed", "leak_token_xyz"),
      // 건너뛴 실행은 실행기(`recordSkip`)가 채널 · 언어 없이 남긴다. 날짜도 비어 있을 수 있다.
      runRow(4, "2026-12-23T14:32:00Z", "skipped", "gate_stale", { channel_key: null, locale: null, message: null }),
      runRow(5, "2026-12-25T04:58:00Z", "failed", "sending"),
      { ...runRow(6, "2026-12-24T14:30:00Z", "failed", "http_500"), organization_id: OTHER },
    ],
    automation_setting_logs: [],
    beds24_credit_usage: [],
    beds24_integration_sync_state: [{ bookings_modified_cursor: "2026-12-25T04:30:00Z", integration_id: BOOKING, organization_id: ORG }],
    beds24_sync_locks: [{ expires_at: "2026-12-25T05:01:00Z", metadata: { limit: 200, recordedAt: Date.parse("2026-12-25T04:59:00Z"), remaining: 150, resetsAt: Date.parse("2026-12-25T05:01:00Z") }, name: `account_credit:${BOOKING}`, reason: null }],
    beds24_sync_state: [],
    buildings: [B1, B2].map((id, index) => ({ building_key: `b${index}`, canonical_name: `건물${index}`, extra_names: null, id, name_en: `House ${index}`, name_ja: null, name_ko: `하우스 ${index}`, organization_id: ORG, sort_order: index, status: "active" })),
    guest_conversations: [], guest_messages: [], guest_reply_assist_events: [{ created_at: "2026-12-02T00:00:00Z", id: "e-1", kind: "draft", organization_id: ORG }], guest_reply_candidate_runs: [],
    guest_reply_candidates: [], invite_codes: [], knowledge_items: [], knowledge_sources: [], knowledge_topics_custom: [],
    memberships: [[BOSS, "admin"], [MGR, "manager"], [STAFF, "staff"]].map(([user_id, tier]) => ({ id: `m-${user_id}`, organization_id: ORG, status: "active", tier, user_id })),
    notification_channel_subscriptions: [
      subscription(CH1, "reservation.cancelled", { conditions: { channels: ["airbnb"], minNights: 3 } }),
      subscription(CH1, "cleaning.assignment_changed", { building_ids: [B1], locale: "ja" }),
      subscription(CH2, "reservation.cancelled", { building_ids: [ID(777)] }),
      subscription(HOOK1, "reservation.cancelled"),
      subscription(OTHER_CH, "reservation.cancelled", { organization_id: OTHER }),
    ],
    notification_channels: [
      { created_at: "2026-10-01T00:00:00Z", display_name: null, id: CH1, include_booking_details: true, organization_id: ORG, provider: "slack", provider_ref: "ops_alert" },
      { created_at: "2026-10-02T00:00:00Z", display_name: "야간 4471#", id: CH2, include_booking_details: false, organization_id: ORG, provider: "slack", provider_ref: "automation.ch_x" },
      ...[HOOK1, HOOK2, DRAFT].map((id, index) => ({ created_at: `2026-11-0${index + 1}T00:00:00Z`, display_name: ["회계 연동", null, "만드는 중"][index], id, include_booking_details: false, organization_id: ORG, provider: "webhook", provider_ref: `wh-${index}` })),
      { created_at: "2026-10-01T00:00:00Z", display_name: "OTHER-COMPANY", id: OTHER_CH, include_booking_details: false, organization_id: OTHER, provider: "slack", provider_ref: "ops_alert" },
    ],
    notification_webhook_daily_counts: [{ delivery_count: 9, local_day: "2026-12-24", organization_id: ORG, rejected_count: 4 }],
    notification_webhook_deliveries: [delivery(1, HOOK1), delivery(2, HOOK1, { last_error: "timeout", last_response_code: null }), delivery(3, HOOK1, { last_error: "leak_token_xyz", last_response_code: null }), delivery(4, HOOK1, { status: "retry_wait" }), delivery(5, HOOK1, { event_key: "webhook.test" }), delivery(6, HOOK1, { last_error: "webhook_paused", last_response_code: null }), delivery(7, HOOK1, { created_at: "2026-12-01T00:00:00Z" }), delivery(8, HOOK1, { status: "sent" })],
    notification_webhooks: [hook(HOOK1), hook(HOOK2, { last_success_at: null, paused_at: "2026-12-22T10:00:00Z", paused_reason: "gone_410", service: null, status: "paused_auto", url_host: "api.partner.example" }), hook(DRAFT, { activated_at: null, status: "draft" })],
    organization_integrations: [
      integration(BOOKING, "beds24", "reservations", { last_webhook_at: "2026-12-25T04:55:00Z", metadata: { property_ids: ["PROP-778899"] } }),
      integration(SLACK, "slack", "workspace", { metadata: { bot_user_id: "UBOTUSER", team_name: "우리 워크스페이스" }, method: "oauth", scopes: ["chat:write", "chat:write.public", "channels:read", "groups:read"] }),
      integration(ID(98), "beds24", "reservations", { organization_id: OTHER, status: "needs_reconnect" }),
    ],
    organization_secret_refs: ["slack.bot_token", "beds24.webhook_secret", "slack.webhook.automation.spare"].map((purpose) => ({ last4: "bt55", organization_id: ORG, purpose, updated_at: "2026-10-01T00:00:00Z", updated_by: null })),
    organization_settings: [{ beds24_webhook_capture_messages: false, guest_ai_monthly_cap_micro_usd: 10_000_000, guest_messages_fallback_to_primary: true, guest_messages_send_enabled: true, organization_id: ORG }],
    organization_slack_targets: [target("ops_alert"), target("automation.daily_report", { channel_name: "reports" }), target("automation.ch_x", { channel_name: null, last_error_at: "2026-12-24T23:00:00Z", last_error_code: "is_archived", status: "archived" })],
    organizations: [ORG, OTHER].map((id) => ({ country_code: "US", currency_code: "USD", default_locale: "en", id, name: "Company", timezone: "America/Los_Angeles" })),
    platform_admins: [], profiles: [{ id: BOSS, name: "SIGNER-NAME" }], properties: [], property_settings: [], rooms: [],
  };
  db.rpcs = {
    ai_auto_quality: ({ p_organization_id }) => (p_organization_id === ORG ? [{ answered: 40, excluded: 0, reask_count: 1, same_count: 38, samples: 40, topic_key: "wifi" }] : []),
    ai_auto_topic_answers: () => [{ building_ids: [], org_wide: true, topic_key: "wifi" }],
    beds24_credit_usage_windows: () => [credit({}), credit({ actor_job: "cron", actor_kind: "auto", actor_name: null, actor_user_id: null, cost: 30, feature: "bookings_sync" })],
    guest_reply_assist_cost_since: () => 3_000_000,
    guest_reply_assist_cost_since_org: () => 2_500_000,
    notification_webhook_max_per_org: () => 5,
    notification_webhook_recent_stats: ({ p_organization_id }) => (p_organization_id === ORG ? [HOOK1, HOOK2, DRAFT].map((channel_id) => ({ channel_id, failed_7d: channel_id === HOOK1 ? 3 : 0, last_failure_at: channel_id === HOOK1 ? "2026-12-24T21:00:00Z" : null, last_failure_code: null, last_failure_error: channel_id === HOOK1 ? "leak_token_xyz" : null, total_7d: channel_id === HOOK1 ? 5 : 0 })) : []),
    read_org_secret: () => "bt55-token",
  };
}

const outside = vi.fn(async () => {
  throw new Error("outside call");
});
beforeEach(() => {
  Object.assign(now, { dbLacks: [], logs: [] });
  seed();
  for (const level of ["error", "warn", "info", "log"] as const) vi.spyOn(console, level).mockImplementation((...args) => void now.logs.push(args));
  vi.stubGlobal("fetch", outside);
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
  vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  for (const name of ["BEDS24_API_BASE_URL", "BEDS24_API_TOKEN", "BEDS24_API_REFRESH_TOKEN", "PLATFORM_HOME_ORGANIZATION_ID"]) vi.stubEnv(name, "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T05:00:00Z"));
});
afterEach(() => {
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  expect(db.writes).toEqual([]);
  expect(outside).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("연결 상태", () => {
  it("화면 본체와 같다 — 상태 · 시각(회사 시간대) · 실시간 신호", async () => {
    const data = await ok("integration_status");
    const screen = await getBeds24IntegrationStatus();
    if (!screen.ok) throw new Error("screen");
    expect(data.booking.state).toBe(beds24Tone(screen.status.connections));
    expect(data.booking).toMatchObject({
      guestMessagesUseBookingLink: true,
      links: [{ connectedAt: "2026-09-30T17:00-07:00", lastSuccessAt: "2026-12-24T20:00-08:00", state: "connected", use: "reservations" }],
      liveUpdates: { lastSignalAt: "2026-12-24T20:55-08:00", setUp: true },
      state: "connected",
    });
    expect(data.messengers).toMatchObject([{ name: "우리 워크스페이스", service: "slack", state: "connected" }]);
    expect(data.timeZone).toBe("America/Los_Angeles");
  });
  it("끊긴 연결 · 문제의 까닭은 아는 종류만", async () => {
    Object.assign(row("organization_integrations", { id: BOOKING }), { last_error_at: "2026-12-25T04:30:00Z", last_error_code: "refresh_token_invalid", status: "needs_reconnect" });
    Object.assign(row("organization_integrations", { id: SLACK }), { last_error_at: "2026-12-25T03:00:00Z", last_error_code: "leak_token_xyz" });
    const data = await ok("integration_status");
    expect(data.booking).toMatchObject({ links: [{ lastProblem: { kind: "refresh_token_invalid" }, state: "reconnect" }], state: "reconnect" });
    expect(data.booking.links[0].lastProblem).not.toHaveProperty("solved");
    expect(data.messengers[0].lastProblem).toEqual({ at: "2026-12-24T19:00-08:00", kind: "other", solved: true });
  });
  it("플랫폼이 준비한 연결로 도는 회사 — 화면처럼 「연결 안 됨」이되 예약은 들어온다고 알린다", async () => {
    db.tables.organization_integrations = [];
    vi.stubEnv("BEDS24_API_BASE_URL", "https://example.invalid");
    vi.stubEnv("BEDS24_API_TOKEN", "leak_token_xyz");
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", ORG);
    expect((await ok("integration_status")).booking).toMatchObject({ runsOnPlatformLink: true, state: "off" });
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", OTHER);
    expect((await ok("integration_status")).booking).not.toHaveProperty("runsOnPlatformLink");
  });
  it("플랫폼이 준비한 연결이 빠졌거나(설정 없음) 끊긴 회사 — 세 도구가 모두 「다시 연결」 이라 하고, 「연결 없음」 은 정말 없을 때만", async () => {
    const said = async () => [(await ok("integration_status")).booking.state, (await ok("automation_status")).bookingData.state, (await ok("connection_usage")).state];
    row("organization_integrations", { id: BOOKING }).status = "needs_reconnect";
    expect(await said()).toEqual(["reconnect", "reconnect", "reconnect"]);
    db.tables.organization_integrations = [];
    expect(await said()).toEqual(["off", "not_connected", "not_connected"]);
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", ORG);
    expect(await said()).toEqual(["reconnect", "reconnect", "reconnect"]);
    const data = await ok("integration_status");
    expect(data.booking.runsOnPlatformLink).toBe(true);
    expect(String(data.platformLinkNote)).toMatch(/not working/);
  });
  it("다른 회사의 플랫폼 설정이 비어 첫 까닭이 달라도, 이 회사의 끊긴 연결은 끊긴 것이다", async () => {
    vi.stubEnv("BEDS24_API_BASE_URL", "https://example.invalid");
    vi.stubEnv("BEDS24_API_TOKEN", "leak_token_xyz");
    row("organization_integrations", { id: BOOKING }).status = "needs_reconnect";
    expect([(await ok("integration_status")).booking.state, (await ok("automation_status")).bookingData.state, (await ok("connection_usage")).state]).toEqual(["reconnect", "reconnect", "reconnect"]);
    db.tables.organization_integrations = [];
    expect([(await ok("integration_status")).booking.state, (await ok("automation_status")).bookingData.state, (await ok("connection_usage")).state]).toEqual(["off", "not_connected", "not_connected"]);
  });
  it("오류 상태의 예약 연결 — 자료는 아직 새것이어도 다시 연결이 필요하다고 함께 알린다", async () => {
    for (const name of ["automation_status", "connection_usage"]) expect(JSON.stringify(await ok(name)), name).not.toContain("needsReconnect");
    row("organization_integrations", { id: BOOKING }).status = "error";
    expect((await ok("integration_status")).booking.state).toBe("reconnect");
    expect((await ok("automation_status")).bookingData).toMatchObject({ needsReconnect: true, state: "fresh" });
    expect(await ok("connection_usage")).toMatchObject({ connected: true, needsReconnect: true });
  });
  it("메신저 쪽만 못 읽으면 예약 연결은 답하고, 메신저는 「모름」 이다 — 없다고 하지 않는다", async () => {
    db.fail = (call) => call.table === "organization_slack_targets";
    const data = await ok("integration_status");
    expect(data.booking.state).toBe("connected");
    expect(data).not.toHaveProperty("messengers");
    expect(data.unreadable).toEqual(["messengers"]);
    expect(String(data.unreadableNote)).toMatch(/unknown/);
    db.fail = null;
    expect(await ok("integration_status")).not.toHaveProperty("unreadable");
  });
  it("비밀값을 다시 만든 뒤에 받은 신호가 없으면 화면처럼 비운다", async () => {
    row("organization_secret_refs", { purpose: "beds24.webhook_secret" }).updated_at = "2026-12-25T04:59:00Z";
    expect((await ok("integration_status")).booking.liveUpdates).toEqual({ setUp: true });
  });
});

describe("알림 채널", () => {
  it("화면 목록과 같다 — 이름 · 상태 · 받는 알림", async () => {
    const data = await ok("notification_channels");
    const screen = await channelScreen();
    const rows = channelListRows(screen);
    expect(rows).toHaveLength(2);
    const chat = data.channels.filter((item: Data) => item.service === "slack");
    expect(chat.map((item: Data) => item.name)).toEqual([rows[0]!.name, "야간 [code]"]);
    expect(chat.map((item: Data) => [item.state, item.events.length])).toEqual([["on", 2], ["failing", 1]]);
    expect(rows.map((item) => item.tone)).toEqual(["connected", "failing"]);
    expect(chat[0]).toMatchObject({ bookingDetails: true, lastSentAt: "2026-12-24T14:05-08:00", name: "#ops-room" });
    const [cancelled, assigned] = [screen.eventTitles["reservation.cancelled"], screen.eventTitles["cleaning.assignment_changed"]];
    expect(chat[0].events).toEqual(expect.arrayContaining([{ onlyWhen: { channels: ["airbnb"], minNights: 3 }, title: cancelled }, { buildings: ["하우스 0"], language: "ja", title: assigned }]));
    expect(chat[1]).toMatchObject({ events: [{ buildings: "none_left", title: cancelled }], lastProblem: { kind: "is_archived" } });
  });
  it("웹훅도 같은 목록에 — 만들다 만 것은 수만", async () => {
    const data = await ok("notification_channels");
    expect(data.channels.filter((item: Data) => item.service !== "slack")).toMatchObject([{ name: "회계 연동", service: "zapier", state: "on" }, { name: "….partner.example", service: "webhook", state: "paused_auto" }]);
    expect(data.unfinished).toBe(1);
  });
  it("보낼 토큰이 없으면 화면처럼 「보내지 않음」 — 연결됐다고 하지 않는다", async () => {
    db.tables.organization_secret_refs = table("organization_secret_refs").filter((item) => item.purpose !== "slack.bot_token");
    db.rpcs.read_org_secret = () => null;
    const data = await ok("notification_channels");
    const screen = await channelScreen();
    expect(channelListRows(screen)[0]!.tone).toBe("not_sending");
    expect(data.channels[0].state).toBe("off");
  });
  it("회사 웹훅 주소로 보내는 자리도 켜진 것으로 본다", async () => {
    db.tables.organization_slack_targets = [];
    table("organization_secret_refs").push({ last4: "bt55", organization_id: ORG, purpose: "slack.webhook.ops_alert", updated_at: "2026-10-01T00:00:00Z", updated_by: null });
    const data = await ok("notification_channels");
    expect(data.channels.filter((item: Data) => item.service === "slack").map((item: Data) => item.state)).toEqual(["on", "needs_channel"]);
  });
  it("셀프 체크인이 없는 환경이면 꺼진 것으로 보고, 다른 오류는 실패다", async () => {
    for (const code of ["PGRST106", "PGRST205", "42P01", "3F000"]) {
      db.fail = (call) => call.table === "property_settings" && code;
      expect((await run("notification_channels")).ok, code).toBe(true);
    }
    db.fail = (call) => call.table === "property_settings" && "42501";
    expect((await run("notification_channels")).error).toBe("failed");
    // `head` 요청은 오류 본문이 없어 까닭을 알 수 없다.
    expect(db.calls.filter((call) => call.table === "property_settings").every((call) => !call.head)).toBe(true);
  });
  it("이름에 붙여 넣은 비밀은 가리고 보통 이름은 그대로", async () => {
    row("notification_channels", { id: CH2 }).display_name = "xoxb-1234567890-secretsub";
    row("notification_channels", { id: HOOK1 }).display_name = "n8n.mycorp.cloud/webhook/secretsub1";
    row("organization_integrations", { id: SLACK }).metadata = { team_name: "whsec_secretsubABCDEFGH123456" };
    row("organization_slack_targets", { target: "automation.daily_report" }).channel_name = "services/T0AAA/B0BBB/secretsub";
    const text = JSON.stringify([await ok("notification_channels"), await ok("integration_status"), await ok("webhook_delivery_status"), await ok("automation_status")]);
    expect(text).not.toMatch(/secretsub|T0AAA/);
    expect(text).toContain("#ops-room");
  });
  it("모르는 서비스의 채널도 빠뜨리지 않는다", async () => {
    table("notification_channels").push({ created_at: "2026-12-01T00:00:00Z", display_name: "라인방", id: ID(77), include_booking_details: false, organization_id: ORG, provider: "line", provider_ref: "x" });
    expect((await ok("notification_channels")).channels.at(-1)).toMatchObject({ name: "라인방", service: "line", state: "unknown" });
  });
});

describe("웹훅 발송", () => {
  it("화면 값과 같고 실패 까닭은 종류로만", async () => {
    const data = await ok("webhook_delivery_status");
    const screen = await loadNotificationWebhooks();
    if (!screen.ok) throw new Error("screen");
    const [first, second] = data.webhooks;
    expect(first.last7Days).toMatchObject({ failed: screen.webhooks[0]!.recent7d!.failed, failureKinds: { http_500: 1, other: 1, timeout: 1 }, total: screen.webhooks[0]!.recent7d!.total, waitingRetry: 1 });
    expect(first).toMatchObject({ lastFailure: { at: "2026-12-24T13:00-08:00", kind: "other" }, name: "회계 연동", state: "on" });
    expect(second).toMatchObject({ pausedAt: "2026-12-22T02:00-08:00", pausedReason: "address_gone", state: "paused_auto" });
    expect(data).toMatchObject({ from: "2026-12-18", rejectedToday: 4, to: "2026-12-24" });
    expect(data.webhooks).toHaveLength(2);
  });
  it("도메인 앞마디가 열쇠인 서비스 — 등록 도메인만, 이름이 빈 웹훅도", async () => {
    row("notification_webhooks", { channel_id: HOOK2 }).url_host = "secretsub1a2b.m.pipedream.net";
    const [, second] = (await ok("webhook_delivery_status")).webhooks;
    expect([second.host, second.name]).toEqual(["….pipedream.net", "….pipedream.net"]);
    expect((await ok("notification_channels")).channels.at(-1).name).toBe("….pipedream.net");
  });
  it("사람이 멈춘 웹훅", async () => {
    Object.assign(row("notification_webhooks", { channel_id: HOOK2 }), { paused_reason: null, status: "paused" });
    expect((await ok("webhook_delivery_status")).webhooks[1]).toMatchObject({ pausedReason: "by_person", state: "paused" });
  });
  it("실패가 한 번에 읽는 줄 수를 넘으면 종류의 수가 일부라고 알린다", async () => {
    db.maxRows = 2;
    db.tables.notification_channels = table("notification_channels").filter((item) => item.id === HOOK1);
    expect((await ok("webhook_delivery_status")).webhooks[0].last7Days).toMatchObject({ failed: 3, failureKindsCapped: true });
  });
});

describe("자동화", () => {
  it("화면 본체와 같다 — 켜짐 · 시각 · 받는 채널 · 실행 수", async () => {
    const data = await ok("automation_status");
    const live = await loadAutomationLive();
    if (!live.ok) throw new Error("screen");
    const screen = live.data.jobs;
    expect(data.jobs.map((item: Data) => [item.job, item.on, item.sendTime, item.weekdays])).toEqual(screen.map((item) => [item.jobKey, item.enabled, item.sendTime, item.weekdays]));
    expect(data.jobs[0]).toMatchObject({ lastSentAt: "2026-12-24T06:30-08:00", nextSendAt: "2026-12-25T06:30-08:00", receivers: [{ languages: ["ko", "en"], name: "#reports" }], results: { failed: 2, in_progress: 1, sent: 1, skipped: 1 } });
    expect(data.jobs[0].reasons).toEqual(expect.arrayContaining([{ count: 1, reason: "fetch_failed", result: "failed" }, { count: 1, reason: "other", result: "failed" }, { count: 1, reason: "gate_stale", result: "skipped" }]));
    expect(data.jobs[1]).toMatchObject({ job: "cleaning_list", on: false });
    expect(data.jobs[1]).not.toHaveProperty("nextSendAt");
    expect(data.bookingData).toEqual({ lastSyncAt: "2026-12-24T20:30-08:00", state: "fresh" });
    expect(nextScheduledSend((await loadJobs(fakeClient(false) as never, ORG)).daily_report, new Date())?.toISOString()).toBe("2026-12-25T14:30:00.000Z");
  });
  it("건너뛴 실행만 있어도 답한다 — 채널 · 언어 · 날짜가 비어 있다", async () => {
    db.tables.automation_runs = [runRow(1, "2026-12-24T14:30:00Z", "skipped", "no_destination", { channel_key: null, locale: null, message: null, target_date: null })];
    const data = await ok("automation_status");
    expect(data.runs).toEqual([{ at: "2026-12-24T06:30-08:00", job: "daily_report", reason: "no_destination", result: "skipped", trigger: "scheduled" }]);
    // 처리를 마친 날이 있어도 보낸 적이 없으면 보냈다고 하지 않는다.
    expect(data.jobs[0]).not.toHaveProperty("lastSentAt");
    expect(JSON.stringify(data)).not.toContain("lastDoneOn");
  });
  it("마지막으로 보낸 시각은 기간 밖이어도 찾는다", async () => {
    db.tables.automation_runs = [runRow(1, "2026-11-01T14:30:00Z", "sent", null), runRow(2, "2026-11-02T14:30:00Z", "sent", null), runRow(3, "2026-12-24T14:30:00Z", "failed", "timeout")];
    expect((await ok("automation_status")).jobs[0].lastSentAt).toBe("2026-11-02T06:30-08:00");
  });
  it("명단이 바뀌면 다시 보내기", async () => {
    const said = async () => [(await ok("automation_status")).jobs[0].resendsOnChange, (await loadJobs(fakeClient(false) as never, ORG)).daily_report.settings.resend.enabled];
    expect(await said()).toEqual([true, true]);
    row("automation_jobs", { job_key: "daily_report" }).settings = { resend: { enabled: false } };
    expect(await said()).toEqual([undefined, false]);
  });
  it("날짜 · 자동화로 좁힌다 — 날은 회사 시간대", async () => {
    const day = await ok("automation_status", { from: "2026-12-23", job: "daily_report", to: "2026-12-23" });
    expect(day.jobs).toHaveLength(1);
    expect(day.jobs[0].results).toEqual({ failed: 2, in_progress: 0, sent: 0, skipped: 1 });
    expect(day.runs.map((item: Data) => item.at)).toEqual(["2026-12-23T06:32-08:00", "2026-12-23T06:31-08:00", "2026-12-23T06:30-08:00"]);
    expect((await ok("automation_status", { from: "2026-12-10", to: "2026-12-11" })).jobs[0].results).toEqual({ failed: 0, in_progress: 0, sent: 0, skipped: 0 });
  });
  it("보내는 중에서 5분이 지난 줄은 멈춘 실패다", async () => {
    row("automation_runs", { id: "r-5" }).created_at = "2026-12-25T04:50:00Z";
    expect((await ok("automation_status")).jobs[0]).toMatchObject({ reasons: expect.arrayContaining([{ count: 1, reason: "interrupted", result: "failed" }]), results: { failed: 3, in_progress: 0 } });
  });
  it("지금이 보내는 시간대면 다음 시각 대신 그렇게 알린다", async () => {
    vi.setSystemTime(new Date("2026-12-25T15:00:00Z"));
    const [first] = (await ok("automation_status")).jobs;
    expect(first.dueNow).toBe(true);
    expect(first).not.toHaveProperty("nextSendAt");
  });
  it("예약 자료 — 오래됨 · 연결 없음", async () => {
    row("beds24_integration_sync_state", { integration_id: BOOKING }).bookings_modified_cursor = "2026-12-20T00:00:00Z";
    expect((await ok("automation_status")).bookingData.state).toBe("stale");
    db.tables.organization_integrations = [];
    expect((await ok("automation_status")).bookingData).toEqual({ state: "not_connected" });
  });
  it("1,000줄을 넘어도 이어 읽어 센다", async () => {
    db.maxRows = 3;
    db.tables.automation_runs = Array.from({ length: 30 }, (_, n) => runRow(n, "2026-12-24T14:30:00Z", "sent", null));
    const data = await ok("automation_status");
    expect([data.jobs[0].results.sent, data.runs.length, data.runsOmitted]).toEqual([30, 20, 10]);
  });
});

describe("연결 사용량", () => {
  it("화면 값과 같고 직원 이름은 없다", async () => {
    for (const [range, screenRange] of [["now", "5m"], ["last_hour", "1h"], ["today", "today"], ["last_7_days", "7d"]] as const) {
      const data = await ok("connection_usage", { range });
      const screen = await loadBeds24CreditDetail(screenRange);
      if (!screen.ok) throw new Error("screen");
      const sum = (kind: string) => screen.data.actors.filter((actor) => actor.kind === kind).reduce((total, actor) => total + actor.credits, 0);
      expect(data, range).toMatchObject({ now: { limit: 200, remaining: 150, state: "ok" }, used: { bySource: { automatic: sum("auto"), outside: sum("outside"), staff: sum("user") }, total: screen.data.total } });
      expect(data.used.byFeature).toEqual(screen.data.features.map(({ credits, feature }) => ({ credits, feature })));
      expect(data.used.total).toBeGreaterThan(0);
    }
  });
  it("쉬는 중 · 연결 없음", async () => {
    table("beds24_sync_locks").push({ expires_at: "2026-12-25T05:03:00Z", metadata: {}, name: `api_cooldown:${BOOKING}`, reason: "rate_limit" });
    expect(await ok("connection_usage")).toMatchObject({ now: { pausedUntil: "2026-12-24T21:03-08:00", state: "stop" } });
    db.tables.organization_integrations = [];
    const none = await ok("connection_usage");
    expect(none.connected).toBe(false);
    for (const key of ["used", "now"]) expect(none).not.toHaveProperty(key);
  });
});

describe("AI 설정", () => {
  it("화면 값과 같다 — 상태 · 동의 · 사용 비율(돈은 없다)", async () => {
    const data = await ok("ai_settings_status");
    const screen = await getAiSettingsPage();
    if (!screen.ok) throw new Error("screen");
    expect(data.status).toBe(aiSettingsStatus(screen.state));
    expect(data).toMatchObject({ consents: { autoSendTerms: "agreed", overseasProcessing: "agreed", pastConversationUse: "agreed" }, status: "on", usage: { counts: screen.usage.counts, month: "2026-12", percentOfLimit: screen.usage.percent } });
    expect(screen.usage.percent).toBe(25);
    expect(JSON.stringify(data)).not.toMatch(/2500000|10000000|microUsd/i);
    const past = await getPastConversationImport();
    if (!past.ok) throw new Error("screen");
    expect(data.pastImport).toMatchObject({ candidates: past.job!.candidates, from: "2026-06-01", processed: 90, status: "done", total: 90 });
  });
  it("멈춤 · 동의 거둠 · 옛 판 · 한도", async () => {
    const settings = row("ai_org_settings", { organization_id: ORG });
    settings.paused_at = "2026-12-24T08:00:00Z";
    expect(await ok("ai_settings_status")).toMatchObject({ pausedAt: "2026-12-24T00:00-08:00", status: "paused" });
    row("ai_consents", { kind: "overseas_processing" }).revoked_at = "2026-12-24T08:00:00Z";
    expect(await ok("ai_settings_status")).toMatchObject({ consents: { overseasProcessing: "withdrawn" }, status: "withdrawn" });
    settings.paused_at = null;
    Object.assign(row("ai_consents", { kind: "overseas_processing" }), { revoked_at: null, text_version: "2020-01" });
    expect(await ok("ai_settings_status")).toMatchObject({ consents: { overseasProcessing: "old_version" }, status: "consent" });
    db.rpcs.guest_reply_assist_cost_since_org = () => 10_000_000;
    expect(await ok("ai_settings_status")).toMatchObject({ status: "capReached", usage: { percentOfLimit: 100 } });
    row("organization_settings", { organization_id: ORG }).guest_ai_monthly_cap_micro_usd = 0;
    const zero = await ok("ai_settings_status");
    expect(zero.status).toBe("capZero");
    expect(zero.usage).not.toHaveProperty("percentOfLimit");
  });
  it("지난 대화 가져오기만 못 읽으면 그 칸만 모름 — 「한 적 없음」 이 아니다", async () => {
    db.fail = (call) => call.table === "ai_import_jobs";
    const data = await ok("ai_settings_status");
    expect(data).toMatchObject({ status: "on", unreadable: ["pastImport"] });
    expect(data).not.toHaveProperty("pastImport");
  });
  it("모바일에는 지난 대화 가져오기 화면이 없다 — 읽지도 않는다", async () => {
    expect(await ok("ai_settings_status", {}, sessionOf(), "mobile")).not.toHaveProperty("pastImport");
    expect(db.calls.some((call) => call.table === "ai_import_jobs")).toBe(false);
  });
});

describe("자동 응답", () => {
  it("화면 값과 같다 — 주제 점수 · 건물 · 기다리는 답", async () => {
    const data = await ok("auto_reply_status");
    const [screen, list] = [await getAutoReplyView(), await listWaitingAutoReplies()];
    if (!screen.ok || !list.ok) throw new Error("screen");
    const wifi = screen.view.topics.find((topic) => topic.key === "wifi")!;
    expect(wifi).toMatchObject({ mode: "auto", samples: 40, state: "ready" });
    expect(data.topics).toHaveLength(screen.view.topics.length);
    expect(data.topics.find((topic: Data) => topic.name === wifi.name)).toEqual({ matchPct: wifi.matchPct, mode: "auto", name: wifi.name, reaskPct: wifi.reaskPct, samples: 40, state: "ready" });
    expect(data).toMatchObject({ buildings: { off: ["하우스 1"], on: ["하우스 0"] }, notSendingBecause: [], startedAt: "2026-11-30T16:00-08:00", state: "on", conditions: { channels: ["airbnb"], stages: ["staying"], waitMinutes: 15 } });
    expect(data.waiting).toEqual({ sendsByItself: list.rows.filter((item) => item.mode === "auto").length, staffCheck: list.rows.filter((item) => item.mode === "confirm").length });
    expect(data.waiting).toEqual({ sendsByItself: 1, staffCheck: 2 });
  });
  it("이번 달 한도가 찼거나 0 이면 스스로 보내지 않는다", async () => {
    db.rpcs.guest_reply_assist_cost_since_org = () => 10_000_000;
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual(["monthly_limit_reached"]);
    db.rpcs.guest_reply_assist_cost_since_org = () => 0;
    row("organization_settings", { organization_id: ORG }).guest_ai_monthly_cap_micro_usd = 0;
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual(["monthly_limit_reached"]);
  });
  it("한도 판정은 자동 응답이 예약하는 금액으로 — 초안은 되고 자동 응답은 안 되는 구간", async () => {
    const spent = (left: number) => (db.rpcs.guest_reply_assist_cost_since_org = () => 10_000_000 - left);
    spent(100_000);
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual([]);
    spent(99_999);
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual(["monthly_limit_reached"]);
    // AI 설정은 화면과 같은 판정(초안 한 건) 그대로다.
    expect((await ok("ai_settings_status")).status).toBe("on");
    spent(5_000_000);
    vi.stubEnv("GUEST_AI_MONTHLY_CAP_USD", "20");
    db.rpcs.guest_reply_assist_cost_since = () => 20_000_000 - 100_000;
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual([]);
    db.rpcs.guest_reply_assist_cost_since = () => 20_000_000 - 99_999;
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual(["monthly_limit_reached"]);
  });
  it("멈추면 이미 기다리던 자동 답도 곧 나가지 않는다", async () => {
    row("ai_org_settings", { organization_id: ORG }).auto_paused_at = "2026-12-24T08:00:00Z";
    expect((await ok("auto_reply_status")).waiting).toEqual({ sendsByItself: 0, staffCheck: 2 });
  });
  it("보내지 않는 까닭 — 켜져 있어도 스스로 보내지 않으면 알린다", async () => {
    const settings = row("ai_org_settings", { organization_id: ORG });
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "");
    expect((await ok("auto_reply_status")).notSendingBecause).toEqual(["sending_switched_off"]);
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
    row("ai_auto_building_settings", { building_id: B1 }).enabled = false;
    db.tables.ai_auto_policies = [];
    row("ai_consents", { kind: "auto_send_terms" }).revoked_at = "2026-12-20T00:00:00Z";
    expect(await ok("auto_reply_status")).toMatchObject({ notSendingBecause: ["auto_send_terms_not_agreed", "no_topic_set_to_auto", "no_building_on"], waiting: { sendsByItself: 0, staffCheck: 2 } });
    settings.auto_paused_at = "2026-12-24T08:00:00Z";
    expect(await ok("auto_reply_status")).toMatchObject({ pausedAt: "2026-12-24T00:00-08:00", state: "paused" });
    settings.auto_started_at = null;
    expect((await ok("auto_reply_status")).state).toBe("not_started");
    settings.enabled = false;
    expect((await ok("auto_reply_status")).state).toBe("ai_off");
  });
});

describe("권한 · 회사", () => {
  const allowed: [string, Tier, string, Data, string[]][] = [
    ["어드민 · 대시보드", "admin", "admin", {}, NAMES],
    ["어드민 · 모바일", "admin", "mobile", {}, NAMES.slice(0, 6)],
    ["매니저 · 대시보드", "manager", "admin", {}, ["ai_settings_status", "auto_reply_status"]],
    ["매니저 · 모바일", "manager", "mobile", {}, ["ai_settings_status"]],
    ["스태프", "staff", "mobile", {}, []],
    ["지원 보기", "admin", "admin", { supportMode: { organizationId: ORG } }, []],
  ];
  it.each(allowed)("%s", async (_label, tier, surface, over, names) => {
    for (const name of NAMES) expect([name, (await run(name, {}, sessionOf(tier, over), surface)).ok]).toEqual([name, names.includes(name)]);
  });
  it("세션에는 있어도 DB 에서 빠진 권한이면 읽기 전에 막는다", async () => {
    for (const [name, key] of [["integration_status", "integrations.read"], ["notification_channels", "integrations.read"], ["webhook_delivery_status", "admin_web.access"], ["automation_status", "ops_admin.access"], ["connection_usage", "ops_admin.access"], ["ai_settings_status", "guest_messages.view"], ["auto_reply_status", "guest_messages.view"]] as const) {
      now.dbLacks = [key];
      db.calls.length = 0;
      expect((await run(name)).error, name).toBe("no_permission");
      expect(db.calls.filter((call) => !["memberships", "platform_admins"].includes(call.table)), name).toEqual([]);
    }
  });
  it("모든 읽기가 이 회사로 좁혀진다", async () => {
    for (const name of NAMES) await ok(name);
    const shared = new Set(["rpc.guest_reply_assist_cost_since", "rpc.beds24_credit_usage_windows", "beds24_sync_locks", "platform_admins", "profiles", "organizations"]);
    const wide = db.calls.filter((call) => !shared.has(call.table) && !JSON.stringify(call.ops).includes(ORG)).map((call) => call.table);
    // 예약 연결 고르기 본체(`listBeds24Connections`)만 온 회사의 줄(번호 · 상태)을 읽고 이 회사 것을 고른다.
    expect([...new Set(wide)]).toEqual(["organization_integrations"]);
  });
  it("아무것도 연결하지 않은 새 회사 — 오류 없이 비어 있다", async () => {
    const { memberships, organizations, platform_admins } = db.tables;
    db.tables = { ...Object.fromEntries(Object.keys(db.tables).map((name) => [name, []])), memberships: memberships!, organizations: organizations!, platform_admins: platform_admins! };
    Object.assign(db.rpcs, { ai_auto_quality: () => [], ai_auto_topic_answers: () => [], guest_reply_assist_cost_since: () => 0, guest_reply_assist_cost_since_org: () => 0, notification_webhook_recent_stats: () => [] });
    expect(await ok("integration_status")).toMatchObject({ booking: { links: [], state: "off" }, messengers: [] });
    expect(await ok("notification_channels")).toMatchObject({ channels: [] });
    expect(await ok("webhook_delivery_status")).toMatchObject({ rejectedToday: 0, webhooks: [] });
    expect((await ok("automation_status")).jobs.map((item: Data) => item.on)).toEqual([false, false]);
    expect(await ok("connection_usage")).toMatchObject({ connected: false });
    expect(await ok("ai_settings_status")).toMatchObject({ consents: { overseasProcessing: "none" }, pastImport: "never", status: "new" });
    expect(await ok("auto_reply_status")).toMatchObject({ state: "ai_off", waiting: { sendsByItself: 0, staffCheck: 0 } });
  });
});

describe("비밀값 · 실패", () => {
  it("표식 값이 결과 · 근거 · 로그 어디에도 없고, 비밀을 푸는 함수를 부르지 않는다", async () => {
    Object.assign(row("organization_integrations", { id: BOOKING }), { last_error_at: "2026-12-25T04:30:00Z", last_error_code: "leak_token_xyz" });
    const seen = await Promise.all(NAMES.map((name) => run(name)));
    const text = JSON.stringify([seen, now.logs]);
    for (const mark of MARKS) expect(text, mark).not.toContain(mark);
    expect(seen.every((result) => result.ok)).toBe(true);
    expect(db.calls.map((call) => call.table)).not.toContain("rpc.read_org_secret");
    // 내용 칸은 고르지도 않는다.
    const picked = db.calls.flatMap((call) => call.ops.filter(([op]) => op === "select").map(([, cols]) => `${call.table}: ${String(cols)}`));
    expect(picked.filter((line) => /url_last4|secret_last4|payload|\bmessage\b|\bbody\b/.test(line))).toEqual([]);
  });
  it("읽기가 하나라도 실패하면 「꺼짐」 「0건」이 아니라 실패다", async () => {
    // 화면에서도 답과 상관없는 읽기 — 답에 쓰지 않는 값이다.
    const harmless = new Set(["beds24_credit_usage"]);
    for (const name of NAMES) {
      db.fail = null;
      db.calls.length = 0;
      await ok(name);
      const reads = new Map(db.calls.map((call: FakeCall) => [`${call.table}|${JSON.stringify(call.ops.filter(([op]) => op === "select" || op === "eq"))}`, call.table]));
      expect(reads.size).toBeGreaterThan(3);
      for (const [key, tableName] of reads) {
        if (harmless.has(tableName)) continue;
        db.fail = (call) => `${call.table}|${JSON.stringify(call.ops.filter(([op]) => op === "select" || op === "eq"))}` === key;
        const result = await run(name);
        // 답의 한 부분만 쓰는 읽기 — 그 칸을 「모름」 으로 적고 나머지는 답한다.
        if (result.ok) {
          expect([name, tableName, result.data.unreadable]).toEqual(name === "integration_status" ? [name, tableName, ["messengers"]] : ["ai_settings_status", "ai_import_jobs", ["pastImport"]]);
          if (name === "integration_status") expect(["invite_codes", "organization_slack_targets"].includes(tableName) || key.includes('"slack"') || key.includes("purpose, last4"), key).toBe(true);
          continue;
        }
        const gate = tableName === "memberships" || tableName === "platform_admins";
        expect([name, key, result.error]).toEqual([name, key, gate ? expect.stringMatching(/no_permission|failed/) : "failed"]);
      }
    }
  });
  it("표가 없을 때의 수 세기(오류도 수도 없는 응답)는 0 이 아니라 실패다", async () => {
    const counted = new Set<string>();
    db.lost = (call) => call.head && Boolean(counted.add(call.table));
    const seen = await Promise.all(NAMES.map((name) => run(name)));
    db.lost = null;
    expect(counted.size).toBeGreaterThan(0);
    expect(NAMES.filter((_, index) => seen[index]!.ok)).not.toContain("ai_settings_status");
    expect(seen[6]!.error).toBe("failed");
  });
  it("읽는 도중 던져도 실패로 끝난다", async () => {
    db.rpcs.notification_webhook_recent_stats = () => [];
    expect((await run("webhook_delivery_status")).error).toBe("failed");
  });
});
