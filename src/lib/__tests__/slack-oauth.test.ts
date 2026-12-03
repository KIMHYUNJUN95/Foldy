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

import { NextRequest } from "next/server";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";
import {
  SLACK_BOT_SCOPES,
  SLACK_OAUTH_COOKIE,
  createSlackOAuthState,
  getSlackOAuthConfig,
  verifySlackOAuthState,
  type SlackOAuthConfig,
} from "@/lib/slack/oauth";
import { GET as installGET } from "@/app/api/integrations/slack/install/route";
import { GET as callbackGET } from "@/app/api/integrations/slack/callback/route";

h.db = createFakeSlackDb();
const fetchMock = createSlackFetchMock();

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const CLIENT_SECRET = "client-secret-DO-NOT-LEAK";
const BOT_TOKEN = "xoxb-new-token-DO-NOT-LEAK";
const OLD_TOKEN = "xoxb-old-token-DO-NOT-LEAK";
const config: SlackOAuthConfig = { clientId: "123.456", clientSecret: CLIENT_SECRET, stateSecret: "state-secret", redirectUri: "https://app.example.com/api/integrations/slack/callback" };

const logs: string[] = [];
function stubEnv() {
  vi.stubEnv("SLACK_CLIENT_ID", config.clientId);
  vi.stubEnv("SLACK_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("SLACK_STATE_SECRET", "state-secret");
  vi.stubEnv("SLACK_OAUTH_REDIRECT_URI", config.redirectUri);
}

beforeEach(() => {
  h.db.reset();
  fetchMock.reset();
  logs.length = 0;
  vi.stubGlobal("fetch", fetchMock.fetchMock);
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(JSON.stringify(args)));
  }
  h.session = { capabilities: ["integrations.read", "integrations.manage"], organization: { id: ORG }, user: { id: USER } };
  stubEnv();
});

afterEach(() => {
  for (const line of logs) {
    expect(line).not.toContain(BOT_TOKEN);
    expect(line).not.toContain(OLD_TOKEN);
    expect(line).not.toContain(CLIENT_SECRET);
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getSlackOAuthConfig", () => {
  it("값이 하나라도 없으면 꺼짐(null)", () => {
    expect(getSlackOAuthConfig({ SLACK_CLIENT_ID: "a", SLACK_CLIENT_SECRET: "b" })).toBeNull();
    expect(getSlackOAuthConfig({ SLACK_CLIENT_ID: "a", SLACK_OAUTH_REDIRECT_URI: "https://x.test/cb" })).toBeNull();
  });
  it("http 주소는 localhost 만, 그 밖은 꺼짐", () => {
    const base = { SLACK_CLIENT_ID: "a", SLACK_CLIENT_SECRET: "b" };
    expect(getSlackOAuthConfig({ ...base, SLACK_OAUTH_REDIRECT_URI: "http://evil.test/cb" })).toBeNull();
    expect(getSlackOAuthConfig({ ...base, SLACK_OAUTH_REDIRECT_URI: "http://localhost:3000/cb" })).not.toBeNull();
    expect(getSlackOAuthConfig({ ...base, SLACK_OAUTH_REDIRECT_URI: "not a url" })).toBeNull();
  });
  it("state 비밀이 없으면 client secret 으로 서명", () => {
    expect(getSlackOAuthConfig({ SLACK_CLIENT_ID: "a", SLACK_CLIENT_SECRET: "b", SLACK_OAUTH_REDIRECT_URI: "https://x.test/cb" })?.stateSecret).toBe("b");
  });
});

describe("verifySlackOAuthState", () => {
  const now = 1_000_000;
  const who = { organizationId: ORG, userId: USER };
  it("맞는 state · 쿠키면 통과", () => {
    const s = createSlackOAuthState(config, ORG, USER, now);
    expect(verifySlackOAuthState(config, s, s, who, now + 1000)).toEqual({ ok: true });
  });
  it("쿠키가 없거나 다르면 state_cookie", () => {
    const s = createSlackOAuthState(config, ORG, USER, now);
    expect(verifySlackOAuthState(config, s, undefined, who, now)).toEqual({ ok: false, error: "state_cookie" });
    expect(verifySlackOAuthState(config, s, createSlackOAuthState(config, ORG, USER, now), who, now)).toEqual({ ok: false, error: "state_cookie" });
  });
  it("서명을 바꾼(위조) state 는 state_invalid", () => {
    const s = createSlackOAuthState(config, ORG, USER, now);
    const [payload] = s.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ o: OTHER, u: USER, n: "x", e: now + 999999 })).toString("base64url");
    const forged = `${forgedPayload}.${s.split(".")[1]}`;
    expect(verifySlackOAuthState(config, forged, forged, who, now)).toEqual({ ok: false, error: "state_invalid" });
    const otherKey = createSlackOAuthState({ ...config, stateSecret: "other" }, ORG, USER, now);
    expect(verifySlackOAuthState(config, otherKey, otherKey, who, now)).toEqual({ ok: false, error: "state_invalid" });
    expect(verifySlackOAuthState(config, payload, payload, who, now)).toEqual({ ok: false, error: "state_invalid" });
  });
  it("10분 지나면 state_expired", () => {
    const s = createSlackOAuthState(config, ORG, USER, now);
    expect(verifySlackOAuthState(config, s, s, who, now + 10 * 60 * 1000 + 1)).toEqual({ ok: false, error: "state_expired" });
  });
  it("다른 회사 · 다른 사용자로 돌아오면 거절", () => {
    const s = createSlackOAuthState(config, ORG, USER, now);
    expect(verifySlackOAuthState(config, s, s, { organizationId: OTHER, userId: USER }, now)).toEqual({ ok: false, error: "state_org" });
    expect(verifySlackOAuthState(config, s, s, { organizationId: ORG, userId: "someone" }, now)).toEqual({ ok: false, error: "state_user" });
  });
});

