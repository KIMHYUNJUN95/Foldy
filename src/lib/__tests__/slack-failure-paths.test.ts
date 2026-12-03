import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));

vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));
vi.mock("@/lib/capabilities-server", () => ({ memberCapabilities: async () => [] }));

import { postToAutomationChannel } from "@/lib/automation/channels";
import { notifyAutomationFailure } from "@/lib/automation/runner";
import { postDailyReportToSlack } from "@/lib/daily-report-slack";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";
import { clearSlackChannelCache, completeSlackInstall, disconnectSlackIntegration, listSlackChannelsPage } from "@/lib/slack/integration";
import { SLACK_SETTINGS_PATH } from "@/lib/slack/oauth";
import { callSlackApi } from "@/lib/slack/web-api";
import { postSlackWebhook } from "@/lib/slack/webhook";

/**
 * 0-A-2 Slack 고치기(2026-12-02 검토 반영) — 봇 실패 알림 경로 · 시간 초과 코드 · 동시 설치 · 끊기 · 옛 토큰 무효화 · 채널 캐시 ·
 * 업무일지 env 주소 오류. 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」.
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG = "bbbbbbbb-0000-4000-8000-000000000002";
const OTHER = "cccccccc-0000-4000-8000-000000000003";
const USER = "dddddddd-0000-4000-8000-000000000004";
const BOT_TOKEN = "xoxb-7777-FAILPATHBOT";
const NEW_TOKEN = "xoxb-7777-FAILPATHNEW";
const WINNER_TOKEN = "xoxb-7777-FAILPATHWIN";
const HOOK_DAILY = "https://hooks.slack.com/services/T000/B000/FPDAILYHOOK1";
const HOOK_OPS = "https://hooks.slack.com/services/T000/B000/FPOPSHOOK01";
const SECRETS = [BOT_TOKEN, NEW_TOKEN, WINNER_TOKEN, HOOK_DAILY, HOOK_OPS, "FAILPATHBOT", "FAILPATHNEW", "FAILPATHWIN", "FPDAILYHOOK1", "FPOPSHOOK01"];

const slack = createSlackFetchMock();
let logged: string[] = [];

function connectBot(org: string, team = "T111", token = BOT_TOKEN) {
  h.db.tables.organization_integrations.push({
    id: `int-${org}`,
    organization_id: org,
    provider: "slack",
    purpose: "workspace",
    method: "oauth",
    status: "connected",
    external_account_id: team,
    last_error_at: null,
    last_error_code: null,
  });
  h.db.putSecret(org, "slack.bot_token", token);
}

function setTarget(org: string, target: string, channelId: string) {
  h.db.tables.organization_slack_targets.push({ organization_id: org, target, channel_id: channelId, enabled: true, status: "ok" });
}

const postMessages = () => slack.requests.filter((r) => r.url.endsWith("chat.postMessage"));
const revokes = () => slack.requests.filter((r) => r.url.endsWith("auth.revoke"));
const integrationOf = (org: string) => h.db.tables.organization_integrations.find((r) => r.organization_id === org && r.status !== "disconnected");
const automationClient = () => h.db.client as never;

beforeEach(() => {
  h.db = createFakeSlackDb();
  // 자동화 표(실패 알림 경로 시험용) — 가짜 DB 는 표 이름만 있으면 읽고 쓴다.
  h.db.tables.automation_jobs = [];
  h.db.tables.automation_destinations = [];
  h.db.tables.automation_runs = [];
  slack.reset();
  resetPlatformHomeWarningForTests();
  clearSlackChannelCache();
  vi.stubGlobal("fetch", vi.fn(slack.fetchMock));
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  vi.stubEnv("SLACK_DAILY_REPORT_WEBHOOK_URL", HOOK_DAILY);
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", "");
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

describe("A2 봇 보내기 실패 → 기록 · 다시 연결 · 운영 경보(다시 시도 없음 · 고리 없음)", () => {
  it("자동화 봇 실패(token_revoked): 연결 · 자리에 오류 기록 + needs_reconnect, 같은 통을 다시 보내지 않음", async () => {
    connectBot(ORG);
    setTarget(ORG, "automation.cancel_alert", "C0CANCEL");
    slack.api("chat.postMessage", { ok: false, error: "token_revoked" });
    const sent = await postToAutomationChannel(ORG, "CANCEL_ALERT", "x");
    expect(sent).toEqual({ ok: false, reason: "token_revoked" });
    expect(postMessages()).toHaveLength(1);
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "token_revoked", last_error_at: expect.any(String) });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ last_error_code: "token_revoked", last_error_at: expect.any(String) });
  });

  it("실패 알림은 운영 경보(ops_alert)로 한 번 — 끊긴 봇은 건너뛰고, 갈 곳이 없으면 조용히 끝(다시 보내기 · 새 알림 없음)", async () => {
    connectBot(ORG);
    setTarget(ORG, "automation.cancel_alert", "C0CANCEL");
    setTarget(ORG, "ops_alert", "C0OPS");
    slack.api("chat.postMessage", { ok: false, error: "token_revoked" });
    await postToAutomationChannel(ORG, "CANCEL_ALERT", "x");
    await notifyAutomationFailure(automationClient(), ORG, { date: null, failed: 1, jobKey: "cancel_alert", kind: "send_failed", sent: 0 });
    // 연결이 needs_reconnect 라 ops_alert 는 봇을 타지 않는다 — 같은 끊긴 토큰으로 두 번째 요청이 나가지 않는다.
    expect(postMessages()).toHaveLength(1);
    // 갈 곳이 없으면 「받을 곳 없음」 건너뜀 줄 하나만(관제실 기록용) — 보내기 · 새 알림은 없다.
    expect(h.db.tables.automation_runs).toHaveLength(1);
    expect(h.db.tables.automation_runs[0]).toMatchObject({ job_key: "failure_alert", reason: "no_route", status: "skipped" });
  });

  it("자리만 문제(channel_not_found)면 실패 알림이 같은 봇의 ops_alert 채널로 나간다", async () => {
    connectBot(ORG);
    setTarget(ORG, "automation.cancel_alert", "C0CANCEL");
    setTarget(ORG, "ops_alert", "C0OPS");
    slack.api("chat.postMessage", { ok: false, error: "channel_not_found" });
    slack.api("chat.postMessage", { ok: true });
    await postToAutomationChannel(ORG, "CANCEL_ALERT", "x");
    await notifyAutomationFailure(automationClient(), ORG, { date: null, failed: 1, jobKey: "cancel_alert", kind: "send_failed", sent: 0 });
    expect(postMessages()).toHaveLength(2);
    expect(slack.form(1).channel).toBe("C0OPS");
  });

  it("ops_alert 보내기 자체가 실패하면 새 알림을 만들지 않는다(고리 없음)", async () => {
    connectBot(ORG);
    setTarget(ORG, "automation.cancel_alert", "C0CANCEL");
    setTarget(ORG, "ops_alert", "C0OPS");
    slack.api("chat.postMessage", { ok: false, error: "channel_not_found" });
    await postToAutomationChannel(ORG, "CANCEL_ALERT", "x");
    await notifyAutomationFailure(automationClient(), ORG, { date: null, failed: 1, jobKey: "cancel_alert", kind: "send_failed", sent: 0 });
    expect(postMessages()).toHaveLength(2); // 원래 한 통 + 경보 한 통, 그 뒤로 없음
    expect(h.db.tables.organization_slack_targets.find((r) => r.target === "ops_alert")).toMatchObject({ status: "channel_not_found" });
    // 잡아 둔 줄 하나가 실패로 남을 뿐 — 그 실패로 또 다른 알림 줄이 생기지 않는다.
    expect(h.db.tables.automation_runs).toHaveLength(1);
    expect(h.db.tables.automation_runs[0]).toMatchObject({ job_key: "failure_alert", status: "failed" });
  });

  it("실패 알림 받는 곳(failure_alert)으로 보내다 실패해도 실패 알림을 또 만들지 않는다", async () => {
    connectBot(ORG);
    setTarget(ORG, "automation.ops", "C0FAIL");
    h.db.tables.automation_jobs.push({ organization_id: ORG, job_key: "failure_alert", enabled: true, settings: {}, weekdays: null, send_time: null, retry_until: null });
    h.db.tables.automation_destinations.push({ organization_id: ORG, job_key: "failure_alert", channel_key: "OPS", locales: ["ko"] });
    slack.api("chat.postMessage", { ok: false, error: "channel_not_found" });
    await notifyAutomationFailure(automationClient(), ORG, { date: null, failed: 1, jobKey: "cancel_alert", kind: "send_failed", sent: 0 });
    expect(postMessages()).toHaveLength(1);
    expect(h.db.tables.automation_runs).toHaveLength(1);
    expect(h.db.tables.automation_runs[0]).toMatchObject({ job_key: "failure_alert", status: "failed", reason: "channel_not_found" });
  });
});

describe("A3 OAuth 돌아갈 화면", () => {
  it("회사 설정 「연결」 화면(0-C-3)으로 돌아간다", () => {
    expect(SLACK_SETTINGS_PATH).toBe("/admin/settings/integrations");
  });
});

describe("A4 · B9 업무일지 · 웹훅 시간 초과", () => {
  it("웹훅 10초 시간 초과는 던지지 않고 timeout", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new DOMException("timed out", "TimeoutError"))));
    await expect(postSlackWebhook(HOOK_DAILY, { text: "x" })).resolves.toEqual({ ok: false, reason: "timeout" });
  });
  it("Web API 시간 초과도 timeout", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new DOMException("timed out", "TimeoutError"))));
    await expect(callSlackApi("auth.test", { token: BOT_TOKEN })).resolves.toEqual({ ok: false, error: "timeout" });
  });
  it("업무일지 시간 초과 → error + code timeout(액션 결과로 돌려줌)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new DOMException("timed out", "TimeoutError"))));
    await expect(postDailyReportToSlack(HOME, "report")).resolves.toEqual({ ok: false, reason: "error", code: "timeout" });
  });
  it("env 주소 모양이 틀리면(bad_host · invalid_url) 예전처럼 not_configured", async () => {
    vi.stubEnv("SLACK_DAILY_REPORT_WEBHOOK_URL", "https://example.com/hook");
    await expect(postDailyReportToSlack(HOME, "report")).resolves.toEqual({ ok: false, reason: "not_configured" });
    vi.stubEnv("SLACK_DAILY_REPORT_WEBHOOK_URL", "not a url");
    await expect(postDailyReportToSlack(HOME, "report")).resolves.toEqual({ ok: false, reason: "not_configured" });
    expect(slack.requests).toHaveLength(0);
  });
});

describe("B6 같은 회사 동시 설치", () => {
  const install = { token: NEW_TOKEN, teamId: "T111", teamName: "Team", botUserId: "U0BOT", scopes: ["chat:write"] };

  function raceOnSecretWrite(winner: { org: string; team: string }) {
    const rpc = h.db.client.rpc;
    let fired = false;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      if (!fired && name === "write_org_secret") {
        fired = true;
        // 다른 요청이 먼저 줄 · 비밀을 남긴다.
        h.db.tables.organization_integrations.push({ id: "winner", organization_id: winner.org, provider: "slack", purpose: "workspace", method: "oauth", status: "connected", external_account_id: winner.team });
        if (winner.org === ORG) h.db.putSecret(ORG, "slack.bot_token", WINNER_TOKEN);
      }
      return rpc(name, args);
    };
  }

  /** n 번째 「status: connected」 update 를 실패시킨다(23505 아닌 오류). */
  function failNextConnectedUpdate(nth: number) {
    const from = h.db.client.from;
    let count = 0;
    h.db.client.from = (table: string) => {
      const node = from(table) as unknown as Record<string, (...a: unknown[]) => unknown>;
      if (table !== "organization_integrations") return node as never;
      const insert = node.insert;
      const update = node.update;
      node.insert = (p: unknown) => ((count += 1), insert(p));
      node.update = (p: unknown) => {
        if ((p as { status?: string }).status === "connected") count += 1;
        if ((p as { status?: string }).status === "connected" && count === nth) {
          const stub: Record<string, unknown> = {};
          stub.eq = () => stub;
          stub.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: { code: "57014", message: "timeout" } });
          return stub;
        }
        return update(p);
      };
      return node as never;
    };
  }

  it("23505 인데 줄이 우리 회사 것이면 되돌리지 않고(토큰 안 지움) 고치기로 다시 — 결과 connected", async () => {
    raceOnSecretWrite({ org: ORG, team: "T111" });
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: true, teamChanged: false });
    const live = h.db.tables.organization_integrations.filter((r) => r.organization_id === ORG && r.status !== "disconnected");
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ id: "winner", external_account_id: "T111", status: "connected" });
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(NEW_TOKEN);
    expect(revokes()).toHaveLength(0);
  });

  it("이긴 쪽 · 진 쪽 팀이 다르면: 끝 상태는 Vault 토큰과 줄 팀이 맞거나, 아니면 needs_reconnect", async () => {
    raceOnSecretWrite({ org: ORG, team: "T999" });
    await completeSlackInstall(ORG, USER, install);
    const row = integrationOf(ORG)!;
    const token = h.db.secrets.get(`${ORG}|slack.bot_token`);
    if (row.status === "connected") {
      // 줄 팀이 T111 이면 토큰도 T111 요청 것(NEW_TOKEN)이어야 한다.
      expect(row.external_account_id).toBe("T111");
      expect(token).toBe(NEW_TOKEN);
    } else {
      expect(row).toMatchObject({ status: "needs_reconnect", last_error_code: "install_conflict" });
    }
    expect(revokes()).toHaveLength(0);
  });

  it("다시 고치기(update)가 실패하면 save_failed 가 아니라 줄 needs_reconnect + install_conflict · 우리 Vault 토큰 지움", async () => {
    raceOnSecretWrite({ org: ORG, team: "T111" });
    failNextConnectedUpdate(2); // 첫 insert 는 23505 로 지고, 두 번째(다시 고치기 update)를 실패시킨다
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: false, error: "install_conflict" });
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_conflict", last_error_at: expect.any(String) });
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
    expect(revokes()).toHaveLength(0);
  });

  it("다시 고치기 update 가 23505(그 사이 다른 회사가 팀을 잡음) → 우리 Vault 토큰 지우고 needs_reconnect · install_conflict", async () => {
    const rpc = h.db.client.rpc;
    let n = 0;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      if (name === "write_org_secret") {
        n += 1;
        if (n === 1) {
          // 같은 회사 다른 요청이 먼저 줄을 남김(다른 팀).
          h.db.tables.organization_integrations.push({ id: "winner", organization_id: ORG, provider: "slack", purpose: "workspace", method: "oauth", status: "connected", external_account_id: "T999" });
          h.db.putSecret(ORG, "slack.bot_token", WINNER_TOKEN);
        }
        if (n === 2) {
          // 다시 쓰기 직전 다른 회사가 T111 을 잡는다 → 우리 update 는 23505.
          h.db.tables.organization_integrations.push({ id: "other", organization_id: OTHER, provider: "slack", purpose: "workspace", method: "oauth", status: "connected", external_account_id: "T111" });
          h.db.putSecret(OTHER, "slack.bot_token", NEW_TOKEN);
        }
      }
      return rpc(name, args);
    };
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: false, error: "install_conflict" });
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_conflict" });
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
    // 다른 회사 줄 · 토큰은 그대로.
    expect(integrationOf(OTHER)).toMatchObject({ status: "connected", external_account_id: "T111" });
    expect(h.db.secrets.get(`${OTHER}|slack.bot_token`)).toBe(NEW_TOKEN);
    expect(revokes()).toHaveLength(0);
  });

  it("끼어든 순서 A 비밀 → B 비밀 → B update → A update 뒤 connected 로 남지 않는다", async () => {
    connectBot(ORG, "T000", BOT_TOKEN);
    const installA = { token: NEW_TOKEN, teamId: "T111", teamName: "A", botUserId: "U0A", scopes: [] };
    const installB = { token: WINNER_TOKEN, teamId: "T222", teamName: "B", botUserId: "U0B", scopes: [] };
    const rpc = h.db.client.rpc;
    let started = false;
    let resultB: unknown = null;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      const out = await rpc(name, args);
      if (!started && name === "write_org_secret" && args.p_secret === NEW_TOKEN) {
        started = true;
        resultB = await completeSlackInstall(ORG, USER, installB); // B 가 A 의 비밀 쓰기와 줄 update 사이에 끝까지 간다
      }
      return out;
    };
    const resultA = await completeSlackInstall(ORG, USER, installA);
    expect(resultB).toEqual({ ok: true, teamChanged: true });
    expect(resultA).toEqual({ ok: false, error: "install_conflict" });
    const row = integrationOf(ORG)!;
    expect(row.status).not.toBe("connected");
    expect(row).toMatchObject({ status: "needs_reconnect", last_error_code: "install_conflict" });
    expect(revokes()).toHaveLength(0);
  });

  it("23505 이고 줄이 다른 회사 것이면 workspace_in_use · 우리 새 토큰만 되돌림", async () => {
    raceOnSecretWrite({ org: OTHER, team: "T111" });
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: false, error: "workspace_in_use" });
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
    expect(revokes()).toHaveLength(0);
  });
});

