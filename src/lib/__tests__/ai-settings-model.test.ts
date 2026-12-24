import { describe, expect, it } from "vitest";
import { TIER_CAPABILITIES } from "@/config/capabilities";
import {
  aiSettingsAccess,
  aiSettingsStatus,
  aiUsageResetMonth,
  aiUsageRowLabel,
  aiUsagePercent,
  latestConsentEvent,
  overseasConsentMissing,
  type AiSettingsStatusInput,
} from "@/lib/ai/ai-settings-model";

const consent = (over: Partial<AiSettingsStatusInput["consents"]["overseas_processing"]> = {}) => ({
  signed: true,
  outdated: false,
  withdrawn: false,
  ...over,
});

const base = (over: Partial<AiSettingsStatusInput> = {}): AiSettingsStatusInput => ({
  enabled: true,
  paused: false,
  setupStep: 6,
  capBlocked: null,
  consents: { overseas_processing: consent(), past_conversation_use: consent() },
  ...over,
});

describe("aiSettingsStatus — 상태 하나 고르기(설정 › AI 머리글 · AI 를 쓰는 곳 줄)", () => {
  it("켜져 있고 막힌 것이 없으면 on", () => {
    expect(aiSettingsStatus(base())).toBe("on");
  });

  it("세팅을 한 번도 시작하지 않은 빈 회사는 new", () => {
    expect(aiSettingsStatus(base({ enabled: false, setupStep: 0, consents: { overseas_processing: consent({ signed: false }), past_conversation_use: consent({ signed: false }) } }))).toBe("new");
  });

  it("세팅 중(켜기 전)이면 resume", () => {
    expect(aiSettingsStatus(base({ enabled: false, setupStep: 3 }))).toBe("resume");
  });

  it("멈춤이 한도 · 동의보다 먼저", () => {
    expect(
      aiSettingsStatus(base({ paused: true, capBlocked: "reached", consents: { overseas_processing: consent({ outdated: true, signed: false }), past_conversation_use: consent() } })),
    ).toBe("paused");
  });

  it("동의를 거둬 멈춘 회사는 withdrawn(멈춤의 한 갈래)", () => {
    expect(aiSettingsStatus(base({ paused: true, consents: { overseas_processing: consent({ signed: false, withdrawn: true }), past_conversation_use: consent() } }))).toBe("withdrawn");
  });

  it("한도가 동의보다 먼저", () => {
    expect(aiSettingsStatus(base({ capBlocked: "reached", consents: { overseas_processing: consent({ signed: false, outdated: true }), past_conversation_use: consent() } }))).toBe("capReached");
  });

  it("회사 한도가 0 이면 capZero", () => {
    expect(aiSettingsStatus(base({ capBlocked: "zero" }))).toBe("capZero");
  });

  it("해외 처리 동의가 지금 판이 아니면 consent", () => {
    expect(aiSettingsStatus(base({ consents: { overseas_processing: consent({ signed: false, outdated: true }), past_conversation_use: consent() } }))).toBe("consent");
  });

  it("해외 처리 동의 기록이 없으면 consent — 멈춤 · 한도가 먼저", () => {
    const none = { overseas_processing: consent({ signed: false }), past_conversation_use: consent() };
    expect(aiSettingsStatus(base({ consents: none }))).toBe("consent");
    // 멈춘 데다 기록도 없으면 다시 켤 수 없다 — 「다시 켜기」 대신 동의 길을 보인다.
    expect(aiSettingsStatus(base({ paused: true, consents: none }))).toBe("pausedConsent");
    expect(aiSettingsStatus(base({ paused: true, capBlocked: "reached", consents: none }))).toBe("pausedConsent");
    expect(aiSettingsStatus(base({ capBlocked: "zero", consents: none }))).toBe("capZero");
    expect(overseasConsentMissing(none.overseas_processing)).toBe(true);
    expect([consent(), consent({ signed: false, outdated: true }), consent({ signed: false, withdrawn: true })].map(overseasConsentMissing)).toEqual([false, false, false]);
  });

  it("지난 대화 동의만 없으면 on(51a §12-4 — 띠 없음과 같은 기준)", () => {
    expect(aiSettingsStatus(base({ consents: { overseas_processing: consent(), past_conversation_use: consent({ signed: false }) } }))).toBe("on");
  });
});

