import { describe, expect, it } from "vitest";

import {
  ENV_FOLLOW_ORG_SETTINGS,
  NEW_ORG_SETTINGS,
  envAllowsCapture,
  envAllowsSend,
  orgSettingsFromRow,
  pickRecruitOrganization,
  resolveGuestAiCaps,
  guestAiCapAllows,
  resolveTranslationCaps,
  translationBudgetAllows,
} from "@/lib/org-settings-model";

// PMS 0-A-1 — 회사별 설정(organization_settings) 순수 판정. 문서 17a 「0-A ③」.

describe("orgSettingsFromRow — 행이 없으면 새 회사 기본값", () => {
  it("행이 없으면 발송 꺼짐 · 원문 기록 꺼짐 · MRZ 필수 · 한도는 플랫폼 기본(null)", () => {
    expect(orgSettingsFromRow(null)).toEqual(NEW_ORG_SETTINGS);
    expect(NEW_ORG_SETTINGS).toMatchObject({
      guestMessagesSendEnabled: false,
      beds24WebhookCaptureMessages: false,
      checkinKioskRequireMrz: true,
      recruitIngestEnabled: false,
      guestAiMonthlyCapMicroUsd: null,
      translationMonthlyCharCap: null,
      aiBusinessDescription: null,
    });
  });

  it("행 값을 그대로 옮긴다", () => {
    expect(
      orgSettingsFromRow({
        guest_ai_monthly_cap_micro_usd: 5_000_000,
        translation_monthly_char_cap: 1000,
        recruit_ingest_enabled: true,
        guest_messages_send_enabled: true,
        beds24_webhook_capture_messages: true,
        checkin_kiosk_require_mrz: false,
        ai_business_description: "x",
      }),
    ).toEqual({
      guestAiMonthlyCapMicroUsd: 5_000_000,
      translationMonthlyCharCap: 1000,
      recruitIngestEnabled: true,
      guestMessagesSendEnabled: true,
      beds24WebhookCaptureMessages: true,
      checkinKioskRequireMrz: false,
      aiBusinessDescription: "x",
    });
  });

  it("표가 아직 없을 때(마이그레이션 전)만 쓰는 값은 「env 를 따른다」(지금 동작 그대로)", () => {
    expect(ENV_FOLLOW_ORG_SETTINGS).toMatchObject({
      guestMessagesSendEnabled: true,
      beds24WebhookCaptureMessages: true,
      checkinKioskRequireMrz: false,
    });
  });
});

describe("env 비상 스위치 × 회사 칸 — 발송 · 원문 기록은 둘 다 켜져야", () => {
  it.each([
    ["1", true, true],
    ["1", false, false],
    [undefined, true, false],
    ["0", true, false],
    [" 1 ", true, true],
  ] as const)("발송 env=%s 회사=%s → %s", (env, org, expected) => {
    expect(envAllowsSend(env, org)).toBe(expected);
  });

  it.each([
    ["1", true, true],
    ["1", false, false],
    [undefined, true, false],
  ] as const)("원문 기록 env=%s 회사=%s → %s", (env, org, expected) => {
    expect(envAllowsCapture(env, org)).toBe(expected);
  });
});