describe("B7 끊기 · 옛 토큰 무효화", () => {
  it("비밀 지우기가 실패하면 disconnected 로 바꾸지 않고 secret_failed", async () => {
    connectBot(ORG);
    h.db.failRpc.add("delete_org_secret");
    const result = await disconnectSlackIntegration(ORG);
    expect(result).toEqual({ ok: false, error: "secret_failed" });
    expect(h.db.tables.organization_integrations[0].status).toBe("connected");
  });

  it("다른 워크스페이스로 다시 연결할 때, 옛 팀을 다른 회사가 지금 쓰고 있으면 옛 토큰을 무효화하지 않는다", async () => {
    connectBot(ORG, "T111");
    // 같은 앱 · 같은 워크스페이스는 같은 봇 토큰 — 다른 회사가 옛 팀에 연결돼 있다(부분 유니크가 막기 전에 들어온 경우 등).
    h.db.tables.organization_integrations.push({ id: "other", organization_id: OTHER, provider: "slack", purpose: "workspace", method: "oauth", status: "disconnected", external_account_id: "T111" });
    const rpc = h.db.client.rpc;
    let fired = false;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      const out = await rpc(name, args);
      if (!fired && name === "write_org_secret") {
        fired = true;
        // 우리 줄이 T222 로 바뀌는 사이 다른 회사가 T111 에 다시 연결.
        h.db.tables.organization_integrations.find((r) => r.id === "other")!.status = "connected";
      }
      return out;
    };
    const result = await completeSlackInstall(ORG, USER, { token: NEW_TOKEN, teamId: "T222", teamName: "B", botUserId: "U0", scopes: [] });
    expect(result).toEqual({ ok: true, teamChanged: true });
    expect(revokes()).toHaveLength(0);
  });

  it("팀이 바뀌면 옛 팀을 아무도 안 써도 auth.revoke 를 부르지 않는다 — 옛 토큰은 우리 Vault 에서만 덮어씀", async () => {
    connectBot(ORG, "T111");
    const result = await completeSlackInstall(ORG, USER, { token: NEW_TOKEN, teamId: "T222", teamName: "B", botUserId: "U0", scopes: [] });
    expect(result).toEqual({ ok: true, teamChanged: true });
    expect(revokes()).toHaveLength(0);
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(NEW_TOKEN);
    expect(integrationOf(ORG)).toMatchObject({ status: "connected", external_account_id: "T222" });
  });
});

