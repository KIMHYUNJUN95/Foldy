import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("./slack-test-db").createFakeSlackDb>,
  session: null as null | { capabilities: string[]; organization: { id: string }; user: { id: string } },
}));

vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));
vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: async () => (h.session ? { ok: true, session: h.session } : { ok: false, status: 401 }),
}));

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";
import {
  createSlackChannel,
  disconnectSlack,
  getSlackIntegrationStatus,
  listSlackChannels,
  recheckSlackTarget,
  saveSlackWebhook,
  setSlackTargetChannel,
  testSlackConnection,
  testSlackTarget,
} from "@/actions/slack-integration";
import { clearSlackChannelCache } from "@/lib/slack/integration";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

h.db = createFakeSlackDb();
const fetchMock = createSlackFetchMock();

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const TOKEN = "xoxb-org-token-DO-NOT-LEAK";
const OTHER_TOKEN = "xoxb-other-token-DO-NOT-LEAK";
const HOOK = "https://hooks.slack.com/services/T000/B000/secretpartXYZ1";

const logs: string[] = [];
const manager = () => ({ capabilities: ["integrations.read", "integrations.manage"], organization: { id: ORG }, user: { id: USER } });

function connect(org = ORG, token = TOKEN, status = "connected") {
  h.db.tables.organization_integrations.push({
    id: `int-${org}`, organization_id: org, provider: "slack", purpose: "workspace", method: "oauth", status,
    external_account_id: "T111", scopes: ["chat:write"], metadata: { team_name: "Haru", bot_user_id: "U0" },
    last_success_at: null, last_error_at: null, last_error_code: null, created_at: "2026-12-01T00:00:00Z",
  });
  h.db.putSecret(org, "slack.bot_token", token);
}

beforeEach(() => {
  h.db.reset();
  Object.assign(h.db.tables, {
    organizations: [
      { id: ORG, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" },
      { id: OTHER, timezone: "America/New_York", currency_code: "USD", country_code: "US", default_locale: "en" },
    ],
    notification_channels: [],
    notification_channel_subscriptions: [],
  });
  fetchMock.reset();
  clearSlackChannelCache();
  resetPlatformHomeWarningForTests();
  logs.length = 0;
  vi.stubGlobal("fetch", fetchMock.fetchMock);
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(JSON.stringify(args)));
  }
  h.session = manager();
});

