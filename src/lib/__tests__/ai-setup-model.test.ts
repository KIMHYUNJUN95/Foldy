import { describe, expect, it } from "vitest";
import { TIER_CAPABILITIES } from "@/config/capabilities";
import { AI_TEST_DEFAULT_QUESTIONS } from "@/lib/ai/test-questions";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import {
  AI_DISCLOSURE_DEFAULTS,
  canDoAiSetupAction,
  consentStates,
  finishBlocker,
  normalizeSetupProfile,
  resolvePastRange,
  stepBlocker,
} from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

const profile = { guestDisplayName: " Sunrise ", tone: "friendly", emoji: true, languages: ["ko", "JA", "zh", "ko"], signature: { ko: " 선라이즈 드림 ", ja: "  " }, disclosureText: {} };

describe("권한 표", () => {
  const all = ["read", "manage", "pause", "resume", "test"] as const;
  const allowed = (caps: readonly string[], support: unknown = null) => all.filter((action) => canDoAiSetupAction(action, caps, support));
  it("어드민 전부 · 매니저 보기/멈추기/시험 · 스태프와 빈 권한 없음", () => {
    expect(allowed(TIER_CAPABILITIES.admin)).toEqual([...all]);
    expect(allowed(TIER_CAPABILITIES.manager)).toEqual(["read", "pause", "test"]);
    expect(allowed(TIER_CAPABILITIES.staff)).toEqual([]);
    expect(allowed([])).toEqual([]);
  });
  it("지원 보기는 읽기만", () => {
    expect(allowed(TIER_CAPABILITIES.admin, { grantId: "g" })).toEqual(["read"]);
  });
});

describe("동의 · 단계 규칙", () => {
  const row = (kind: string, version: string, signedAt = "2026-12-16T00:00:00Z") => ({ kind, text_version: version, signed_at: signedAt, signed_by: "u1" });
  it("지금 판만 유효, 옛 판만 있으면 outdated", () => {
    const states = consentStates([row("overseas_processing", "2020-01-01"), row("past_conversation_use", AI_CONSENT_VERSIONS.past_conversation_use)]);
    expect(states.overseas_processing).toMatchObject({ signed: false, outdated: true });
    expect(states.past_conversation_use).toMatchObject({ signed: true, outdated: false, signedBy: "u1" });
    expect(consentStates([]).overseas_processing).toMatchObject({ signed: false, outdated: false, signedAt: null });
  });
  const ready = { current: 1, consentsOk: true, profileSaved: true };
  it("1 · 2 · 6 은 건너뛸 수 없고 3 · 4 · 5 는 건너뛸 수 있다", () => {
    for (const step of [1, 2, 6]) expect(stepBlocker(step, "skipped", { ...ready, current: 6 })).toBe("invalid");
    for (const step of [3, 4, 5]) expect(stepBlocker(step, "skipped", { ...ready, current: 6 })).toBeNull();
  });
  it("앞 단계를 뛰어넘지 못하고, 동의 · 말투 저장이 먼저", () => {
    expect(stepBlocker(4, "saved", { ...ready, current: 2 })).toBe("invalid");
    expect(stepBlocker(1, "saved", { current: 0, consentsOk: false, profileSaved: false })).toBe("consent_required");
    expect(stepBlocker(3, "saved", { ...ready, current: 2, consentsOk: false })).toBe("consent_required");
    expect(stepBlocker(2, "saved", { ...ready, profileSaved: false })).toBe("invalid");
    expect(stepBlocker(2, "saved", ready)).toBeNull();
    for (const bad of [0, 7, 1.5, "1", null]) expect(stepBlocker(bad, "saved", ready)).toBe("invalid");
    expect(stepBlocker(2, "done", ready)).toBe("invalid");
  });
  it("이미 지난 단계는 말투 저장이 없어도 다시 저장 · 건너뛰고, 앞으로 가려면 있어야 한다", () => {
    const old = { current: 6, consentsOk: true, profileSaved: false };
    for (const step of [3, 4, 5]) for (const outcome of ["saved", "skipped"]) expect(stepBlocker(step, outcome, old)).toBeNull();
    expect(stepBlocker(3, "saved", { ...old, consentsOk: false })).toBe("consent_required");
    expect(stepBlocker(3, "saved", { ...old, current: 2 })).toBe("invalid");
    expect(finishBlocker(old)).toBe("invalid");
  });
  it("마침은 동의 두 가지와 5단계까지 지난 뒤", () => {
    expect(finishBlocker({ current: 5, consentsOk: false, profileSaved: true })).toBe("consent_required");
    expect(finishBlocker({ current: 4, consentsOk: true, profileSaved: true })).toBe("invalid");
    expect(finishBlocker({ current: 5, consentsOk: true, profileSaved: true })).toBeNull();
  });
});