describe("install_conflict 운영 경보 · 같은 팀 동시 연결", () => {
  const install = { token: NEW_TOKEN, teamId: "T111", teamName: "Team", botUserId: "U0BOT", scopes: ["chat:write"] };

  /** 우리 비밀 쓰기 직후 같은 회사 다른 요청이 비밀을 덮어쓴다 → 다시 확인이 어긋남 → install_conflict. */
  function overwriteSecretAfterWrite(org: string) {
    const rpc = h.db.client.rpc;
    let fired = false;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      const out = await rpc(name, args);
      if (!fired && name === "write_org_secret" && args.p_organization_id === org) {
        fired = true;
        h.db.putSecret(org, "slack.bot_token", WINNER_TOKEN);
      }
      return out;
    };
  }
  const opsHooks = () => slack.requests.filter((r) => r.url === HOOK_OPS);

  it("내려가면 플랫폼 운영 경보 한 번 — 회사 id · 이유 코드만, 토큰 없음 · 끊긴 회사 봇은 안 탐", async () => {
    vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_OPS);
    connectBot(ORG, "T111", BOT_TOKEN);
    setTarget(ORG, "ops_alert", "C0ORGOPS");
    overwriteSecretAfterWrite(ORG);
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: false, error: "install_conflict" });
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_conflict", last_error_at: expect.any(String) });
    expect(opsHooks()).toHaveLength(1);
    const body = opsHooks()[0].body;
    expect(body).toContain(ORG);
    expect(body).toContain("install_conflict");
    for (const secret of SECRETS) expect(body).not.toContain(secret);
    expect(postMessages()).toHaveLength(0);
  });

  it("기본 회사 자신이 내려가도 그 회사 봇(이제 needs_reconnect)으로 경보를 보내지 않는다", async () => {
    vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_OPS);
    connectBot(HOME, "T111", BOT_TOKEN);
    setTarget(HOME, "ops_alert", "C0HOMEOPS");
    overwriteSecretAfterWrite(HOME);
    const result = await completeSlackInstall(HOME, USER, install);
    expect(result).toEqual({ ok: false, error: "install_conflict" });
    expect(postMessages()).toHaveLength(0);
    expect(opsHooks()).toHaveLength(1);
  });

  it("경보 보내기가 실패해도 결과는 install_conflict · 다시 보내지 않음(고리 없음)", async () => {
    vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_OPS);
    slack.webhook(500);
    connectBot(ORG, "T111", BOT_TOKEN);
    overwriteSecretAfterWrite(ORG);
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: false, error: "install_conflict" });
    expect(opsHooks()).toHaveLength(1);
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_conflict" });
  });

  it("같은 회사 · 같은 팀 · 같은 토큰을 A 비밀 → B 비밀 → B update → A update 로 동시에 연결하면 둘 다 ok · Vault 유지", async () => {
    vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_OPS);
    connectBot(ORG, "T111", BOT_TOKEN);
    const rpc = h.db.client.rpc;
    let started = false;
    let resultB: unknown = null;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      const out = await rpc(name, args);
      if (!started && name === "write_org_secret" && args.p_secret === NEW_TOKEN) {
        started = true;
        resultB = await completeSlackInstall(ORG, USER, install);
      }
      return out;
    };
    const resultA = await completeSlackInstall(ORG, USER, install);
    expect(resultB).toEqual({ ok: true, teamChanged: false });
    expect(resultA).toEqual({ ok: true, teamChanged: false });
    expect(integrationOf(ORG)).toMatchObject({ status: "connected", external_account_id: "T111", last_error_code: null });
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(NEW_TOKEN);
    expect(opsHooks()).toHaveLength(0);
  });

  it("23505 가 아닌 줄 쓰기 실패 로그에는 회사 id · 오류 코드만", async () => {
    connectBot(ORG, "T111", BOT_TOKEN);
    h.db.failWrites.add("organization_integrations");
    const result = await completeSlackInstall(ORG, USER, install);
    expect(result).toEqual({ ok: false, error: "save_failed" });
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(BOT_TOKEN);
    const line = logged.find((l) => l.includes("install save failed"));
    expect(line).toContain(ORG);
    expect(line).toContain("XX000");
  });
});