function location(res: Response) {
  return new URL(res.headers.get("location") ?? "");
}

describe("install 라우트", () => {
  it("integrations.manage 가 없으면 forbidden 으로 돌려보냄(쿠키 없음)", async () => {
    h.session = { capabilities: ["integrations.read"], organization: { id: ORG }, user: { id: USER } };
    const res = await installGET(new Request("https://app.example.com/api/integrations/slack/install"));
    expect(location(res).searchParams.get("slack")).toBe("forbidden");
    expect(res.headers.get("set-cookie") ?? "").not.toMatch(new RegExp(`${SLACK_OAUTH_COOKIE}=[^;]+\\.`));
  });
  it("플랫폼(회사 없음) 세션도 forbidden", async () => {
    h.session = { capabilities: ["integrations.manage"], organization: { id: "platform" }, user: { id: USER } };
    const res = await installGET(new Request("https://app.example.com/api/integrations/slack/install"));
    expect(location(res).searchParams.get("slack")).toBe("forbidden");
  });
  it("OAuth 설정이 없으면 oauth_off", async () => {
    vi.stubEnv("SLACK_CLIENT_ID", "");
    const res = await installGET(new Request("https://app.example.com/api/integrations/slack/install"));
    expect(location(res).searchParams.get("slack")).toBe("oauth_off");
  });
  it("Slack 승인 주소로 보내고, 같은 state 를 httpOnly 쿠키로 둔다 · 범위 6개", async () => {
    const res = await installGET(new Request("https://app.example.com/api/integrations/slack/install"));
    const url = location(res);
    expect(url.origin + url.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(url.searchParams.get("scope")?.split(",").sort()).toEqual([...SLACK_BOT_SCOPES].sort());
    expect(url.searchParams.get("scope")?.split(",").sort()).toEqual(
      ["chat:write", "chat:write.public", "channels:read", "groups:read", "channels:manage", "groups:write"].sort(),
    );
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${SLACK_OAUTH_COOKIE}=${url.searchParams.get("state")}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toContain("Path=/api/integrations/slack");
    expect(url.toString()).not.toContain(CLIENT_SECRET);
  });
});

async function startInstall(): Promise<string> {
  const res = await installGET(new Request("https://app.example.com/api/integrations/slack/install"));
  return location(res).searchParams.get("state") ?? "";
}

function callbackRequest(params: Record<string, string>, cookie?: string) {
  const url = new URL("https://app.example.com/api/integrations/slack/callback");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, { headers: cookie ? { cookie: `${SLACK_OAUTH_COOKIE}=${cookie}` } : {} });
}

