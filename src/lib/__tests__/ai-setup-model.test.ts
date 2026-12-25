import { describe, expect, it } from "vitest";
import { TIER_CAPABILITIES } from "@/config/capabilities";
import { AI_TEST_DEFAULT_QUESTIONS } from "@/lib/ai/test-questions";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import {
  AI_CONSENT_KINDS,
  AI_DISCLOSURE_DEFAULTS,
  AI_SETUP_CONSENT_KINDS,
  bothConsentsSigned,
  canDoAiSetupAction,
  consentAllows,
  consentStates,
  finishBlocker,
  importBlocker,
  normalizeSetupProfile,
  resolvePastRange,
  setupConsentsOk,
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
  it("자동 발송 동의는 세팅 · 가져오기가 요구하지 않는다 — 셋째 동의가 없어도 · 거둬도 그대로", () => {
    expect(AI_SETUP_CONSENT_KINDS).toEqual(["overseas_processing", "past_conversation_use"]);
    expect(AI_CONSENT_KINDS).toEqual(["overseas_processing", "past_conversation_use", "auto_send_terms"]);
    const two = AI_SETUP_CONSENT_KINDS.map((kind) => row(kind, AI_CONSENT_VERSIONS[kind]));
    const revoked = { ...row("auto_send_terms", AI_CONSENT_VERSIONS.auto_send_terms), revoked_at: "2026-12-26T00:00:00Z", revoked_by: "u1" };
    for (const rows of [two, [...two, revoked]]) {
      const states = consentStates(rows);
      expect(bothConsentsSigned(states)).toBe(true);
      expect(setupConsentsOk(states, false)).toBe(true);
      for (const kind of ["past", "beds24"] as const) expect(importBlocker(kind, states, null)).toBeNull();
      expect(states.auto_send_terms.signed).toBe(false);
    }
    expect(consentStates([...two, revoked]).auto_send_terms).toMatchObject({ withdrawn: true, revokedBy: "u1" });
    // 셋째만 있어도 세팅은 통과하지 않는다.
    expect(bothConsentsSigned(consentStates([row("auto_send_terms", AI_CONSENT_VERSIONS.auto_send_terms)]))).toBe(false);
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

describe("거둔 동의", () => {
  const version = AI_CONSENT_VERSIONS.overseas_processing;
  const line = (over: Partial<Parameters<typeof consentStates>[0][number]> = {}) => ({ id: "c1", kind: "overseas_processing", text_version: version, signed_at: "2026-12-16T00:00:00Z", signed_by: "u1", revoked_at: null, revoked_by: null, ...over });
  const revoked = line({ revoked_at: "2026-12-17T00:20:00Z", revoked_by: "u2" });

  it("거둔 줄만 있으면 거둠 — 누가 · 언제가 남고 서명으로 세지 않는다", () => {
    expect(consentStates([revoked]).overseas_processing).toMatchObject({ signed: false, outdated: false, withdrawn: true, revokedAt: "2026-12-17T00:20:00Z", revokedBy: "u2" });
    expect(consentStates([revoked]).past_conversation_use).toMatchObject({ signed: false, withdrawn: false, revokedAt: null });
  });
  it("여러 번 거뒀으면 가장 늦은 것", () => {
    const states = consentStates([revoked, line({ id: "c2", revoked_at: "2026-12-18T00:00:00Z", revoked_by: "u3" })]);
    expect(states.overseas_processing.revokedBy).toBe("u3");
  });
  it("다시 동의하면 거둠이 아니다(옛 판 동의가 살아 있어도 거둠이 아니라 옛 판)", () => {
    expect(consentStates([revoked, line({ id: "c2", signed_at: "2026-12-18T00:00:00Z" })]).overseas_processing).toMatchObject({ signed: true, withdrawn: false, revokedAt: null });
    expect(consentStates([revoked, line({ id: "c2", text_version: "2020-01-01" })]).overseas_processing).toMatchObject({ signed: false, outdated: true, withdrawn: false });
  });
  it("판정 하나 — 매일 자동은 지금 판 서명, AI 로 보내기 · 켜기는 살아 있는 동의(옛 판도 됨), 번역만 거두지만 않았으면", () => {
    const none = consentStates([]).overseas_processing;
    const signed = consentStates([line()]).overseas_processing;
    const older = consentStates([line({ text_version: "2020-01-01" })]).overseas_processing;
    const withdrawn = consentStates([revoked]).overseas_processing;
    const all = [none, signed, older, withdrawn];
    expect(all.map((state) => consentAllows(state, "signed"))).toEqual([false, true, false, false]);
    expect(all.map((state) => consentAllows(state, "live"))).toEqual([false, true, true, false]);
    expect(all.map((state) => consentAllows(state, "not_withdrawn"))).toEqual([true, true, true, false]);
  });
});