describe("B8 채널 목록 캐시", () => {
  async function warmCache() {
    slack.api("conversations.list", { ok: true, channels: [{ id: "C0AAA", name: "old" }], response_metadata: { next_cursor: "" } });
    await listSlackChannelsPage(ORG, BOT_TOKEN, null);
    await listSlackChannelsPage(ORG, BOT_TOKEN, null);
    expect(slack.requests.filter((r) => r.url.endsWith("conversations.list"))).toHaveLength(1);
  }

  it("끊으면 그 회사 채널 캐시를 비운다", async () => {
    connectBot(ORG);
    await warmCache();
    await disconnectSlackIntegration(ORG);
    await listSlackChannelsPage(ORG, BOT_TOKEN, null);
    expect(slack.requests.filter((r) => r.url.endsWith("conversations.list"))).toHaveLength(2);
  });

  it("다른 워크스페이스로 다시 연결하면 채널 캐시를 비운다", async () => {
    connectBot(ORG, "T111");
    await warmCache();
    await completeSlackInstall(ORG, USER, { token: NEW_TOKEN, teamId: "T222", teamName: "B", botUserId: "U0", scopes: [] });
    await listSlackChannelsPage(ORG, NEW_TOKEN, null);
    expect(slack.requests.filter((r) => r.url.endsWith("conversations.list"))).toHaveLength(2);
  });
});

