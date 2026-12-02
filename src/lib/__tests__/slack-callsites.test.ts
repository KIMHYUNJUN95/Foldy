import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));
vi.mock("@/lib/capabilities-server", () => ({ memberCapabilities: async () => [] }));

import { hasOpsAlertRoute, isCardRejection, postOpsAlert, postToAutomationChannel } from "@/lib/automation/channels";
import { postDailyReportToSlack } from "@/lib/daily-report-slack";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

/**
 * 0-A-2 Slack — 원래 env 웹훅을 바로 쓰던 곳(자동화 · 업무일지 · 운영 경보)이 회사별 받는 곳 고르기를 거치는지.
 * Haru(기본 회사)는 지금과 같은 env 주소로 같은 본문이 가고, 다른 회사는 env 를 절대 타지 않는다.
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
const BOT_TOKEN = "xoxb-9999-8888-CALLSITEBOT";
const HOOK_DAILY = "https://hooks.slack.com/services/T000/B000/CSDAILYHOOK1";
const HOOK_OPS = "https://hooks.slack.com/services/T000/B000/CSOPSHOOK22";
const HOOK_AUTO = "https://hooks.slack.com/services/T000/B000/CSAUTOHOOK3";
const HOOK_ORG = "https://hooks.slack.com/services/T000/B000/CSORGHOOK44";
const SECRETS = [BOT_TOKEN, HOOK_DAILY, HOOK_OPS, HOOK_AUTO, HOOK_ORG, "CALLSITEBOT", "CSDAILYHOOK1", "CSOPSHOOK22", "CSAUTOHOOK3"];

const slack = createSlackFetchMock();
let logged: string[] = [];

function connectBot(org: string, target: string) {
  h.db.tables.organization_integrations.push({
    id: `int-${org}`,
    organization_id: org,
    provider: "slack",
    purpose: "workspace",
    method: "oauth",
    status: "connected",
    external_account_id: "TCALL",
  });
  h.db.putSecret(org, "slack.bot_token", BOT_TOKEN);
  h.db.tables.organization_slack_targets.push({
    organization_id: org,
    target,
    channel_id: "C0CALL",
    enabled: true,
    status: "ok",
  });
}

beforeEach(() => {
  h.db = createFakeSlackDb();
  slack.reset();
  resetPlatformHomeWarningForTests();
  vi.stubGlobal("fetch", vi.fn(slack.fetchMock));
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  vi.stubEnv("SLACK_DAILY_REPORT_WEBHOOK_URL", HOOK_DAILY);
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_OPS);
  vi.stubEnv("SLACK_AUTOMATION_CANCEL_ALERT_WEBHOOK_URL", HOOK_AUTO);
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
});

afterEach(() => {
  for (const line of logged) for (const secret of SECRETS) expect(line).not.toContain(secret);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("자동화 채널 보내기(postToAutomationChannel)", () => {
  it("Haru — 지금처럼 env 웹훅으로 카드 + 글을 보낸다", async () => {
    const blocks = [{ type: "section", text: { type: "mrkdwn", text: "x" } }];
    expect(await postToAutomationChannel(HOME, "CANCEL_ALERT", "취소", blocks)).toEqual({ ok: true });
    expect(slack.requests).toHaveLength(1);
    expect(slack.requests[0].url).toBe(HOOK_AUTO);
    expect(JSON.parse(slack.requests[0].body)).toEqual({ text: "취소", blocks });
  });

  it("다른 회사 — 설정이 없으면 channel_missing, env 로 새지 않는다", async () => {
    expect(await postToAutomationChannel(OTHER, "CANCEL_ALERT", "취소")).toEqual({ ok: false, reason: "channel_missing" });
    expect(slack.requests).toHaveLength(0);
  });

  it("다른 회사 — 봇 채널이 있으면 chat.postMessage 로 그 채널에", async () => {
    connectBot(OTHER, "automation.cancel_alert");
    expect(await postToAutomationChannel(OTHER, "CANCEL_ALERT", "취소")).toEqual({ ok: true });
    expect(slack.requests[0].url).toContain("chat.postMessage");
    expect(slack.form(0).channel).toBe("C0CALL");
  });

  it("모양이 틀린 KEY 는 보내지 않는다", async () => {
    expect(await postToAutomationChannel(HOME, "bad-key", "x")).toEqual({ ok: false, reason: "channel_missing" });
    expect(slack.requests).toHaveLength(0);
  });

  it("실패 코드는 그대로 돌려준다(http_400 → 글 모양 다시 보내기에 쓰임)", async () => {
    slack.webhook(400, "invalid_blocks");
    expect(await postToAutomationChannel(HOME, "CANCEL_ALERT", "x", [{ type: "bad" }])).toEqual({ ok: false, reason: "http_400" });
  });

  it("카드 거절 판정 — 웹훅 http_400 · 봇 invalid_blocks 둘 다", () => {
    expect(isCardRejection("http_400")).toBe(true);
    expect(isCardRejection("invalid_blocks")).toBe(true);
    expect(isCardRejection("invalid_blocks_format")).toBe(true);
    expect(isCardRejection("not_in_channel")).toBe(false);
    expect(isCardRejection("http_500")).toBe(false);
  });
});

describe("운영 경보(postOpsAlert · hasOpsAlertRoute)", () => {
  it("Haru — 지금처럼 SLACK_OPS_ALERT_WEBHOOK_URL 로 글 한 줄", async () => {
    expect(await hasOpsAlertRoute(HOME)).toBe(true);
    expect(await postOpsAlert(HOME, "경보")).toEqual({ ok: true });
    expect(slack.requests[0].url).toBe(HOOK_OPS);
    expect(JSON.parse(slack.requests[0].body)).toEqual({ text: "경보" });
  });

  it("다른 회사 — 받는 곳 없음(no route), 보내기는 not_configured", async () => {
    expect(await hasOpsAlertRoute(OTHER)).toBe(false);
    expect(await postOpsAlert(OTHER, "경보")).toEqual({ ok: false, reason: "not_configured" });
    expect(slack.requests).toHaveLength(0);
  });

  it("다른 회사 — 회사 웹훅을 넣으면 거기로", async () => {
    h.db.putSecret(OTHER, "slack.webhook.ops_alert", HOOK_ORG);
    expect(await hasOpsAlertRoute(OTHER)).toBe(true);
    expect(await postOpsAlert(OTHER, "경보")).toEqual({ ok: true });
    expect(slack.requests[0].url).toBe(HOOK_ORG);
  });
});

describe("업무일지(postDailyReportToSlack)", () => {
  it("Haru — 지금처럼 SLACK_DAILY_REPORT_WEBHOOK_URL 로 글만", async () => {
    expect(await postDailyReportToSlack(HOME, "일지")).toEqual({ ok: true });
    expect(slack.requests[0].url).toBe(HOOK_DAILY);
    expect(JSON.parse(slack.requests[0].body)).toEqual({ text: "일지" });
  });

  it("다른 회사 — 설정 없음은 not_configured(화면 문구 그대로), env 로 새지 않는다", async () => {
    expect(await postDailyReportToSlack(OTHER, "일지")).toEqual({ ok: false, reason: "not_configured" });
    expect(slack.requests).toHaveLength(0);
  });

  it("보내기 실패는 error + 짧은 코드", async () => {
    slack.webhook(500);
    expect(await postDailyReportToSlack(HOME, "일지")).toEqual({ ok: false, reason: "error", code: "http_500" });
  });

  it("다른 회사 — 봇 채널이 있으면 그 채널로", async () => {
    connectBot(OTHER, "daily_report");
    expect(await postDailyReportToSlack(OTHER, "일지")).toEqual({ ok: true });
    expect(slack.form(0).channel).toBe("C0CALL");
  });
});