function okInstall(team = "T111", token = BOT_TOKEN) {
  fetchMock.api("oauth.v2.access", {
    ok: true,
    access_token: token,
    token_type: "bot",
    scope: SLACK_BOT_SCOPES.join(","),
    bot_user_id: "U0BOT",
    team: { id: team, name: "Haru Team" },
  });
}

const integrations = () => h.db.tables.organization_integrations;

describe("callback 라우트", () => {
  it("성공: 토큰은 Vault 비밀로, 연결 줄은 oauth · team id · 메타 · 범위 · 만든 사람", async () => {
    const state = await startInstall();
    okInstall();
    const res = await callbackGET(callbackRequest({ code: "c1", state }, state));
    expect(location(res).toString()).toBe("https://app.example.com/admin/settings/integrations?slack=connected");
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(BOT_TOKEN);
    expect(integrations()).toHaveLength(1);
    expect(integrations()[0]).toMatchObject({
      organization_id: ORG,
      provider: "slack",
      purpose: "workspace",
      method: "oauth",
      status: "connected",
      external_account_id: "T111",
      metadata: { team_name: "Haru Team", bot_user_id: "U0BOT" },
      scopes: [...SLACK_BOT_SCOPES],
      created_by: USER,
    });
    expect(JSON.stringify(integrations()[0])).not.toContain(BOT_TOKEN);
    expect(res.headers.get("location")).not.toContain(BOT_TOKEN);
    expect(res.headers.get("set-cookie") ?? "").toMatch(/Max-Age=0/i);
    const exchange = fetchMock.form(0);
    expect(exchange).toMatchObject({ code: "c1", redirect_uri: config.redirectUri, client_id: config.clientId });
  });

  it("쿠키 없이 돌아오면 state_cookie, Slack 교환을 부르지 않음", async () => {
    const state = await startInstall();
    const res = await callbackGET(callbackRequest({ code: "c1", state }));
    expect(location(res).searchParams.get("slack")).toBe("state_cookie");
    expect(fetchMock.requests).toHaveLength(0);
    expect(integrations()).toHaveLength(0);
  });

  it("다른 회사로 바꿔 탄 세션이면 state_org", async () => {
    const state = await startInstall();
    h.session = { capabilities: ["integrations.manage"], organization: { id: OTHER }, user: { id: USER } };
    const res = await callbackGET(callbackRequest({ code: "c1", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("state_org");
    expect(fetchMock.requests).toHaveLength(0);
  });

  it("돌아오는 사이 권한을 잃으면 forbidden", async () => {
    const state = await startInstall();
    h.session = { capabilities: ["integrations.read"], organization: { id: ORG }, user: { id: USER } };
    const res = await callbackGET(callbackRequest({ code: "c1", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("forbidden");
    expect(fetchMock.requests).toHaveLength(0);
  });

  it("사용자가 Slack 에서 취소하면 denied", async () => {
    const state = await startInstall();
    const res = await callbackGET(callbackRequest({ error: "access_denied", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("denied");
  });

  it("교환 실패는 짧은 코드만(Slack 원문 · 비밀 없음)", async () => {
    const state = await startInstall();
    fetchMock.api("oauth.v2.access", { ok: false, error: "invalid_code" });
    const res = await callbackGET(callbackRequest({ code: "bad", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("exchange_failed");
    expect(integrations()).toHaveLength(0);
    expect(h.db.secrets.size).toBe(0);
  });

  it("Enterprise Grid 설치는 거절", async () => {
    const state = await startInstall();
    fetchMock.api("oauth.v2.access", { ok: true, access_token: BOT_TOKEN, token_type: "bot", is_enterprise_install: true, team: null });
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("enterprise_unsupported");
    expect(h.db.secrets.size).toBe(0);
  });

  it("비밀 저장 실패면 secret_failed, 연결 줄 없음", async () => {
    const state = await startInstall();
    okInstall();
    h.db.failRpc.add("write_org_secret");
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("secret_failed");
    expect(integrations()).toHaveLength(0);
  });

  it("같은 워크스페이스를 다른 회사가 쓰는 중이면 workspace_in_use · 토큰 저장 안 함 · 무효화 안 함", async () => {
    h.db.tables.organization_integrations.push({ id: "other-int", organization_id: OTHER, provider: "slack", purpose: "workspace", method: "oauth", status: "connected", external_account_id: "T111" });
    const state = await startInstall();
    okInstall();
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("workspace_in_use");
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
    expect(fetchMock.requests.some((r) => r.url.endsWith("auth.revoke"))).toBe(false);
  });

  it("연결 줄 저장 실패면 save_failed · 새 토큰 비밀은 되돌림", async () => {
    const state = await startInstall();
    okInstall();
    h.db.failWrites.add("organization_integrations");
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("save_failed");
    expect(h.db.secrets.has(`${ORG}|slack.bot_token`)).toBe(false);
  });

  it("같은 워크스페이스로 다시 연결: 같은 줄을 고침 · 자리 채널 그대로 · 옛 토큰 무효화 안 함", async () => {
    h.db.tables.organization_integrations.push({ id: "live", organization_id: ORG, provider: "slack", purpose: "workspace", method: "oauth", status: "needs_reconnect", external_account_id: "T111", last_error_code: "token_revoked" });
    h.db.putSecret(ORG, "slack.bot_token", OLD_TOKEN);
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", channel_name: "daily", status: "ok" });
    const state = await startInstall();
    okInstall("T111");
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("connected");
    expect(integrations()).toHaveLength(1);
    expect(integrations()[0]).toMatchObject({ id: "live", status: "connected", last_error_code: null });
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).toBe(BOT_TOKEN);
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ channel_id: "C1", status: "ok" });
    expect(fetchMock.requests.some((r) => r.url.endsWith("auth.revoke"))).toBe(false);
  });

  it("다른 워크스페이스로 다시 연결: 자리 채널 비움(unchecked) · 옛 토큰은 Vault 에서만 덮어씀(auth.revoke 안 부름)", async () => {
    h.db.tables.organization_integrations.push({ id: "live", organization_id: ORG, provider: "slack", purpose: "workspace", method: "oauth", status: "connected", external_account_id: "T111" });
    h.db.putSecret(ORG, "slack.bot_token", OLD_TOKEN);
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "daily_report", channel_id: "C1", channel_name: "daily", status: "ok" });
    const state = await startInstall();
    okInstall("T222");
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("connected");
    expect(integrations()[0]).toMatchObject({ id: "live", external_account_id: "T222" });
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ channel_id: null, channel_name: null, status: "unchecked" });
    // 같은 앱 · 같은 워크스페이스는 같은 봇 토큰 — 확인 뒤 다른 회사가 옛 팀을 잡으면 그 회사가 끊기므로 무효화하지 않는다.
    expect(fetchMock.requests.some((r) => r.url.endsWith("auth.revoke"))).toBe(false);
    expect(h.db.secrets.get(`${ORG}|slack.bot_token`)).not.toBe(OLD_TOKEN);
  });

  it("끊긴 뒤 다른 워크스페이스로 새로 연결해도 자리 채널을 비움", async () => {
    h.db.tables.organization_integrations.push({ id: "old", organization_id: ORG, provider: "slack", purpose: "workspace", method: "oauth", status: "disconnected", external_account_id: "T111", updated_at: "2026-12-01" });
    h.db.tables.organization_slack_targets.push({ organization_id: ORG, target: "ops_alert", channel_id: "C9", channel_name: "ops", status: "ok" });
    const state = await startInstall();
    okInstall("T222");
    const res = await callbackGET(callbackRequest({ code: "c", state }, state));
    expect(location(res).searchParams.get("slack")).toBe("connected");
    expect(integrations().filter((r) => r.status !== "disconnected")).toHaveLength(1);
    expect(h.db.tables.organization_slack_targets[0]).toMatchObject({ channel_id: null, status: "unchecked" });
  });

  it("OAuth 설정이 꺼져 있으면 oauth_off", async () => {
    vi.stubEnv("SLACK_CLIENT_SECRET", "");
    const res = await callbackGET(callbackRequest({ code: "c", state: "x" }, "x"));
    expect(location(res).searchParams.get("slack")).toBe("oauth_off");
  });
});