describe("말투 · 서명 값", () => {
  it("다듬고 빈 서명은 버린다", () => {
    expect(normalizeSetupProfile(profile)).toEqual({ guestDisplayName: "Sunrise", tone: "friendly", emoji: true, languages: ["ko", "ja", "zh"], signature: { ko: "선라이즈 드림" }, disclosureText: {} });
  });
  it("틀린 값 · 빈 고지 문구는 거부", () => {
    for (const patch of [
      { tone: "rude" }, { emoji: "yes" }, { languages: [] }, { languages: ["<x>"] }, { languages: Array.from({ length: 21 }, (_, i) => `a${String.fromCharCode(97 + i)}`) },
      { guestDisplayName: "x".repeat(81) }, { signature: { ko: "x".repeat(201) } }, { signature: ["x"] }, { disclosureText: { ko: "  " } }, { signature: { ko: 3 } },
    ]) expect(normalizeSetupProfile({ ...profile, ...patch }), JSON.stringify(patch).slice(0, 60)).toBeNull();
    expect(normalizeSetupProfile(null)).toBeNull();
  });
  it("고지 기본 문구는 세 언어에 있다", () => {
    for (const lang of ["ko", "ja", "en"]) expect(AI_DISCLOSURE_DEFAULTS[lang].trim()).not.toBe("");
  });
});

describe("지난 대화 기간", () => {
  it("90일 · 1년 · 직접", () => {
    expect(resolvePastRange({ kind: "90d" }, "2026-12-16")).toEqual({ from: "2026-09-17", to: "2026-12-16" });
    expect(resolvePastRange({ kind: "1y" }, "2028-02-29")).toEqual({ from: "2027-03-01", to: "2028-02-29" });
    expect(resolvePastRange({ kind: "custom", from: "2026-01-01", to: "2026-01-31" }, "2026-12-16")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
  });
  it("뒤집힘 · 앞날 · 1년 넘음 · 없는 날짜 거부", () => {
    for (const [from, to] of [["2026-02-01", "2026-01-01"], ["2026-12-01", "2026-12-17"], ["2025-01-01", "2026-06-01"], ["2026-02-30", "2026-03-01"], ["x", "y"]])
      expect(resolvePastRange({ kind: "custom", from, to }, "2026-12-16")).toBeNull();
    expect(resolvePastRange({ kind: "all" }, "2026-12-16")).toBeNull();
  });
});

describe("시험 질문 · 주제", () => {
  it("기본 질문 10개 — 세 언어 · 주제는 있는 키", () => {
    expect(AI_TEST_DEFAULT_QUESTIONS).toHaveLength(10);
    expect(new Set(AI_TEST_DEFAULT_QUESTIONS.map((q) => q.key)).size).toBe(10);
    for (const question of AI_TEST_DEFAULT_QUESTIONS) {
      for (const lang of ["ko", "ja", "en"]) expect(question.text[lang]?.trim()).toBeTruthy();
      expect(KB_DEFAULT_TOPIC_KEYS).toContain(question.topicKey);
    }
  });
});