afterEach(() => {
  for (const line of logs) {
    for (const secret of [TOKEN, OTHER_TOKEN, HOOK]) expect(line).not.toContain(secret);
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("권한", () => {
  const writes = [
    () => saveSlackWebhook("daily_report", HOOK),
    () => testSlackConnection(),
    () => testSlackTarget("daily_report"),
    () => listSlackChannels(),
    () => createSlackChannel("ops", false),
    () => setSlackTargetChannel("daily_report", "C1"),
    () => recheckSlackTarget("daily_report"),
    () => disconnectSlack(),
  ];

  it("로그인 안 됨 → 모두 forbidden", async () => {
    h.session = null;
    for (const call of [...writes, () => getSlackIntegrationStatus()]) expect(await call()).toEqual({ ok: false, error: "forbidden" });
  });

  it("integrations.read 만 → 상태 읽기만 되고 바꾸기 · Slack 부르기는 forbidden", async () => {
    connect();
    h.session = { capabilities: ["integrations.read"], organization: { id: ORG }, user: { id: USER } };
    for (const call of writes) expect(await call()).toEqual({ ok: false, error: "forbidden" });
    expect((await getSlackIntegrationStatus()).ok).toBe(true);
    expect(fetchMock.requests).toHaveLength(0);
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(TOKEN);
  });

  it("권한이 아예 없으면 상태 읽기도 forbidden", async () => {
    h.session = { capabilities: [], organization: { id: ORG }, user: { id: USER } };
    expect(await getSlackIntegrationStatus()).toEqual({ ok: false, error: "forbidden" });
  });

  // 0-G G1: 가짜 회사 "platform" 세션은 없어졌다 — 「회사 없음」 갈래 시험도 뺀다.
});

describe("saveSlackWebhook", () => {
  it("hooks.slack.com/services 주소만 저장 · 끝 4자리만 돌려줌", async () => {
    const res = await saveSlackWebhook("daily_report", `  ${HOOK} `);
    expect(res).toEqual({ ok: true, last4: "XYZ1" });
    expect(h.db.secrets.get(`${ORG}|slack.webhook.daily_report`)).toBe(HOOK);
    expect(JSON.stringify(res)).not.toContain("hooks.slack.com");
  });
  it("다른 주소 · 잘못된 자리는 거절", async () => {
    expect(await saveSlackWebhook("daily_report", "https://evil.test/services/x")).toEqual({ ok: false, error: "invalid_url" });
    expect(await saveSlackWebhook("daily_report", "http://hooks.slack.com/services/x")).toEqual({ ok: false, error: "invalid_url" });
    expect(await saveSlackWebhook("daily_report", "https://user@hooks.slack.com/services/x")).toEqual({ ok: false, error: "invalid_url" });
    expect(await saveSlackWebhook("payroll", HOOK)).toEqual({ ok: false, error: "invalid_target" });
    expect(await saveSlackWebhook("automation.Bad Key", HOOK)).toEqual({ ok: false, error: "invalid_target" });
    expect(h.db.secrets.size).toBe(0);
  });
  it("빈 값이면 지움", async () => {
    h.db.putSecret(ORG, "slack.webhook.ops_alert", HOOK);
    expect(await saveSlackWebhook("ops_alert", "")).toEqual({ ok: true, last4: null });
    expect(h.db.secrets.has(`${ORG}|slack.webhook.ops_alert`)).toBe(false);
  });
  it("저장 실패면 save_failed", async () => {
    h.db.failRpc.add("write_org_secret");
    expect(await saveSlackWebhook("daily_report", HOOK)).toEqual({ ok: false, error: "save_failed" });
  });
});

describe("testSlackConnection", () => {
  it("연결 없으면 not_connected", async () => {
    expect(await testSlackConnection()).toEqual({ ok: false, error: "not_connected" });
  });
  it("auth.test 성공이면 connected · 마지막 성공 시각", async () => {
    connect(ORG, TOKEN, "error");
    fetchMock.api("auth.test", { ok: true });
    expect(await testSlackConnection()).toEqual({ ok: true });
    expect(h.db.tables.organization_integrations[0]).toMatchObject({ status: "connected" });
    expect(h.db.tables.organization_integrations[0].last_success_at).toBeTruthy();
    expect(fetchMock.requests[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });
  it("토큰이 무효면 needs_reconnect", async () => {
    connect();
    fetchMock.api("auth.test", { ok: false, error: "token_revoked" });
    expect(await testSlackConnection()).toEqual({ ok: false, error: "token_revoked" });
    expect(h.db.tables.organization_integrations[0]).toMatchObject({ status: "needs_reconnect", last_error_code: "token_revoked" });
  });
  it("자기 회사 토큰만 쓴다", async () => {
    connect(OTHER, OTHER_TOKEN);
    expect(await testSlackConnection()).toEqual({ ok: false, error: "not_connected" });
    expect(fetchMock.requests).toHaveLength(0);
  });
});

describe("testSlackTarget", () => {
  it("자리 채널로 봇이 보냄", async () => {
    connect();
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", enabled: true, status: "ok" });
    fetchMock.api("chat.postMessage", { ok: true });
    expect(await testSlackTarget("daily_report")).toEqual({ ok: true, via: "bot" });
    expect(fetchMock.form(0).channel).toBe("C1");
  });
  it("보낼 곳이 없으면 not_configured (다른 회사 env 로 새지 않음)", async () => {
    vi.stubEnv("SLACK_DAILY_REPORT_WEBHOOK_URL", HOOK);
    expect(await testSlackTarget("daily_report")).toEqual({ ok: false, error: "not_configured" });
    expect(fetchMock.requests).toHaveLength(0);
  });
});

// 0-I ①-b — 시험 발송은 그 채널이 실제로 받는 글 모양으로(첫 예약 알림 → 없으면 첫 알림 · 발송 언어 · 「예약 정보 포함」 · 보기 값 · [테스트]).
describe("testSlackTarget — 채널이 받는 글 모양", () => {
  const SLOT = "automation.cancel_alert";
  const CH = "aaaaaaaa-0000-4000-8000-00000000000a";
  const channel = (org: string, includeBooking: boolean, id = CH) =>
    h.db.tables.notification_channels.push({ id, organization_id: org, provider: "slack", provider_ref: SLOT, display_name: null, include_booking_details: includeBooking });
  const sub = (org: string, eventKey: string, locale: string | null = null, channelId = CH) =>
    h.db.tables.notification_channel_subscriptions.push({ organization_id: org, channel_id: channelId, event_key: eventKey, building_ids: [], locale, conditions: {} });
  const ready = (org = ORG) => {
    connect(org, org === ORG ? TOKEN : OTHER_TOKEN);
    h.db.tables.organization_slack_targets.push({ organization_id: org, target: SLOT, channel_id: "C9", enabled: true, status: "ok" });
    fetchMock.api("chat.postMessage", { ok: true });
  };

  it("「예약 정보 포함」 켬 + 예약 알림 → 카드 · [테스트] · 보기 값 · 실제 예약 아님 줄 · 안쪽 키 없음", async () => {
    ready();
    channel(ORG, true);
    sub(ORG, "cleaning.completed");
    sub(ORG, "reservation.cancelled");
    expect(await testSlackTarget(SLOT)).toEqual({ ok: true, via: "bot" });
    const form = fetchMock.form(0);
    expect(form.channel).toBe("C9");
    expect(form.text).toBe("[테스트] ❌ 취소 · 샘플 숙소 101 · 12/24~26 · ¥24,000");
    const blocks = JSON.parse(form.blocks) as Array<{ type: string }>;
    expect(blocks[0].type).toBe("header");
    expect(form.blocks).toContain("[테스트] ❌ 취소 · 샘플 숙소");
    expect(form.blocks).toContain("샘플 손님");
    expect(form.blocks).toContain("HMSAMPLE01");
    expect(form.blocks).toContain("테스트 발송입니다 · 실제 예약이 아닙니다");
    expect(JSON.stringify(form)).not.toContain("automation.");
    expect(JSON.stringify(form)).not.toContain("cancel_alert");
  });

  it("「예약 정보 포함」 끔 → 같은 사건이 짧은 글 — 손님 · 예약 번호 · 금액 없음", async () => {
    ready();
    channel(ORG, false);
    sub(ORG, "reservation.cancelled");
    await testSlackTarget(SLOT);
    const form = fetchMock.form(0);
    expect(form.text).toBe("[테스트] 예약 취소 · 샘플 숙소 101 · 12월 24일(목)");
    expect(form.blocks).not.toContain('"header"');
    expect(form.blocks).toContain("테스트 발송입니다 · 실제 예약이 아닙니다");
    for (const hidden of ["샘플 손님", "HMSAMPLE01", "24,000"]) expect(JSON.stringify(form)).not.toContain(hidden);
  });

  it("그 구독의 발송 언어로 — ja · 구독에 언어가 없으면 회사 기본 언어(en 회사 · 달러)", async () => {
    ready();
    channel(ORG, true);
    sub(ORG, "reservation.same_day_new", "ja");
    await testSlackTarget(SLOT);
    expect(fetchMock.form(0).text).toMatch(/^\[テスト\] 🟢 /);
    expect(fetchMock.form(0).blocks).toContain("テスト送信です · 実際の予約ではありません");

    fetchMock.reset();
    h.session = { ...manager(), organization: { id: OTHER } };
    ready(OTHER);
    channel(OTHER, true, "bbbbbbbb-0000-4000-8000-00000000000b");
    sub(OTHER, "reservation.cancelled", null, "bbbbbbbb-0000-4000-8000-00000000000b");
    await testSlackTarget(SLOT);
    expect(fetchMock.form(0).text).toBe("[Test] ❌ Cancellation · Sample Stay 101 · 12/24~26 · $240.00");
  });

  it("예약 알림을 안 받는 채널 → 켠 알림 중 화면 순서로 첫 알림(카드 아님)", async () => {
    ready();
    channel(ORG, true);
    sub(ORG, "cleaning.completed");
    await testSlackTarget(SLOT);
    const form = fetchMock.form(0);
    expect(form.text.startsWith("[테스트] 청소 끝")).toBe(true);
    expect(form.blocks).not.toContain('"header"');
    expect(form.blocks).toContain("테스트 발송입니다 · 실제 알림이 아닙니다");
  });

  it("켠 알림이 없거나 알림 채널이 아닌 자리 → 일반 제목 + [테스트] — 자리 키는 넣지 않는다", async () => {
    ready();
    channel(ORG, true);
    await testSlackTarget(SLOT);
    expect(fetchMock.form(0).text.startsWith("[테스트] ")).toBe(true);
    expect(JSON.stringify(fetchMock.form(0))).not.toContain("automation.");
  });

  it("다른 회사의 같은 자리 채널 설정 · 구독은 읽지 않는다", async () => {
    ready();
    channel(OTHER, true);
    sub(OTHER, "reservation.cancelled");
    await testSlackTarget(SLOT);
    expect(JSON.stringify(fetchMock.form(0))).not.toContain("샘플 손님");
  });

  it("카드를 거절당하면(invalid_blocks) 같은 내용을 글로 한 번 더", async () => {
    connect();
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: SLOT, channel_id: "C9", enabled: true, status: "ok" });
    fetchMock.api("chat.postMessage", { ok: false, error: "invalid_blocks" });
    fetchMock.api("chat.postMessage", { ok: true });
    channel(ORG, true);
    sub(ORG, "reservation.cancelled");
    expect(await testSlackTarget(SLOT)).toEqual({ ok: true, via: "bot" });
    expect(fetchMock.requests).toHaveLength(2);
    expect(fetchMock.form(1).blocks).toBeUndefined();
    expect(fetchMock.form(1).text).toContain("[테스트] ❌ 취소 · 샘플 숙소");
    expect(fetchMock.form(1).text).toContain("테스트 발송입니다 · 실제 예약이 아닙니다");
  });

  it("채널 설정을 못 읽으면 보내지 않는다", async () => {
    ready();
    h.db.failTables.add("notification_channels");
    expect(await testSlackTarget(SLOT)).toEqual({ ok: false, error: "load_failed" });
    expect(fetchMock.requests).toHaveLength(0);
  });
});

describe("listSlackChannels", () => {
  it("쪽 단위 · next cursor · 짧은 캐시", async () => {
    connect();
    fetchMock.api("conversations.list", {
      ok: true,
      channels: [
        { id: "C1", name: "daily", is_private: false, is_member: false },
        { id: "G2", name: "secret", is_private: true, is_member: true },
        { id: "bad id", name: "x" },
      ],
      response_metadata: { next_cursor: "NEXT" },
    });
    fetchMock.api("conversations.list", { ok: true, channels: [], response_metadata: { next_cursor: "" } });
    const first = await listSlackChannels();
    expect(first).toEqual({
      ok: true,
      nextCursor: "NEXT",
      channels: [
        { id: "C1", name: "daily", isPrivate: false, isMember: false, isArchived: false },
        { id: "G2", name: "secret", isPrivate: true, isMember: true, isArchived: false },
      ],
    });
    expect(fetchMock.form(0)).toMatchObject({ types: "public_channel,private_channel", exclude_archived: "true", limit: "200" });
    await listSlackChannels();
    expect(fetchMock.requests).toHaveLength(1);
    const second = await listSlackChannels("NEXT");
    expect(second).toMatchObject({ ok: true, nextCursor: null });
    expect(fetchMock.form(1).cursor).toBe("NEXT");
  });
  it("회사마다 캐시를 따로 둔다", async () => {
    connect();
    connect(OTHER, OTHER_TOKEN);
    fetchMock.api("conversations.list", { ok: true, channels: [{ id: "C1", name: "mine" }] });
    await listSlackChannels();
    h.session = { ...manager(), organization: { id: OTHER } };
    await listSlackChannels();
    expect(fetchMock.requests).toHaveLength(2);
    expect(fetchMock.requests[1].headers.Authorization).toBe(`Bearer ${OTHER_TOKEN}`);
  });
  it("연결 없으면 not_connected · 범위 부족은 코드로", async () => {
    expect(await listSlackChannels()).toEqual({ ok: false, error: "not_connected" });
    connect();
    fetchMock.api("conversations.list", { ok: false, error: "missing_scope" });
    expect(await listSlackChannels()).toEqual({ ok: false, error: "missing_scope" });
  });
});

describe("createSlackChannel", () => {
  it("이름을 맞춰 만들고 채널을 돌려줌", async () => {
    connect();
    fetchMock.api("conversations.create", { ok: true, channel: { id: "C9", name: "foldy-ops", is_private: true } });
    expect(await createSlackChannel("#Foldy Ops", true)).toEqual({
      ok: true, existed: false, channel: { id: "C9", name: "foldy-ops", isPrivate: true, isMember: true, isArchived: false },
    });
    expect(fetchMock.form(0)).toMatchObject({ name: "foldy-ops", is_private: "true" });
  });
  it("name_taken 이면 같은 이름의 기존 채널을 돌려줌", async () => {
    connect();
    fetchMock.api("conversations.create", { ok: false, error: "name_taken" });
    fetchMock.api("conversations.list", { ok: true, channels: [{ id: "C5", name: "foldy-ops", is_member: false }] });
    expect(await createSlackChannel("foldy-ops", false)).toEqual({
      ok: true, existed: true, channel: { id: "C5", name: "foldy-ops", isPrivate: false, isMember: false, isArchived: false },
    });
  });
  it("못 쓰는 이름은 invalid_name (Slack 부르지 않음)", async () => {
    connect();
    for (const bad of ["", "  ", "한글", "a".repeat(81), "-lead"]) expect(await createSlackChannel(bad, false)).toEqual({ ok: false, error: "invalid_name" });
    expect(fetchMock.requests).toHaveLength(0);
  });
});

describe("setSlackTargetChannel", () => {
  it("채널을 확인해 이름 · 공개 여부 · 상태를 남김", async () => {
    connect();
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C1", name: "daily", is_private: false, is_member: false } });
    expect(await setSlackTargetChannel("daily_report", "C1")).toEqual({ ok: true, status: "ok" });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({
      organization_id: ORG, target: "daily_report", channel_id: "C1", channel_name: "daily", is_private: false, status: "ok", enabled: true, updated_by: USER,
    });
  });
  it("봇이 없는 비공개 채널은 not_in_channel 로 저장", async () => {
    connect();
    fetchMock.api("conversations.info", { ok: true, channel: { id: "G1", name: "sec", is_private: true, is_member: false } });
    expect(await setSlackTargetChannel("ops_alert", "G1")).toEqual({ ok: true, status: "not_in_channel" });
  });
  it("고른 Slack 채널을 이미 다른 알림 채널이 쓰면(DB 유니크 23505) already_added · 자리는 그대로", async () => {
    connect();
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C2", name: "b" } });
    h.db.writeErrors.set("organization_slack_targets", { code: "23505", message: 'duplicate key value violates unique constraint "notification_channels_external_key"' });
    expect(await setSlackTargetChannel("daily_report", "C2")).toEqual({ ok: false, error: "already_added" });
    expect(h.db.tables.organization_slack_targets).toHaveLength(0);
  });
  it("다시 정하면 같은 줄을 고침(upsert)", async () => {
    connect();
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C1", name: "a" } });
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C2", name: "b" } });
    await setSlackTargetChannel("daily_report", "C1");
    await setSlackTargetChannel("daily_report", "C2");
    expect(h.db.tables.organization_slack_targets).toHaveLength(1);
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ channel_id: "C2", channel_name: "b" });
  });
  it("null 이면 비움(unchecked) · Slack 부르지 않음", async () => {
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", channel_name: "x", status: "ok" });
    expect(await setSlackTargetChannel("daily_report", null)).toEqual({ ok: true, status: "unchecked" });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ channel_id: null, status: "unchecked" });
    expect(fetchMock.requests).toHaveLength(0);
  });
  it("없는 채널 · 잘못된 id · 잘못된 자리는 저장 안 함", async () => {
    connect();
    fetchMock.api("conversations.info", { ok: false, error: "channel_not_found" });
    expect(await setSlackTargetChannel("daily_report", "C404")).toEqual({ ok: false, error: "channel_not_found" });
    expect(await setSlackTargetChannel("daily_report", "c1; drop")).toEqual({ ok: false, error: "invalid_channel" });
    expect(await setSlackTargetChannel("nope", "C1")).toEqual({ ok: false, error: "invalid_target" });
    expect(h.db.tables.organization_slack_targets).toHaveLength(0);
  });
  it("다른 회사 자리 줄은 건드리지 않음", async () => {
    connect();
    h.db.tables.organization_slack_targets.push({ organization_id: OTHER, target: "daily_report", channel_id: "CX", status: "ok" });
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C1", name: "a" } });
    await setSlackTargetChannel("daily_report", "C1");
    expect(h.db.tables.organization_slack_targets.find((r) => r.organization_id === OTHER)).toMatchObject({ channel_id: "CX" });
  });
});