describe("AI 한도 두 겹", () => {
  const platform = 30_000_000;

  it("회사 한도가 없으면 플랫폼 기본과 같다", () => {
    expect(resolveGuestAiCaps(null, platform)).toEqual({ orgCapMicroUsd: platform, platformCapMicroUsd: platform });
  });

  it("회사 한도는 플랫폼 한도보다 클 수 없다(낮은 쪽이 이김)", () => {
    expect(resolveGuestAiCaps(50_000_000, platform).orgCapMicroUsd).toBe(platform);
    expect(resolveGuestAiCaps(5_000_000, platform).orgCapMicroUsd).toBe(5_000_000);
  });

  it("음수 회사 한도는 0 으로", () => {
    expect(resolveGuestAiCaps(-1, platform).orgCapMicroUsd).toBe(0);
  });

  it("회사 합 · 플랫폼 합 둘 다 검사한다", () => {
    const caps = resolveGuestAiCaps(5_000_000, platform);
    expect(guestAiCapAllows({ orgSpent: 4_900_000, platformSpent: 10_000_000, reserve: 40_000, caps })).toBe(true);
    expect(guestAiCapAllows({ orgSpent: 4_990_000, platformSpent: 10_000_000, reserve: 40_000, caps })).toBe(false);
    expect(guestAiCapAllows({ orgSpent: 0, platformSpent: 29_990_000, reserve: 40_000, caps })).toBe(false);
  });

  it("회사가 하나뿐이면(회사 합 = 전체 합) 지금 판정과 같다", () => {
    const caps = resolveGuestAiCaps(null, platform);
    for (const spent of [0, 29_960_000, 29_960_001, 31_000_000]) {
      const legacy = spent + 40_000 <= platform;
      expect(guestAiCapAllows({ orgSpent: spent, platformSpent: spent, reserve: 40_000, caps })).toBe(legacy);
    }
  });
});

describe("번역 한도 두 겹", () => {
  it("회사 한도가 없으면 45만 자", () => {
    expect(resolveTranslationCaps(null)).toEqual({ orgCap: 450_000, platformCap: 450_000 });
  });

  it("회사 한도는 45만 자를 넘지 못한다", () => {
    expect(resolveTranslationCaps(900_000).orgCap).toBe(450_000);
    expect(resolveTranslationCaps(10_000).orgCap).toBe(10_000);
  });

  it("회사 합 · 전체 합 둘 다 검사한다", () => {
    const caps = resolveTranslationCaps(10_000);
    expect(translationBudgetAllows({ globalUsed: 100, orgUsed: 9_000, add: 1_000, caps })).toBe(true);
    expect(translationBudgetAllows({ globalUsed: 100, orgUsed: 9_001, add: 1_000, caps })).toBe(false);
    expect(translationBudgetAllows({ globalUsed: 449_500, orgUsed: 0, add: 1_000, caps })).toBe(false);
  });

  it("회사가 하나뿐이면 지금 판정(전체 450,000)과 같다", () => {
    const caps = resolveTranslationCaps(null);
    for (const used of [0, 449_000, 449_001, 500_000]) {
      expect(translationBudgetAllows({ globalUsed: used, orgUsed: used, add: 1_000, caps })).toBe(used + 1_000 <= 450_000);
    }
  });
});

describe("채용 지원서 대상 회사", () => {
  it("켜진 회사가 정확히 하나면 그 회사(env 보다 먼저)", () => {
    expect(pickRecruitOrganization({ enabledIds: ["org-a"], envId: "org-env", onlyOrgIds: ["org-a", "org-b"] })).toEqual({
      organizationId: "org-a",
      source: "settings",
    });
  });

  it("켜진 회사가 없으면 지금처럼 env", () => {
    expect(pickRecruitOrganization({ enabledIds: [], envId: "org-env", onlyOrgIds: ["org-a", "org-b"] })).toEqual({
      organizationId: "org-env",
      source: "env",
    });
  });

  it("켜진 회사도 env 도 없으면 회사가 하나일 때만 그 회사", () => {
    expect(pickRecruitOrganization({ enabledIds: [], envId: null, onlyOrgIds: ["org-a"] })).toEqual({
      organizationId: "org-a",
      source: "only_org",
    });
    expect(pickRecruitOrganization({ enabledIds: [], envId: null, onlyOrgIds: ["org-a", "org-b"] })).toEqual({
      organizationId: null,
      source: "ambiguous",
    });
  });

  it("켜진 회사가 둘 이상이면 멈춘다(env 가 있어도)", () => {
    expect(
      pickRecruitOrganization({ enabledIds: ["org-a", "org-b"], envId: "org-a", onlyOrgIds: ["org-a", "org-b"] }),
    ).toEqual({ organizationId: null, source: "multiple_enabled" });
  });
});