describe("0-C-2b-2 ⑤ 23505 가 아닌 실패는 「멀쩡해 보이는 연결」로 두지 않는다", () => {
  const install = { token: NEW_TOKEN, teamId: "T222", teamName: "Team", botUserId: "U0BOT", scopes: ["chat:write"] };

  function failConnectedUpdateOnce(mode: "error" | "throw") {
    const from = h.db.client.from;
    let fired = false;
    h.db.client.from = (table: string) => {
      const node = from(table) as unknown as Record<string, (...a: unknown[]) => unknown>;
      if (table !== "organization_integrations") return node as never;
      const update = node.update;
      node.update = (p: unknown) => {
        if (!fired && (p as { status?: string }).status === "connected") {
          fired = true;
          if (mode === "throw") throw new Error("socket hang up");
          const stub: Record<string, unknown> = {};
          stub.eq = () => stub;
          stub.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: { code: "57014", message: "timeout" } });
          return stub;
        }
        return update(p);
      };
      return node as never;
    };
  }

  it("줄 고치기가 23505 아닌 오류: 옛 토큰으로 되돌리고 줄은 needs_reconnect · install_save_failed", async () => {
    connectBot(ORG, "T111", BOT_TOKEN);
    failConnectedUpdateOnce("error");
    expect(await completeSlackInstall(ORG, USER, install)).toEqual({ ok: false, error: "save_failed" });
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(BOT_TOKEN);
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_save_failed", last_error_at: expect.any(String) });
  });

  it("되돌리기(옛 토큰 다시 쓰기)마저 실패: 줄은 needs_reconnect · install_save_failed", async () => {
    connectBot(ORG, "T111", BOT_TOKEN);
    failConnectedUpdateOnce("error");
    const rpc = h.db.client.rpc;
    let writes = 0;
    h.db.client.rpc = async (name: string, args: Record<string, unknown>) => {
      if (name === "write_org_secret" && ++writes === 2) return { data: null, error: { code: "XX000", message: "vault down" } };
      return rpc(name, args);
    };
    expect(await completeSlackInstall(ORG, USER, install)).toEqual({ ok: false, error: "save_failed" });
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_save_failed" });
  });

  it("도중에 던지면(그 밖의 실패): 살아 있는 줄을 needs_reconnect · install_failed 로", async () => {
    connectBot(ORG, "T111", BOT_TOKEN);
    failConnectedUpdateOnce("throw");
    expect(await completeSlackInstall(ORG, USER, install)).toEqual({ ok: false, error: "save_failed" });
    expect(integrationOf(ORG)).toMatchObject({ status: "needs_reconnect", last_error_code: "install_failed" });
  });

  it("처음 연결(줄 없음)의 insert 실패: 표시할 줄이 없으니 비밀만 지운다", async () => {
    h.db.failWrites.add("organization_integrations");
    expect(await completeSlackInstall(ORG, USER, install)).toEqual({ ok: false, error: "save_failed" });
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
    expect(integrationOf(ORG)).toBeUndefined();
  });
});
