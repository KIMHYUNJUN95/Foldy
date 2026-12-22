import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));
const disconnected = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notifications/sources/integrations", () => ({ scheduleIntegrationDisconnectedNotification: disconnected }));

import { deleteOrgSecret, readOrgSecret, writeOrgSecret } from "@/lib/org-secrets";
import {
  getPlatformHomeOrganizationId,
  isPlatformHomeOrganization,
  resetPlatformHomeWarningForTests,
} from "@/lib/platform-home";
import {
  hasSlackDestination,
  listOrgAutomationChannels,
  resolveSlackDestination,
  sendSlackMessage,
  slackEnvWebhookName,
} from "@/lib/slack/destination";
import { slackErrorEffect } from "@/lib/slack/errors";

/**
 * 0-A-2 Slack — 받는 곳 고르기(봇 → 회사 웹훅 비밀 → 기본 회사만 env → 없음) · 결과 기록 · 오류 → 상태 · 비밀 안 새기.
 * 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」 · 17-multi-tenant-foundation.md §2-2.
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001"; // Haru(기본 회사)
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002"; // 두 번째 회사
const BOT_TOKEN = "xoxb-1111-2222-SECRETBOTTOKEN";
const HOOK_SECRET = "https://hooks.slack.com/services/T000/B000/ORGSECRETHOOK1";
const HOOK_ENV_DAILY = "https://hooks.slack.com/services/T000/B000/ENVDAILYHOOK22";
const HOOK_ENV_OPS = "https://hooks.slack.com/services/T000/B000/ENVOPSHOOK333";
const HOOK_ENV_AUTO = "https://hooks.slack.com/services/T000/B000/ENVAUTOHOOK44";
const SECRETS = [BOT_TOKEN, HOOK_SECRET, HOOK_ENV_DAILY, HOOK_ENV_OPS, HOOK_ENV_AUTO, "SECRETBOTTOKEN", "ORGSECRETHOOK1", "ENVDAILYHOOK22"];

const slack = createSlackFetchMock();
let logged: string[] = [];

function connectBot(org: string, status = "connected") {
  h.db.tables.organization_integrations.push({
    id: `int-${org}`,
    organization_id: org,
    provider: "slack",
    purpose: "workspace",
    method: "oauth",
    status,
    external_account_id: `T${org.slice(0, 4).toUpperCase()}`,
    last_success_at: null,
    last_error_at: null,
    last_error_code: null,
    updated_at: "2026-12-01T00:00:00.000Z",
  });
  h.db.putSecret(org, "slack.bot_token", BOT_TOKEN);
}
function setTarget(org: string, target: string, over: Record<string, unknown> = {}) {
  h.db.tables.organization_slack_targets.push({
    organization_id: org,
    target,
    channel_id: "C0123ABCD",
    channel_name: "ops",
    is_private: false,
    enabled: true,
    status: "ok",
    last_success_at: null,
    last_error_at: null,
    last_error_code: null,
    ...over,
  });
}
const integrationOf = (org: string) => h.db.tables.organization_integrations.find((r) => r.organization_id === org)!;
const targetOf = (org: string, target: string) =>
  h.db.tables.organization_slack_targets.find((r) => r.organization_id === org && r.target === target)!;

beforeEach(() => {
  h.db = createFakeSlackDb();
  Object.assign(h.db.tables, { notification_channels: [], automation_destinations: [] });
  slack.reset();
  resetPlatformHomeWarningForTests();
  vi.stubGlobal("fetch", vi.fn(slack.fetchMock));
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  vi.stubEnv("SLACK_DAILY_REPORT_WEBHOOK_URL", HOOK_ENV_DAILY);
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_ENV_OPS);
  vi.stubEnv("SLACK_AUTOMATION_CANCEL_ALERT_WEBHOOK_URL", HOOK_ENV_AUTO);
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
});

afterEach(() => {
  // 어느 시험이든 로그에 비밀 값이 한 글자라도 나오면 실패.
  for (const line of logged) for (const secret of SECRETS) expect(line).not.toContain(secret);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("기본 회사(PLATFORM_HOME) 판정", () => {
  it("PLATFORM_HOME_ORGANIZATION_ID 가 있으면 그 값", () => {
    expect(getPlatformHomeOrganizationId()).toBe(HOME);
    expect(isPlatformHomeOrganization(HOME)).toBe(true);
    expect(isPlatformHomeOrganization(OTHER)).toBe(false);
  });

  it("비어 있으면 BEDS24_DEFAULT_ORGANIZATION_ID 가 있어도 대체하지 않는다(0-C-2a 에서 임시 대체 뺌) — null", () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "  ");
    vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", HOME);
    expect(getPlatformHomeOrganizationId()).toBeNull();
    expect(isPlatformHomeOrganization(HOME)).toBe(false);
  });

  it("둘 다 비면 null(닫힘) + 오류 로그 — 어느 회사도 env 를 타지 않는다", () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
    expect(getPlatformHomeOrganizationId()).toBeNull();
    expect(isPlatformHomeOrganization(HOME)).toBe(false);
    expect(logged.join("\n")).toMatch(/platform-home/);
  });

  it("'platform' · 빈 값은 기본 회사가 아니다", () => {
    expect(isPlatformHomeOrganization("platform")).toBe(false);
    expect(isPlatformHomeOrganization("")).toBe(false);
  });
});

describe("org-secrets — RPC 감싸기", () => {
  it("쓰기: 끝 4자리만 돌려주고 RPC 에 last4 를 같이 넘긴다", async () => {
    const result = await writeOrgSecret(OTHER, "slack.webhook.daily_report", HOOK_SECRET, "user-1");
    expect(result).toEqual({ ok: true, last4: HOOK_SECRET.slice(-4) });
    expect(JSON.stringify(result)).not.toContain(HOOK_SECRET);
    expect(h.db.tables.organization_secret_refs[0]).toMatchObject({ last4: "OOK1", updated_by: "user-1" });
    expect(await readOrgSecret(OTHER, "slack.webhook.daily_report")).toBe(HOOK_SECRET);
  });

  it("잘못된 이름 · 빈 값은 RPC 를 부르지 않고 거절", async () => {
    expect(await writeOrgSecret(OTHER, "Slack.Bad", HOOK_SECRET, null)).toEqual({ ok: false, error: "invalid_purpose" });
    expect(await writeOrgSecret(OTHER, "slack.bot_token", "   ", null)).toEqual({ ok: false, error: "empty_secret" });
    expect(await readOrgSecret(OTHER, "bad purpose")).toBeNull();
    expect(h.db.calls.filter((c) => c.startsWith("rpc."))).toEqual([]);
  });

  it("RPC 실패: 쓰기 write_failed · 읽기 null · 지우기 false — 로그 · 결과에 비밀 없음", async () => {
    h.db.failRpc.add("write_org_secret");
    h.db.failRpc.add("read_org_secret");
    h.db.failRpc.add("delete_org_secret");
    const written = await writeOrgSecret(OTHER, "slack.bot_token", BOT_TOKEN, null);
    expect(written).toEqual({ ok: false, error: "write_failed" });
    expect(await readOrgSecret(OTHER, "slack.bot_token")).toBeNull();
    expect(await deleteOrgSecret(OTHER, "slack.bot_token")).toBe(false);
    expect(logged.some((l) => l.includes("org-secrets"))).toBe(true);
  });

  // 0-G G1: 가짜 회사 "platform" 은 없어졌다 — 빈 회사 id 만 거절.
  it("회사 id 가 비어 있으면 거절", async () => {
    expect(await writeOrgSecret("", "slack.bot_token", BOT_TOKEN, null)).toEqual({ ok: false, error: "invalid_organization" });
    expect(await readOrgSecret("", "slack.bot_token")).toBeNull();
  });
});

describe("받는 곳 고르기 — 순서 1~4 · 회사 격리", () => {
  it("1. 봇: 연결됨 + 자리 켜짐 + 채널 → 봇", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "daily_report");
    h.db.putSecret(OTHER, "slack.webhook.daily_report", HOOK_SECRET);
    const dest = await resolveSlackDestination(OTHER, "daily_report");
    expect(dest).toMatchObject({ kind: "bot", channelId: "C0123ABCD" });
  });

  it("2. 봇 없음 → 회사 웹훅 비밀", async () => {
    h.db.putSecret(OTHER, "slack.webhook.daily_report", HOOK_SECRET);
    expect(await resolveSlackDestination(OTHER, "daily_report")).toMatchObject({ kind: "webhook", source: "secret" });
  });

  it("3. 기본 회사 · 설정 없음 → env(지금 Haru 동작 그대로)", async () => {
    expect(await resolveSlackDestination(HOME, "daily_report")).toMatchObject({ kind: "webhook", source: "env", url: HOOK_ENV_DAILY });
    expect(await resolveSlackDestination(HOME, "ops_alert")).toMatchObject({ source: "env", url: HOOK_ENV_OPS });
    expect(await resolveSlackDestination(HOME, "automation.cancel_alert")).toMatchObject({ source: "env", url: HOOK_ENV_AUTO });
  });

  it("4. 다른 회사 · 설정 없음 → null(env 를 절대 타지 않음)", async () => {
    expect(await resolveSlackDestination(OTHER, "daily_report")).toBeNull();
    expect(await resolveSlackDestination(OTHER, "ops_alert")).toBeNull();
    expect(await resolveSlackDestination(OTHER, "automation.cancel_alert")).toBeNull();
    expect(await hasSlackDestination(OTHER, "ops_alert")).toBe(false);
  });

  it("다른 회사의 봇 · 비밀은 보지 않는다", async () => {
    connectBot(HOME);
    setTarget(HOME, "daily_report");
    h.db.putSecret(HOME, "slack.webhook.ops_alert", HOOK_SECRET);
    expect(await resolveSlackDestination(OTHER, "daily_report")).toBeNull();
    expect(await resolveSlackDestination(OTHER, "ops_alert")).toBeNull();
  });

  it("기본 회사도 회사 설정이 있으면 env 보다 앞선다", async () => {
    h.db.putSecret(HOME, "slack.webhook.daily_report", HOOK_SECRET);
    expect(await resolveSlackDestination(HOME, "daily_report")).toMatchObject({ source: "secret", url: HOOK_SECRET });
  });

  it("봇을 건너뛰는 경우: 다시 연결 필요 · 자리 꺼짐 · 채널 없음 · 채널 문제 상태 · 토큰 없음", async () => {
    h.db.putSecret(OTHER, "slack.webhook.daily_report", HOOK_SECRET);
    const cases: Array<() => void> = [
      () => (connectBot(OTHER, "needs_reconnect"), setTarget(OTHER, "daily_report")),
      () => (connectBot(OTHER), setTarget(OTHER, "daily_report", { enabled: false })),
      () => (connectBot(OTHER), setTarget(OTHER, "daily_report", { channel_id: null })),
      () => (connectBot(OTHER), setTarget(OTHER, "daily_report", { status: "channel_not_found" })),
      () => (connectBot(OTHER), setTarget(OTHER, "daily_report", { status: "archived" })),
      () => (connectBot(OTHER), setTarget(OTHER, "daily_report", { status: "not_in_channel" })),
      () => {
        connectBot(OTHER);
        setTarget(OTHER, "daily_report");
        h.db.secrets.delete(`${OTHER}|slack.bot_token`);
      },
    ];
    for (const arrange of cases) {
      h.db.tables.organization_integrations = [];
      h.db.tables.organization_slack_targets = [];
      arrange();
      expect(await resolveSlackDestination(OTHER, "daily_report")).toMatchObject({ kind: "webhook", source: "secret" });
    }
  });

  it("웹훅 방식 연결 줄(method=webhook)은 봇으로 쓰지 않는다", async () => {
    connectBot(OTHER);
    integrationOf(OTHER).method = "webhook";
    setTarget(OTHER, "daily_report");
    expect(await resolveSlackDestination(OTHER, "daily_report")).toBeNull();
  });

  it("PLATFORM_HOME 비고 BEDS24_DEFAULT 만 있을 때: 대체 없음 — Haru 도 env 를 못 탄다(0-C-2a)", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", HOME);
    expect(await resolveSlackDestination(HOME, "ops_alert")).toBeNull();
    expect(await resolveSlackDestination(OTHER, "ops_alert")).toBeNull();
  });

  it("두 env 모두 비면 Haru 도 env 를 못 탄다(닫힘)", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    expect(await resolveSlackDestination(HOME, "ops_alert")).toBeNull();
  });

  it("표가 아직 없어도(운영 적용 전 · 읽기 오류) 기본 회사는 env 로 계속 간다", async () => {
    h.db.failTables.add("organization_integrations");
    h.db.failTables.add("organization_slack_targets");
    h.db.failRpc.add("read_org_secret");
    expect(await resolveSlackDestination(HOME, "daily_report")).toMatchObject({ source: "env" });
    expect(await resolveSlackDestination(OTHER, "daily_report")).toBeNull();
  });

  it("잘못된 자리 · 'platform' 회사 → null", async () => {
    expect(await resolveSlackDestination(HOME, "automation.Bad")).toBeNull();
    expect(await resolveSlackDestination("platform", "daily_report")).toBeNull();
  });

  it("env 이름: 자리 → SLACK_*_WEBHOOK_URL", () => {
    expect(slackEnvWebhookName("daily_report")).toBe("SLACK_DAILY_REPORT_WEBHOOK_URL");
    expect(slackEnvWebhookName("ops_alert")).toBe("SLACK_OPS_ALERT_WEBHOOK_URL");
    expect(slackEnvWebhookName("automation.cancel_alert")).toBe("SLACK_AUTOMATION_CANCEL_ALERT_WEBHOOK_URL");
    expect(slackEnvWebhookName("nope")).toBeNull();
  });
});

describe("보내기 — 봇 · 웹훅 · env, 결과 기록", () => {
  it("봇: chat.postMessage(Bearer 토큰 · 채널) → 성공 기록(연결 · 자리)", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "daily_report", { status: "unchecked" });
    slack.api("chat.postMessage", { ok: true, ts: "1.2" });
    const result = await sendSlackMessage(OTHER, "daily_report", { text: "hello" });
    expect(result).toEqual({ ok: true, via: "bot" });
    expect(slack.requests[0].url).toBe("https://slack.com/api/chat.postMessage");
    expect(slack.requests[0].headers.Authorization).toBe(`Bearer ${BOT_TOKEN}`);
    expect(slack.form(0)).toMatchObject({ channel: "C0123ABCD", text: "hello" });
    expect(slack.form(0).token).toBeUndefined(); // 토큰은 본문이 아니라 머리글로만
    expect(targetOf(OTHER, "daily_report").status).toBe("ok");
    expect(targetOf(OTHER, "daily_report").last_success_at).toEqual(expect.any(String));
    expect(integrationOf(OTHER).last_success_at).toEqual(expect.any(String));
  });

  it("봇: 카드(blocks)는 JSON 글자로 실어 보낸다", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "automation.cancel_alert");
    await sendSlackMessage(OTHER, "automation.cancel_alert", { text: "t", blocks: [{ type: "section" }] });
    expect(JSON.parse(slack.form(0).blocks)).toEqual([{ type: "section" }]);
  });

  const table: Array<[string, number | undefined, { target?: string; integration?: string; code: string }]> = [
    ["not_in_channel", undefined, { target: "not_in_channel", code: "not_in_channel" }],
    ["channel_not_found", undefined, { target: "channel_not_found", code: "channel_not_found" }],
    ["is_archived", undefined, { target: "archived", code: "is_archived" }],
    ["token_revoked", undefined, { integration: "needs_reconnect", code: "token_revoked" }],
    ["account_inactive", undefined, { integration: "needs_reconnect", code: "account_inactive" }],
    ["invalid_auth", undefined, { integration: "needs_reconnect", code: "invalid_auth" }],
    ["ratelimited", undefined, { code: "ratelimited" }],
    ["ratelimited", 429, { code: "ratelimited" }],
    ["some_new_error", undefined, { code: "some_new_error" }],
  ];
  for (const [error, httpStatus, expected] of table) {
    it(`오류 ${error}${httpStatus ? ` (HTTP ${httpStatus})` : ""} → 자리 ${expected.target ?? "그대로"} · 연결 ${expected.integration ?? "그대로"} · 코드 ${expected.code}`, async () => {
      connectBot(OTHER);
      setTarget(OTHER, "ops_alert");
      slack.api("chat.postMessage", { ok: false, error }, httpStatus);
      const result = await sendSlackMessage(OTHER, "ops_alert", { text: "x" });
      expect(result).toEqual({ ok: false, reason: expected.code });
      expect(targetOf(OTHER, "ops_alert").status).toBe(expected.target ?? "ok");
      expect(targetOf(OTHER, "ops_alert").last_error_code).toBe(expected.code);
      expect(integrationOf(OTHER).status).toBe(expected.integration ?? "connected");
      expect(integrationOf(OTHER).last_error_code).toBe(expected.code);
      expect(integrationOf(OTHER).last_error_at).toEqual(expect.any(String));
    });
  }

  it("연결 끊김 알림(24a integration.disconnected): 살아 있던 봇이 다시 연결 필요로 바뀐 순간 한 번 · 토큰 없음", async () => {
    disconnected.mockClear();
    connectBot(OTHER);
    setTarget(OTHER, "ops_alert");
    slack.api("chat.postMessage", { ok: false, error: "token_revoked" });
    await sendSlackMessage(OTHER, "ops_alert", { text: "x" });
    expect(disconnected).toHaveBeenCalledTimes(1);
    const arg = disconnected.mock.calls[0][0];
    expect(arg).toMatchObject({ organizationId: OTHER, provider: "slack", purpose: "workspace" });
    for (const secret of SECRETS) expect(JSON.stringify(arg)).not.toContain(secret);
    slack.api("chat.postMessage", { ok: false, error: "token_revoked" });
    await sendSlackMessage(OTHER, "ops_alert", { text: "x" });
    expect(disconnected).toHaveBeenCalledTimes(1);
    slack.api("chat.postMessage", { ok: false, error: "not_in_channel" });
    await sendSlackMessage(OTHER, "ops_alert", { text: "x" });
    expect(disconnected).toHaveBeenCalledTimes(1);
    // 다시 설치(성공 보내기 없이 last_success_at 그대로) 뒤 또 끊김 → 세대(updated_at)가 달라 다시 알린다.
    // 가짜 DB 에는 updated_at 트리거가 없어 다시 설치를 손으로 흉내 낸다.
    Object.assign(integrationOf(OTHER), { status: "connected", updated_at: "2026-12-15T09:00:00.000Z" });
    targetOf(OTHER, "ops_alert").status = "ok";
    slack.api("chat.postMessage", { ok: false, error: "token_revoked" });
    await sendSlackMessage(OTHER, "ops_alert", { text: "x" });
    expect(disconnected).toHaveBeenCalledTimes(2);
    expect(disconnected.mock.calls[1][0].generation).toBe("2026-12-15T09:00:00.000Z");
    expect(disconnected.mock.calls[1][0].generation).not.toBe(disconnected.mock.calls[0][0].generation);
    expect(integrationOf(OTHER).last_success_at).toBeNull();
  });

  it("오류 → 상태 표(순수 함수)", () => {
    expect(slackErrorEffect("not_in_channel")).toMatchObject({ targetStatus: "not_in_channel" });
    expect(slackErrorEffect("channel_not_found")).toMatchObject({ targetStatus: "channel_not_found" });
    expect(slackErrorEffect("is_archived")).toMatchObject({ targetStatus: "archived" });
    for (const code of ["token_revoked", "account_inactive", "invalid_auth"]) {
      expect(slackErrorEffect(code)).toMatchObject({ integrationStatus: "needs_reconnect" });
      expect(slackErrorEffect(code).targetStatus).toBeUndefined();
    }
    for (const code of ["ratelimited", "http_429"]) {
      const effect = slackErrorEffect(code);
      expect(effect).toMatchObject({ code: "ratelimited", retryable: true });
      expect(effect.targetStatus).toBeUndefined();
      expect(effect.integrationStatus).toBeUndefined();
    }
    // 오류 코드 칸 check(^[A-Za-z0-9_.:-]{1,64}$)를 넘는 값은 'error' 로
    expect(slackErrorEffect("bad code with spaces").code).toBe("error");
    expect(slackErrorEffect("x".repeat(65)).code).toBe("error");
  });

  it("기록이 실패해도 보내기 결과는 그대로(막지 않음)", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "daily_report");
    h.db.failWrites.add("organization_integrations");
    h.db.failWrites.add("organization_slack_targets");
    expect(await sendSlackMessage(OTHER, "daily_report", { text: "x" })).toEqual({ ok: true, via: "bot" });
    slack.api("chat.postMessage", { ok: false, error: "channel_not_found" });
    expect(await sendSlackMessage(OTHER, "daily_report", { text: "x" })).toEqual({ ok: false, reason: "channel_not_found" });
  });

  it("기록 단계가 던져도 보내기 결과는 그대로", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "daily_report");
    const realFrom = h.db.client.from;
    let calls = 0;
    h.db.client.from = (table: string) => {
      calls += 1;
      if (calls > 2) throw new Error("db down");
      return realFrom(table);
    };
    expect(await sendSlackMessage(OTHER, "daily_report", { text: "x" })).toEqual({ ok: true, via: "bot" });
  });

  it("회사 웹훅: 그 주소로 보내고 자리 줄이 있으면 마지막 성공을 남긴다(상태는 그대로)", async () => {
    h.db.putSecret(OTHER, "slack.webhook.daily_report", HOOK_SECRET);
    setTarget(OTHER, "daily_report", { channel_id: null, status: "unchecked" });
    slack.webhook(200);
    expect(await sendSlackMessage(OTHER, "daily_report", { text: "x" })).toEqual({ ok: true, via: "webhook" });
    expect(slack.requests[0].url).toBe(HOOK_SECRET);
    expect(targetOf(OTHER, "daily_report")).toMatchObject({ status: "unchecked", last_success_at: expect.any(String) });
  });

  it("회사 웹훅 실패: http_코드 를 남기고 돌려준다", async () => {
    h.db.putSecret(OTHER, "slack.webhook.daily_report", HOOK_SECRET);
    setTarget(OTHER, "daily_report", { channel_id: null, status: "unchecked" });
    slack.webhook(404, "no_service");
    expect(await sendSlackMessage(OTHER, "daily_report", { text: "x" })).toEqual({ ok: false, reason: "http_404" });
    expect(targetOf(OTHER, "daily_report")).toMatchObject({ status: "unchecked", last_error_code: "http_404" });
  });

  it("env(기본 회사): 보내고 DB 에는 쓰지 않는다", async () => {
    slack.webhook(200);
    expect(await sendSlackMessage(HOME, "ops_alert", { text: "x" })).toEqual({ ok: true, via: "env" });
    expect(slack.requests[0].url).toBe(HOOK_ENV_OPS);
    expect(h.db.calls.filter((c) => c.endsWith(".update") || c.endsWith(".insert") || c.endsWith(".upsert"))).toEqual([]);
  });

  it("env 주소가 hooks.slack.com 이 아니면 보내지 않음(bad_host)", async () => {
    vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", "https://evil.example.com/services/x");
    expect(await sendSlackMessage(HOME, "ops_alert", { text: "x" })).toEqual({ ok: false, reason: "bad_host" });
    expect(slack.requests).toEqual([]);
  });

  it("받는 곳 없음 → not_configured, 요청 없음", async () => {
    expect(await sendSlackMessage(OTHER, "daily_report", { text: "x" })).toEqual({ ok: false, reason: "not_configured" });
    expect(slack.requests).toEqual([]);
  });

  it("네트워크 실패 → fetch_failed(던지지 않음)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error(`connect ECONNREFUSED ${HOOK_ENV_OPS}`))));
    expect(await sendSlackMessage(HOME, "ops_alert", { text: "x" })).toEqual({ ok: false, reason: "fetch_failed" });
  });
});

describe("자동화 채널 목록 — 회사별", () => {
  it("기본 회사: env 채널 + 회사 웹훅 + 봇 채널", async () => {
    connectBot(HOME);
    setTarget(HOME, "automation.same_day");
    h.db.putSecret(HOME, "slack.webhook.automation.failure_alert", HOOK_SECRET);
    const keys = (await listOrgAutomationChannels(HOME)).map((c) => c.key);
    expect(keys).toEqual(["CANCEL_ALERT", "FAILURE_ALERT", "SAME_DAY"]);
  });

  it("다른 회사: env 채널을 보지 않는다 — 자기 것만", async () => {
    expect(await listOrgAutomationChannels(OTHER)).toEqual([]);
    h.db.putSecret(OTHER, "slack.webhook.automation.failure_alert", HOOK_SECRET);
    const channels = await listOrgAutomationChannels(OTHER);
    expect(channels).toEqual([{ key: "FAILURE_ALERT", last4: "OOK1", valid: true }]);
  });

  it("「채널 추가」가 만든 자리(automation.ch_<Slack 채널 id>)는 알림 채널 것이라 목록에 내지 않는다 — CH_… 키가 화면에 보이지 않게", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "automation.ch_c0123abcd");
    setTarget(OTHER, "automation.same_day");
    expect((await listOrgAutomationChannels(OTHER)).map((c) => c.key)).toEqual(["SAME_DAY"]);
  });

  // 0-I ①-b — 알림 채널로만 쓰는 자리는 받는 곳 목록에서 뺀다. 키 이름이 아니라 그 회사의 두 표(알림 채널 · 정시 발송 받는 곳)로 판정.
  const asChannel = (org: string, ref: string) => h.db.tables.notification_channels.push({ organization_id: org, provider: "slack", provider_ref: ref });
  const reportUses = (org: string, job: string, key: string) =>
    h.db.tables.automation_destinations.push({ organization_id: org, job_key: job, channel_key: key, locales: ["ko"] });
  const keys = async (org: string) => (await listOrgAutomationChannels(org)).map((c) => c.key);
  const slots = (org: string) => {
    connectBot(org);
    for (const key of ["cancel", "same_day", "system_alert", "cleaning", "daily_report"]) setTarget(org, `automation.${key}`);
    setTarget(org, "automation.ch_c0123abcd");
  };

  it("① 알림 채널 표에 있고 리포트가 쓰지 않는 자리는 빠진다 · ② 채널 표에 없는 자리는 남는다 · ch_ 는 늘 빠진다", async () => {
    slots(OTHER);
    for (const key of ["cancel", "same_day", "system_alert"]) asChannel(OTHER, `automation.${key}`);
    expect(await keys(OTHER)).toEqual(["CLEANING", "DAILY_REPORT"]);
  });

  it("회사 웹훅 · env 로 온 자리도 같은 규칙", async () => {
    connectBot(HOME);
    h.db.putSecret(HOME, "slack.webhook.automation.cancel", HOOK_SECRET);
    h.db.putSecret(HOME, "slack.webhook.automation.reports", HOOK_SECRET);
    asChannel(HOME, "automation.cancel");
    asChannel(HOME, "automation.cancel_alert");
    expect(await keys(HOME)).toEqual(["REPORTS"]);
  });

  it("③ 정시 발송(daily_report · cleaning_list)이 고른 자리는 채널 표에 있어도 남는다 — 없어진 작업의 받는 곳은 치지 않는다", async () => {
    slots(OTHER);
    for (const key of ["cancel", "same_day", "system_alert", "cleaning"]) asChannel(OTHER, `automation.${key}`);
    reportUses(OTHER, "daily_report", "SAME_DAY");
    reportUses(OTHER, "cleaning_list", "CLEANING");
    reportUses(OTHER, "cancel_alert", "CANCEL");
    expect(await keys(OTHER)).toEqual(["CLEANING", "DAILY_REPORT", "SAME_DAY"]);
  });

  it("④ 다른 회사의 알림 채널 · 받는 곳 줄은 영향 없다", async () => {
    slots(OTHER);
    for (const key of ["cancel", "same_day", "cleaning"]) asChannel(HOME, `automation.${key}`);
    asChannel(OTHER, "automation.cancel");
    reportUses(HOME, "daily_report", "CANCEL");
    expect(await keys(OTHER)).toEqual(["CLEANING", "DAILY_REPORT", "SAME_DAY", "SYSTEM_ALERT"]);
  });

  it.each(["notification_channels", "automation_destinations"])("⑤ %s 읽기 실패 → 빼지 않고 그대로(ch_ 만 빠짐)", async (table) => {
    slots(OTHER);
    for (const key of ["cancel", "same_day"]) asChannel(OTHER, `automation.${key}`);
    h.db.failTables.add(table);
    expect(await keys(OTHER)).toEqual(["CANCEL", "CLEANING", "DAILY_REPORT", "SAME_DAY", "SYSTEM_ALERT"]);
  });

  it("봇 채널에는 Slack 채널 이름이 실린다 — 웹훅 자리는 이름 없음", async () => {
    connectBot(OTHER);
    setTarget(OTHER, "automation.same_day", { channel_name: "front-desk" });
    setTarget(OTHER, "automation.noname", { channel_name: null });
    h.db.putSecret(OTHER, "slack.webhook.automation.reports", HOOK_SECRET);
    const byKey = Object.fromEntries((await listOrgAutomationChannels(OTHER)).map((c) => [c.key, c.channelName]));
    expect(byKey).toEqual({ NONAME: null, REPORTS: undefined, SAME_DAY: "front-desk" });
  });

  it("봇이 다시 연결 필요면 봇 채널은 목록에서 뺀다", async () => {
    connectBot(OTHER, "needs_reconnect");
    setTarget(OTHER, "automation.same_day");
    expect(await listOrgAutomationChannels(OTHER)).toEqual([]);
  });
});