describe("aiUsageRowLabel — 「AI 를 쓰는 곳」 줄 오른쪽 상태 말", () => {
  it.each([
    ["on", null],
    ["paused", "paused"],
    ["withdrawn", "paused"],
    ["pausedConsent", "consent"],
    ["capReached", "cap"],
    ["capZero", "cap"],
    ["consent", "consent"],
    ["new", "notSetUp"],
    ["resume", "setupInProgress"],
  ] as const)("%s → %s", (status, label) => {
    expect(aiUsageRowLabel(status)).toBe(label);
  });
});

describe("aiUsagePercent — 이번 달 한도 중 쓴 만큼(돈은 보여 주지 않는다)", () => {
  it("쓴 만큼 / 한도 를 내림한 %", () => {
    expect(aiUsagePercent({ spentMicroUsd: 3_850_000, capMicroUsd: 10_000_000, capBlocked: null })).toBe(38);
  });

  it("조금이라도 썼으면 0% 가 아니라 1%", () => {
    expect(aiUsagePercent({ spentMicroUsd: 10, capMicroUsd: 10_000_000, capBlocked: null })).toBe(1);
  });

  it("안 썼으면 0%", () => {
    expect(aiUsagePercent({ spentMicroUsd: 0, capMicroUsd: 10_000_000, capBlocked: null })).toBe(0);
  });

  it("넘어도 100% 까지만", () => {
    expect(aiUsagePercent({ spentMicroUsd: 12_000_000, capMicroUsd: 10_000_000, capBlocked: null })).toBe(100);
  });

  it("한도에 닿아 막혔으면 예약분 때문에 100% 전이어도 100%", () => {
    expect(aiUsagePercent({ spentMicroUsd: 9_990_000, capMicroUsd: 10_000_000, capBlocked: "reached" })).toBe(100);
  });

  it("Foldy 전체 한도에 닿아 막혔으면 회사는 덜 썼어도 100%(2026-12-18 결정 — 회사 화면은 막혔다는 것만 보인다)", () => {
    expect(aiUsagePercent({ spentMicroUsd: 2_000_000, capMicroUsd: 10_000_000, capBlocked: "reached" })).toBe(100);
  });

  it("한도를 모르면(null) % 없이", () => {
    expect(aiUsagePercent({ spentMicroUsd: 100, capMicroUsd: null, capBlocked: null })).toBeNull();
  });

  it("한도가 0 이면 % 없이(나눌 수 없다)", () => {
    expect(aiUsagePercent({ spentMicroUsd: 0, capMicroUsd: 0, capBlocked: "zero" })).toBeNull();
  });

  it("쓴 값을 모르면(null) % 없이", () => {
    expect(aiUsagePercent({ spentMicroUsd: null, capMicroUsd: 10_000_000, capBlocked: null })).toBeNull();
  });
});

describe("aiUsageResetMonth — 한도가 다시 시작하는 달(도쿄 다음 달 1일)", () => {
  it("12월 → 다음 해 1월", () => {
    expect(aiUsageResetMonth(new Date("2026-12-18T04:00:00Z"))).toEqual({ year: 2027, month: 1 });
  });

  it("UTC 로는 아직 1월 31일이어도 도쿄가 2월 1일이면 3월", () => {
    // 2027-01-31T15:30Z = 도쿄 2027-02-01 00:30
    expect(aiUsageResetMonth(new Date("2027-01-31T15:30:00Z"))).toEqual({ year: 2027, month: 3 });
  });

  it("도쿄 말일 23:59 는 아직 이번 달", () => {
    // 2027-01-31T14:59Z = 도쿄 2027-01-31 23:59
    expect(aiUsageResetMonth(new Date("2027-01-31T14:59:00Z"))).toEqual({ year: 2027, month: 2 });
  });
});