describe("recheckSlackTarget", () => {
  beforeEach(() => {
    connect();
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", channel_name: "d", status: "ok" });
  });
  it("보관된 채널이면 archived", async () => {
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C1", name: "d", is_archived: true } });
    expect(await recheckSlackTarget("daily_report")).toEqual({ ok: true, status: "archived" });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ status: "archived", last_error_code: "archived" });
  });
  it("없어진 채널이면 channel_not_found", async () => {
    fetchMock.api("conversations.info", { ok: false, error: "channel_not_found" });
    expect(await recheckSlackTarget("daily_report")).toEqual({ ok: true, status: "channel_not_found" });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ status: "channel_not_found" });
  });
  it("다시 괜찮으면 ok", async () => {
    h.db.tables.organization_slack_targets[0].status = "not_in_channel";
    fetchMock.api("conversations.info", { ok: true, channel: { id: "C1", name: "d", is_private: true, is_member: true } });
    expect(await recheckSlackTarget("daily_report")).toEqual({ ok: true, status: "ok" });
  });
  it("채널이 정해지지 않았으면 no_channel", async () => {
    expect(await recheckSlackTarget("ops_alert")).toEqual({ ok: false, error: "no_channel" });
  });
});

describe("disconnectSlack", () => {
  it("순서: auth.revoke → 비밀 지우기 → disconnected, 자리 채널은 남김", async () => {
    connect();
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", status: "ok" });
    fetchMock.api("auth.revoke", { ok: true, revoked: true });
    expect(await disconnectSlack()).toEqual({ ok: true, revoked: true });
    expect(fetchMock.requests[0].url).toBe("https://slack.com/api/auth.revoke");
    expect(fetchMock.requests[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    const order = h.db.calls.filter((c) => c === "rpc.delete_org_secret" || c === "organization_integrations.update");
    expect(order).toEqual(["rpc.delete_org_secret", "organization_integrations.update"]);
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
    expect(h.db.tables.organization_integrations[0]).toMatchObject({ status: "disconnected" });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ channel_id: "C1" });
  });
  it("revoke 가 실패해도 끊는다(revoked:false)", async () => {
    connect();
    fetchMock.api("auth.revoke", { ok: false, error: "invalid_auth" });
    expect(await disconnectSlack()).toEqual({ ok: true, revoked: false });
    expect(h.db.tables.organization_integrations[0]).toMatchObject({ status: "disconnected" });
  });
  it("연결 없으면 not_connected · 다른 회사는 그대로", async () => {
    connect(OTHER, OTHER_TOKEN);
    expect(await disconnectSlack()).toEqual({ ok: false, error: "not_connected" });
    expect(h.db.secrets.get(`${OTHER}|slack.bot_token`)).toBe(OTHER_TOKEN);
    expect(fetchMock.requests).toHaveLength(0);
  });
});

