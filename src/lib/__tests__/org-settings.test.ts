import { describe, expect, it } from "vitest";

import {
  ENV_FOLLOW_ORG_SETTINGS,
  NEW_ORG_SETTINGS,
  envAllowsCapture,
  envAllowsSend,
  orgSettingsFromRow,
  pickRecruitTarget,
  safeRecruitSiteUrl,
  resolveGuestAiCaps,
  guestAiCapAllows,
  resolveTranslationCaps,
  translationBudgetAllows,
  translationBudgetBlockedBy,
  DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS,
  PLATFORM_TRANSLATION_MONTHLY_CHARS,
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
  it("회사 한도가 없으면(새 회사) 회사 몫 10만 자 — 한 회사가 공용 45만 자를 다 쓰지 못한다(2026-12-07)", () => {
    expect(DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS).toBe(100_000);
    expect(DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS).toBeLessThan(PLATFORM_TRANSLATION_MONTHLY_CHARS);
    expect(resolveTranslationCaps(null)).toEqual({ orgCap: 100_000, platformCap: 450_000 });
    const caps = resolveTranslationCaps(null);
    expect(translationBudgetAllows({ globalUsed: 99_000, orgUsed: 99_000, add: 1_000, caps })).toBe(true);
    expect(translationBudgetAllows({ globalUsed: 99_001, orgUsed: 99_001, add: 1_000, caps })).toBe(false);
  });

  it("값을 적은 회사(기존 회사 = 450,000, 202612070005)는 예전 판정 그대로", () => {
    expect(resolveTranslationCaps(450_000)).toEqual({ orgCap: 450_000, platformCap: 450_000 });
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

  it("막은 한도를 알려 준다 — 공용 바닥이 먼저", () => {
    const caps = resolveTranslationCaps(10_000);
    expect(translationBudgetBlockedBy({ globalUsed: 100, orgUsed: 9_000, add: 1_000, caps })).toBeNull();
    expect(translationBudgetBlockedBy({ globalUsed: 100, orgUsed: 9_001, add: 1_000, caps })).toBe("organization");
    expect(translationBudgetBlockedBy({ globalUsed: 449_500, orgUsed: 9_001, add: 1_000, caps })).toBe("platform");
  });

  it("기존 회사(450,000 을 적음)가 하나뿐이면 예전 판정(전체 450,000)과 같다", () => {
    const caps = resolveTranslationCaps(450_000);
    for (const used of [0, 449_000, 449_001, 500_000]) {
      expect(translationBudgetAllows({ globalUsed: used, orgUsed: used, add: 1_000, caps })).toBe(used + 1_000 <= 450_000);
    }
  });
});

describe("채용 지원서 대상 회사 · 프로젝트", () => {
  const A = { organizationId: "org-a", projectId: "proj-a1" };
  it("켜진 회사가 정확히 하나 + 프로젝트 있음 → 그 회사 · 프로젝트", () => {
    expect(pickRecruitTarget({ enabled: [A], envOrgId: null, envProjectId: null })).toEqual({
      ok: true,
      target: { organizationId: "org-a", projectId: "proj-a1" },
    });
    expect(pickRecruitTarget({ enabled: [A], envOrgId: "org-a", envProjectId: "proj-a1" }).ok).toBe(true);
  });
  it("켜진 회사가 없으면 멈춘다(env 회사로 대체하지 않음)", () => {
    expect(pickRecruitTarget({ enabled: [], envOrgId: "org-env", envProjectId: "proj-env" })).toEqual({
      ok: false,
      reason: "none_enabled",
    });
  });
  it("켜진 회사가 둘 이상이면 멈춘다", () => {
    expect(
      pickRecruitTarget({ enabled: [A, { organizationId: "org-b", projectId: "proj-b1" }], envOrgId: "org-a", envProjectId: null }),
    ).toEqual({ ok: false, reason: "multiple_enabled" });
  });
  it("프로젝트 id 가 없으면 멈춘다", () => {
    expect(pickRecruitTarget({ enabled: [{ organizationId: "org-a", projectId: null }], envOrgId: null, envProjectId: null })).toEqual({
      ok: false,
      reason: "no_project",
    });
  });
  it("env 회사 · 프로젝트가 설정과 다르면 멈춘다", () => {
    expect(pickRecruitTarget({ enabled: [A], envOrgId: "org-b", envProjectId: null })).toEqual({ ok: false, reason: "env_org_mismatch" });
    expect(pickRecruitTarget({ enabled: [A], envOrgId: null, envProjectId: "proj-other" })).toEqual({
      ok: false,
      reason: "env_project_mismatch",
    });
  });
  it("사이트 주소는 https 만", () => {
    expect(safeRecruitSiteUrl("https://recruit.example/jobs")).toBe("https://recruit.example/jobs");
    expect(safeRecruitSiteUrl("http://recruit.example")).toBeNull();
    expect(safeRecruitSiteUrl("javascript:alert(1)")).toBeNull();
    expect(safeRecruitSiteUrl(null)).toBeNull();
  });
});