describe("latestConsentEvent — 동의 기록은 마지막 일 하나만(결정 6)", () => {
  it("지금 판에 동의 → signed · 그 판 · 누가 · 언제", () => {
    expect(
      latestConsentEvent({ signed: true, outdated: false, withdrawn: false, textVersion: "2026-12-16", signedAt: "2026-12-16T05:20:00Z", signedByName: "김데모", revokedAt: null, revokedByName: null }),
    ).toEqual({ event: "signed", version: "2026-12-16", at: "2026-12-16T05:20:00Z", by: "김데모" });
  });

  it("옛 판 동의도 signed(판이 옛것임을 그대로 보여 준다)", () => {
    expect(
      latestConsentEvent({ signed: false, outdated: true, withdrawn: false, textVersion: "2026-11-01", signedAt: "2026-11-01T00:00:00Z", signedByName: null, revokedAt: null, revokedByName: null }),
    ).toEqual({ event: "signed", version: "2026-11-01", at: "2026-11-01T00:00:00Z", by: null });
  });

  it("거뒀으면 revoked · 거둔 사람 · 때", () => {
    expect(
      latestConsentEvent({ signed: false, outdated: false, withdrawn: true, textVersion: "2026-12-16", signedAt: null, signedByName: null, revokedAt: "2026-12-17T01:00:00Z", revokedByName: "최지우" }),
    ).toEqual({ event: "revoked", version: "2026-12-16", at: "2026-12-17T01:00:00Z", by: "최지우" });
  });

  it("기록이 없으면 none", () => {
    expect(
      latestConsentEvent({ signed: false, outdated: false, withdrawn: false, textVersion: null, signedAt: null, signedByName: null, revokedAt: null, revokedByName: null }),
    ).toEqual({ event: "none", version: null, at: null, by: null });
  });
});

describe("aiSettingsAccess — 단계별 권한(결정 4, 서버 액션과 같은 표)", () => {
  it("어드민: 보기 · 멈추기 · 다시 켜기 · 동의 거두기", () => {
    expect(aiSettingsAccess(TIER_CAPABILITIES.admin, false)).toEqual({ view: true, pause: true, resume: true, revoke: true });
  });

  it("매니저: 보기 · 멈추기만", () => {
    expect(aiSettingsAccess(TIER_CAPABILITIES.manager, false)).toEqual({ view: true, pause: true, resume: false, revoke: false });
  });

  it("스태프: 탭을 열 수 없음", () => {
    expect(aiSettingsAccess(TIER_CAPABILITIES.staff, false)).toEqual({ view: false, pause: false, resume: false, revoke: false });
  });

  it("지원 보기(운영자)는 읽기만", () => {
    expect(aiSettingsAccess(TIER_CAPABILITIES.admin, true)).toEqual({ view: true, pause: false, resume: false, revoke: false });
  });
});

describe("consentStates — 마지막 기록의 약관 판을 같이 돌려준다(설정 › AI 동의 줄)", () => {
  it("살아 있는 동의의 판 · 거둔 동의의 판", async () => {
    const { consentStates } = await import("@/lib/ai/setup-model");
    const states = consentStates([
      { kind: "overseas_processing", text_version: "2026-11-01", signed_at: "2026-11-01T00:00:00Z", signed_by: "u1" },
      { kind: "past_conversation_use", text_version: "2026-12-16", signed_at: "2026-12-16T00:00:00Z", signed_by: "u1", revoked_at: "2026-12-17T00:00:00Z", revoked_by: "u2" },
    ]);
    expect(states.overseas_processing.textVersion).toBe("2026-11-01");
    expect(states.past_conversation_use.textVersion).toBe("2026-12-16");
    expect(states.past_conversation_use.withdrawn).toBe(true);
  });

  it("기록이 없으면 null", async () => {
    const { consentStates } = await import("@/lib/ai/setup-model");
    expect(consentStates([]).overseas_processing.textVersion).toBeNull();
  });
});