describe("getSlackIntegrationStatus", () => {
  it("토큰 · 주소 없이 상태만 · 빠진 범위 · 웹훅 끝 4자리", async () => {
    connect();
    h.db.putSecret(ORG, "slack.webhook.ops_alert", HOOK);
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", channel_name: "d", is_private: false, enabled: true, status: "ok" });
    h.db.tables.organization_slack_targets.push({ organization_id: OTHER, target: "ops_alert", channel_id: "CX", status: "ok" });
    const res = await getSlackIntegrationStatus();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.status.connection).toMatchObject({ status: "connected", method: "oauth", teamName: "Haru" });
    expect(res.status.connection?.missingScopes).toEqual(["chat:write.public", "channels:read", "groups:read", "channels:manage", "groups:write"]);
    expect(res.status.targets).toHaveLength(1);
    expect(res.status.webhooks).toEqual([{ target: "ops_alert", last4: "XYZ1", updatedAt: expect.any(String) }]);
    const text = JSON.stringify(res);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("hooks.slack.com");
    expect(res.status.oauthAvailable).toBe(false);
  });
  it("읽기 실패면 load_failed", async () => {
    h.db.failTables.add("organization_integrations");
    expect(await getSlackIntegrationStatus()).toEqual({ ok: false, error: "load_failed" });
  });
});
