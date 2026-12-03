import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { envChannelsAllowed, listAutomationChannels, opsAlertWebhookAllowed, postToAutomationChannel } from "@/lib/automation/channels";

/**
 * 환경변수 Slack 채널은 한 회사 것(2026-12-03 점검 H1) — `AUTOMATION_ENV_CHANNELS_ORG_ID` 인 회사만 목록 · 저장 · 발송.
 * 다른 회사는 빈 목록, 변수가 없으면 아무 회사도 못 쓴다(닫힌 쪽으로 실패).
 * 도메인 계약: docs/product/36-automation-control.md 「Slack 연결」.
 */

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const HOOK = "https://hooks.slack.com/services/T000/B000/abcd";

const env = (extra: Record<string, string | undefined>) =>
  ({ SLACK_AUTOMATION_OPS_WEBHOOK_URL: HOOK, SLACK_OPS_ALERT_WEBHOOK_URL: HOOK, ...extra }) as unknown as NodeJS.ProcessEnv;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("환경변수 채널 — 회사 문", () => {
  it("지정한 회사만 채널 목록을 본다", () => {
    const e = env({ AUTOMATION_ENV_CHANNELS_ORG_ID: OWNER });
    expect(listAutomationChannels(OWNER, e).map((c) => c.key)).toEqual(["OPS"]);
    expect(listAutomationChannels(OTHER, e)).toEqual([]);
  });

  it("변수가 없거나 비면 아무 회사도 못 쓴다(닫힌 쪽)", () => {
    expect(listAutomationChannels(OWNER, env({}))).toEqual([]);
    expect(listAutomationChannels(OWNER, env({ AUTOMATION_ENV_CHANNELS_ORG_ID: "  " }))).toEqual([]);
    expect(envChannelsAllowed(OWNER, env({}))).toBe(false);
  });

  it("앞뒤 공백은 무시한다", () => {
    expect(envChannelsAllowed(OWNER, env({ AUTOMATION_ENV_CHANNELS_ORG_ID: ` ${OWNER} ` }))).toBe(true);
  });

  it("운영 경보 웹훅도 지정한 회사만 · 웹훅이 있을 때만", () => {
    const e = env({ AUTOMATION_ENV_CHANNELS_ORG_ID: OWNER });
    expect(opsAlertWebhookAllowed(OWNER, e)).toBe(true);
    expect(opsAlertWebhookAllowed(OTHER, e)).toBe(false);
    expect(opsAlertWebhookAllowed(OWNER, env({ AUTOMATION_ENV_CHANNELS_ORG_ID: OWNER, SLACK_OPS_ALERT_WEBHOOK_URL: "" }))).toBe(false);
  });

  it("다른 회사의 발송은 Slack 을 부르지 않고 channel_missing", async () => {
    vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", OWNER);
    vi.stubEnv("SLACK_AUTOMATION_OPS_WEBHOOK_URL", HOOK);
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await postToAutomationChannel(OTHER, "OPS", "hi")).toEqual({ ok: false, reason: "channel_missing" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await postToAutomationChannel(OWNER, "OPS", "hi")).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
