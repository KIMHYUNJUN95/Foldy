import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  getOrgSettings,
  isGuestMessageSendEnabledForOrg,
  isWebhookCaptureEnabledForOrg,
} from "@/lib/org-settings";
import { ENV_FOLLOW_ORG_SETTINGS, NEW_ORG_SETTINGS } from "@/lib/org-settings-model";

// PMS 0-A-1 · 검토 M1 — 실제 읽기 오류 경로. 표가 없을 때(42P01 · PGRST205)만 env 를 따르고, 그 밖의 오류 · 예외는 닫힌 쪽.
type Result = { data: unknown; error: { code: string } | null };
function clientReturning(result: Result | (() => never)) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => (typeof result === "function" ? result() : result),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 시험용 가짜 클라이언트.
  return { from: () => chain } as any;
}

const row = (send: boolean, capture: boolean) => ({
  guest_ai_monthly_cap_micro_usd: null,
  translation_monthly_char_cap: null,
  recruit_ingest_enabled: false,
  guest_messages_send_enabled: send,
  beds24_webhook_capture_messages: capture,
  checkin_kiosk_require_mrz: true,
  ai_business_description: null,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("getOrgSettings — 읽기 오류 경로", () => {
  it.each(["42P01", "PGRST205"])("표가 없으면(%s) env 를 따른다", async (code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getOrgSettings(clientReturning({ data: null, error: { code } }), "org-1")).toBe(ENV_FOLLOW_ORG_SETTINGS);
  });

  it.each(["42501", "PGRST301", "57014", "08006", "PGRST116"])("그 밖의 오류(%s)는 새 회사 기본값(닫힘)", async (code) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getOrgSettings(clientReturning({ data: null, error: { code } }), "org-1")).toBe(NEW_ORG_SETTINGS);
  });

  it("예외가 나도 닫힘", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = clientReturning(() => {
      throw new Error("network");
    });
    expect(await getOrgSettings(db, "org-1")).toBe(NEW_ORG_SETTINGS);
  });

  it("권한 오류면 env 가 켜져 있어도 발송 · 원문 기록이 꺼진다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    vi.stubEnv("BEDS24_WEBHOOK_CAPTURE_MESSAGES", "1");
    const db = clientReturning({ data: null, error: { code: "42501" } });
    expect(await isGuestMessageSendEnabledForOrg(db, "org-1")).toBe(false);
    expect(await isWebhookCaptureEnabledForOrg(db, "org-1")).toBe(false);
  });

  it("표가 없으면 env 가 켜져 있을 때 발송 · 원문 기록은 지금처럼 켜진다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    vi.stubEnv("BEDS24_WEBHOOK_CAPTURE_MESSAGES", "1");
    const db = clientReturning({ data: null, error: { code: "PGRST205" } });
    expect(await isGuestMessageSendEnabledForOrg(db, "org-1")).toBe(true);
    expect(await isWebhookCaptureEnabledForOrg(db, "org-1")).toBe(true);
  });
});

describe("env 비상 스위치 × 회사 칸 (서버 도우미)", () => {
  it("env 꺼짐 × 회사 켜짐 → 꺼짐(표를 읽지도 않는다)", async () => {
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "0");
    vi.stubEnv("BEDS24_WEBHOOK_CAPTURE_MESSAGES", "");
    const from = vi.fn();
    const db = { from };
    expect(await isGuestMessageSendEnabledForOrg(db as never, "org-1")).toBe(false);
    expect(await isWebhookCaptureEnabledForOrg(db as never, "org-1")).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });

  it("env 켜짐 × 회사 꺼짐 → 꺼짐 / 둘 다 켜짐 → 켜짐", async () => {
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    vi.stubEnv("BEDS24_WEBHOOK_CAPTURE_MESSAGES", "1");
    expect(await isGuestMessageSendEnabledForOrg(clientReturning({ data: row(false, false), error: null }), "org-1")).toBe(false);
    expect(await isWebhookCaptureEnabledForOrg(clientReturning({ data: row(false, false), error: null }), "org-1")).toBe(false);
    expect(await isGuestMessageSendEnabledForOrg(clientReturning({ data: row(true, true), error: null }), "org-1")).toBe(true);
    expect(await isWebhookCaptureEnabledForOrg(clientReturning({ data: row(true, true), error: null }), "org-1")).toBe(true);
  });
});
