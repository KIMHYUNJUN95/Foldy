import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));

import { hasOpsAlertRoute, listAutomationChannels, postToAutomationChannel } from "@/lib/automation/channels";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

/**
 * 환경변수 Slack 채널은 기본 회사 하나 것(2026-12-03 점검 H1 → 같은 날 env 하나로 합침).
 * 판정은 `getPlatformHomeOrganizationId` 하나 — `PLATFORM_HOME_ORGANIZATION_ID` 기준, 비었을 때만 옛 이름
 * `AUTOMATION_ENV_CHANNELS_ORG_ID`, 두 값이 다르면 아무 회사도 env 를 타지 않는다(닫힘).
 * 도메인 계약: docs/product/36-automation-control.md 「Slack 연결」 · docs/engineering/07-environment-setup.md.
 */

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const HOOK = "https://hooks.slack.com/services/T000/B000/ENVCHANNELHOOK";

const slack = createSlackFetchMock();

function setHome(primary: string, legacy: string) {
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", primary);
  vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", legacy);
}

beforeEach(() => {
  h.db = createFakeSlackDb();
  slack.reset();
  resetPlatformHomeWarningForTests();
  vi.stubGlobal("fetch", vi.fn(slack.fetchMock));
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  vi.stubEnv("SLACK_AUTOMATION_OPS_WEBHOOK_URL", HOOK);
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const envKeys = async (org: string) => (await listAutomationChannels(org)).map((c) => c.key);

describe("환경변수 채널 — 기본 회사 한 곳만", () => {
  it("PLATFORM 만 있으면 그 회사만 env 채널 · 운영 경보를 쓴다", async () => {
    setHome(OWNER, "");
    expect(await envKeys(OWNER)).toEqual(["OPS"]);
    expect(await envKeys(OTHER)).toEqual([]);
    expect(await hasOpsAlertRoute(OWNER)).toBe(true);
    expect(await hasOpsAlertRoute(OTHER)).toBe(false);
  });

  it("옛 이름만 있으면 넘어가는 동안 그 회사가 쓴다", async () => {
    setHome("", OWNER);
    expect(await envKeys(OWNER)).toEqual(["OPS"]);
    expect(await envKeys(OTHER)).toEqual([]);
  });

  it("두 값이 같으면 그 회사", async () => {
    setHome(OWNER, OWNER);
    expect(await envKeys(OWNER)).toEqual(["OPS"]);
  });

  it("두 값이 다르면 아무 회사도 못 쓴다(닫힘)", async () => {
    setHome(OWNER, OTHER);
    expect(await envKeys(OWNER)).toEqual([]);
    expect(await envKeys(OTHER)).toEqual([]);
    expect(await hasOpsAlertRoute(OWNER)).toBe(false);
  });

  it("둘 다 없으면 아무 회사도 못 쓴다(닫힘)", async () => {
    setHome("", "");
    expect(await envKeys(OWNER)).toEqual([]);
    expect(await hasOpsAlertRoute(OWNER)).toBe(false);
  });

  it("다른 회사의 발송은 Slack 을 부르지 않고 channel_missing, 기본 회사는 env 웹훅으로", async () => {
    setHome(OWNER, "");
    expect(await postToAutomationChannel(OTHER, "OPS", "hi")).toEqual({ ok: false, reason: "channel_missing" });
    expect(slack.requests).toHaveLength(0);
    expect(await postToAutomationChannel(OWNER, "OPS", "hi")).toEqual({ ok: true });
    expect(slack.requests).toHaveLength(1);
  });
});
