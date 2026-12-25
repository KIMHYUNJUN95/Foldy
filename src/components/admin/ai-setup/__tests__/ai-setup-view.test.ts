import { describe, expect, it } from "vitest";
import type { DecisionReason } from "@/lib/ai/decide";
import type { KbItemSummary } from "@/lib/ai/kb-types";
import type { AiSetupState } from "@/lib/ai/setup-types";
import { normalizeSetupProfile, resolvePastRange } from "@/lib/ai/setup-model";
import { dictionaries, locales } from "@/lib/i18n";
import {
  accessDaysKey,
  bandKind,
  canOpenStep,
  cleanProfile,
  clearedTopics,
  copyTopics,
  disclosureFor,
  doneKind,
  mergeProfileForm,
  draftBase,
  draftIsStale,
  draftKey,
  draftUntil,
  enabledHintKey,
  filledTopics,
  finishBlock,
  firstAnswerId,
  formatUsd,
  initialScreen,
  minChecks,
  pastOutcome,
  importOutcome,
  initialGuestLang,
  pastStartBlocked,
  pastWhyKey,
  pollBroken,
  pollFails,
  rangeTooLong,
  shortQuestion,
  showConnectLink,
  usableReferences,
  SETUP_TEXT_MAX,
  profileDirty,
  profileProblem,
  rangeReady,
  reasonLabel,
  resumeStep,
  showsFourWeekNote,
  stepTone,
  testVerdict,
  emptySteps,
  storePolls,
  orgColumn,
  consentsValid,
  managesConsent,
  pastBlock,
  showsPause,
} from "../ai-setup-view";

const consent = (signed: boolean, outdated = false, withdrawn = false) => ({ signed, signedAt: null, signedByName: null, outdated, withdrawn, revokedAt: null, revokedByName: null, textVersion: null });
const state = (over: Partial<AiSetupState> = {}): AiSetupState => ({
  enabled: false,
  paused: false,
  pausedAt: null,
  pausedByName: null,
  setupStep: 0,
  setupCompletedAt: null,
  consents: { overseas_processing: consent(true), past_conversation_use: consent(true), auto_send_terms: consent(false) },
  profile: { guestDisplayName: "", tone: "polite", emoji: false, languages: ["en"], signature: {}, disclosureText: {} },
  profileSavedAt: null,
  disclosureDefaults: { en: "AI wrote this" },
  hasBeds24: false,
  canOpenIntegrations: true,
  hasStoredConversations: false,
  pendingCandidates: 0,
  approvedItems: 0,
  stepHasData: { 3: false, 4: false, 5: false },
  draftWeeks: 4,
  accessInfoDaysBefore: 3,
  canManage: true,
  canTest: true,
  capBlocked: null,
  ...over,
});
const unsigned = { overseas_processing: consent(true), past_conversation_use: consent(false), auto_send_terms: consent(false) };
const outdated = { overseas_processing: consent(true, true), past_conversation_use: consent(true), auto_send_terms: consent(false) };
const overseasMissing = { overseas_processing: consent(false), past_conversation_use: consent(true), auto_send_terms: consent(false) };
const overseasWithdrawn = { overseas_processing: consent(false, false, true), past_conversation_use: consent(true), auto_send_terms: consent(false) };
const pastWithdrawn = { overseas_processing: consent(true), past_conversation_use: consent(false, false, true), auto_send_terms: consent(false) };

// DecisionReason 이 늘면 여기서 tsc 가 막는다 → 세 언어 문장도 같이 넣게.
const REASONS: Record<DecisionReason, true> = {
  handoff_word: true,
  auto_not_started: true,
  auto_paused: true,
  auto_building_off: true,
  auto_topic_excluded: true,
  auto_outside_hours: true,
  auto_channel_off: true,
  auto_stage_off: true,
  auto_quality_low: true,
  channel_not_replyable: true, channel_window_closed: true, booking_self_service: true, prompt_injection: true,
  "forbidden.sensitive": true, "forbidden.day_dependent": true, "forbidden.safety": true, "forbidden.review_threat": true,
  "forbidden.strong_emotion": true, "forbidden.human_request": true, "forbidden.bot_question": true,
  access_info_inquiry: true, topic_off: true, topic_unknown: true, no_evidence: true, policy_not_auto: true,
  topic_never_auto: true, model_not_confident: true, model_checks: true, no_model_output: true, org_ai_off: true,
  org_paused: true, conversation_paused: true, human_active: true, consecutive_auto_limit: true, budget_exhausted: true,
  platform_switch_off: true, airbnb_inquiry_link: true, booking_link: true, contact_requested: true, access_info_too_early: true, reference_not_auto: true,
  reference_only: true, reference_conflict: true,
};

describe("단계", () => {
  it("저장 · 건너뜀 · 비어 있음 · 지금 · 남음을 가른다", () => {
    const s = state({ setupStep: 4, stepHasData: { 3: false, 4: true, 5: false } });
    expect(stepTone(1, 5, s, new Map())).toBe("done");
    expect(stepTone(3, 5, s, new Map([[3, "skipped"]]))).toBe("skipped");
    // 새로고침 뒤 — 이 화면은 건너뛴 걸 모르지만 서버가 빈 단계라고 알려 준다.
    expect(stepTone(3, 5, s, new Map())).toBe("empty");
    expect(stepTone(4, 5, s, new Map())).toBe("done");
    expect(stepTone(5, 5, s, new Map())).toBe("current");
    expect(stepTone(5, 4, s, new Map())).toBe("todo");
    expect(stepTone(6, 5, s, new Map())).toBe("todo");
  });
  it("건너뛰었어도 전에 넣은 것이 있으면 완료", () => {
    expect(stepTone(3, 5, state({ setupStep: 4, stepHasData: { 3: true, 4: false, 5: false } }), new Map([[3, "skipped"]]))).toBe("done");
  });
  it("건물이 없는 회사는 회사 공통 답이 4단계 답이다", () => {
    const s = state({ setupStep: 4, approvedItems: 2 });
    expect(stepTone(4, 5, s, new Map(), 0)).toBe("done");
    expect(stepTone(4, 5, s, new Map(), 3)).toBe("empty");
    expect(stepTone(4, 5, state({ setupStep: 4 }), new Map(), 0)).toBe("empty");
  });
  it("완료 화면에 남길 빈 단계 — 건너뛸 수 있는 단계만", () => {
    expect(emptySteps(state({ setupStep: 6, stepHasData: { 3: true, 4: false, 5: false } }), new Map([[4, "skipped"]]), 2)).toEqual([
      { step: 4, tone: "skipped" },
      { step: 5, tone: "empty" },
    ]);
  });
  it("4단계는 글이 바로 저장되므로 아무것도 안 채우고 「다음」만 눌렀으면 비어 있음", () => {
    expect(stepTone(4, 5, state({ setupStep: 4, approvedItems: 0, stepHasData: { 3: false, 4: false, 5: false } }), new Map([[4, "saved"]]))).toBe("empty");
  });
  it("이번에 저장했지만 아직 도는 중이면(서버 값은 아직 비어 있음) 비어 있음이라 하지 않는다", () => {
    expect(stepTone(3, 4, state({ setupStep: 3 }), new Map([[3, "saved"]]))).toBe("done");
  });
  it("메시지 받아오기는 도는 동안에만 다시 읽는다", () => {
    expect(storePolls("running", 0, 0)).toBe(true);
    expect(storePolls("paused", 0, 1)).toBe(true);
    expect(storePolls("idle", 2, 0)).toBe(true);
    for (const status of ["idle", "done", "failed", null] as const) expect(storePolls(status, 0, 0)).toBe(false);
    expect(storePolls("running", 0, 3)).toBe(false);
  });
  it("6단계는 켠 뒤에만 끝, 1단계는 동의가 유효할 때만 끝", () => {
    expect(stepTone(6, 1, state({ setupStep: 6 }), new Map())).toBe("todo");
    expect(stepTone(6, 1, state({ setupStep: 6, setupCompletedAt: "x" }), new Map())).toBe("done");
    expect(stepTone(1, 2, state({ setupStep: 3, consents: outdated }), new Map())).toBe("todo");
  });
  it("이어 할 단계 — 동의가 빠지면 1단계, 마지막은 6단계에서 멈춘다", () => {
    expect(resumeStep(state({ setupStep: 3 }))).toBe(4);
    expect(resumeStep(state({ setupStep: 6 }))).toBe(6);
    expect(resumeStep(state({ setupStep: 3, consents: unsigned }))).toBe(1);
  });
  it("건너뛰어 앞 단계를 열 수 없다(보기만 하는 사람은 모두 볼 수 있다)", () => {
    expect(canOpenStep(4, state({ setupStep: 2 }), false)).toBe(false);
    expect(canOpenStep(3, state({ setupStep: 2 }), false)).toBe(true);
    expect(canOpenStep(3, state({ setupStep: 2, consents: unsigned }), false)).toBe(false);
    expect(canOpenStep(6, state(), true)).toBe(true);
  });
  it("처음 화면", () => {
    expect(initialScreen(state(), null, false)).toEqual({ kind: "welcome" });
    expect(initialScreen(state({ setupStep: 2 }), null, false)).toEqual({ kind: "resume" });
    expect(initialScreen(state({ setupStep: 2 }), 1, false)).toEqual({ kind: "step", step: 1 });
    expect(initialScreen(state({ setupStep: 2 }), 6, false)).toEqual({ kind: "resume" });
    expect(initialScreen(state({ setupStep: 6, setupCompletedAt: "x", consents: overseasMissing }), null, false)).toEqual({ kind: "step", step: 1 });
  });
});

describe("띠", () => {
  it("꺼짐 · 이어 하기 · 동의 부탁 · 없음", () => {
    expect(bandKind(null)).toBeNull();
    expect(bandKind(state())).toBe("off");
    expect(bandKind(state({ setupStep: 2 }))).toBe("resume");
    expect(bandKind(state({ enabled: true }))).toBeNull();
    expect(bandKind(state({ enabled: true, consents: overseasMissing }))).toBe("consent");
    expect(bandKind(state({ enabled: true, consents: outdated }))).toBe("consent");
  });
});

describe("동의 거두기(51a §12-4)", () => {
  const done = { enabled: true, setupStep: 6, setupCompletedAt: "x" };
  it("지난 대화 동의만 없거나 거뒀으면 띠가 없다(결정 7)", () => {
    expect(bandKind(state({ ...done, consents: unsigned }))).toBeNull();
    expect(bandKind(state({ ...done, consents: pastWithdrawn }))).toBeNull();
  });
  it("해외 처리 동의를 거둬 멈춘 회사 — 다시 동의하면 그냥 멈춤", () => {
    expect(bandKind(state({ ...done, paused: true, consents: overseasWithdrawn }))).toBe("withdrawn");
    expect(bandKind(state({ ...done, paused: true }))).toBe("paused");
    expect(bandKind(state({ ...done, paused: true, consents: pastWithdrawn }))).toBe("paused");
  });
  it("AI 가 실제로 도는 회사만 「회사 AI 켜짐」이 보인다 — 동의 기록이 없거나 거둔 회사는 아니다(2026-12-24)", () => {
    expect(showsPause(state(done))).toBe(true);
    expect(showsPause(state({ ...done, consents: outdated }))).toBe(true);
    expect(showsPause(state({ ...done, consents: unsigned }))).toBe(true);
    expect(showsPause(state({ enabled: true, consents: overseasMissing }))).toBe(false);
    expect(showsPause(state({ ...done, consents: overseasWithdrawn }))).toBe(false);
    expect(showsPause(state({ ...done, paused: true }))).toBe(false);
    expect(showsPause(state({ setupStep: 3 }))).toBe(false);
    expect(showsPause(null)).toBe(false);
  });
  it("세팅을 마친 회사는 해외 처리 동의만, 처음 세팅은 둘 다", () => {
    expect(consentsValid(state({ ...done, consents: pastWithdrawn }))).toBe(true);
    expect(consentsValid(state({ ...done, consents: overseasWithdrawn }))).toBe(false);
    expect(consentsValid(state({ enabled: true, setupStep: 3, consents: pastWithdrawn }))).toBe(false);
    expect(initialScreen(state({ ...done, consents: pastWithdrawn }), null, false)).toEqual({ kind: "step", step: 6 });
  });
  it("동의 화면 — 이미 쓰는 회사는 관리 화면, 처음 세팅은 서명 화면", () => {
    expect(managesConsent(state(done))).toBe(true);
    expect(managesConsent(state({ enabled: true }))).toBe(false);
    expect(managesConsent(state({ setupStep: 4 }))).toBe(false);
  });
  it("지난 대화 가져오기 자리 — 지난 대화 동의 → 해외 처리 동의 → 멈춤 순서로 하나만", () => {
    expect(pastBlock(state(done))).toBeNull();
    expect(pastBlock(state({ ...done, consents: pastWithdrawn }))).toBe("withdrawn");
    expect(pastBlock(state({ ...done, paused: true, consents: pastWithdrawn }))).toBe("withdrawn");
    expect(pastBlock(state({ ...done, consents: unsigned }))).toBe("unsigned");
    expect(pastBlock(state({ ...done, paused: true, consents: overseasWithdrawn }))).toBe("overseas");
    expect(pastBlock(state({ ...done, paused: true }))).toBe("paused");
    expect(pastBlock(state({ ...done, consents: overseasMissing }))).toBe("overseas");
  });
});

describe("마치기", () => {
  it("70% 올림", () => {
    expect([minChecks(10), minChecks(7), minChecks(1), minChecks(0)]).toEqual([7, 5, 1, 0]);
  });
  it("막는 이유를 순서대로 준다", () => {
    const base = { state: state({ setupStep: 5 }), totalQuestions: 10, askedQuestions: 7, checklistDone: true, approved: true };
    expect(finishBlock(base)).toBeNull();
    expect(finishBlock({ ...base, approved: false })).toBe("approve");
    expect(finishBlock({ ...base, checklistDone: false })).toBe("checklist");
    expect(finishBlock({ ...base, askedQuestions: 6 })).toBe("checks");
    expect(finishBlock({ ...base, totalQuestions: 0, askedQuestions: 0 })).toBe("checks");
    expect(finishBlock({ ...base, state: state({ setupStep: 1 }) })).toBe("profile");
    expect(finishBlock({ ...base, state: state({ setupStep: 5, consents: unsigned }) })).toBe("consent");
  });
});

describe("시험 채팅 판정 말", () => {
  it.each(locales)("%s — 모든 이유에 문장이 있다", (locale) => {
    const { reasons } = dictionaries[locale].aiSetup;
    for (const r of Object.keys(REASONS)) {
      expect(Object.hasOwn(reasons, r.replace(".", "_")), r).toBe(true);
      expect(reasonLabel(r, reasons)).not.toBe(reasons.unknown);
    }
    expect(reasonLabel("toString", reasons)).toBe(reasons.unknown);
  });
  it("세팅 중 「회사 AI 꺼짐」은 이유로 보이지 않고, 남는 이유가 없으면 초안 모드", () => {
    const copy = dictionaries.ko.aiSetup;
    expect(testVerdict("draft", ["org_ai_off"], 4, copy).why).toEqual(["초안 모드 4주"]);
    expect(testVerdict("handoff", ["no_evidence", "org_ai_off"], 2, copy).why).toEqual([copy.reasons.no_evidence]);
  });
});

describe("값", () => {
  it("달러", () => {
    expect([formatUsd(0), formatUsd(1200), formatUsd(1_234_000), formatUsd(50_000_000), formatUsd(123_400_000)]).toEqual(["0", "0.01", "1.23", "50", "123"]);
  });
  it("기간", () => {
    expect(rangeReady({ kind: "90d", from: "", to: "" })).toEqual({ kind: "90d" });
    expect(rangeReady({ kind: "custom", from: "2026-12-02", to: "2026-12-01" })).toBeNull();
  });
  it("프로필 정리 — 빈 서명 · 빠진 언어 · 기본 고지는 저장하지 않는다", () => {
    const p = { ...state().profile, guestDisplayName: " A ", signature: { en: " ", ko: "x" }, disclosureText: { en: "AI wrote this" } };
    expect(cleanProfile(p, { en: "AI wrote this" })).toMatchObject({ guestDisplayName: "A", signature: {}, disclosureText: {} });
    expect(profileProblem(state().profile)).toBe("name");
    expect(disclosureFor("zh", p, { en: "fallback" })).toBe("fallback");
  });
  it("처음 고를 손님 언어", () => {
    expect(initialGuestLang(["ko", "ja"], "ja-JP")).toBe("ja");
    expect(initialGuestLang(["ko", "ja"], "en-US")).toBe("ko");
    expect(initialGuestLang([], "ko-KR")).toBe("en");
  });

  it("가져오기 결과 · 초안 모드 끝나는 날", () => {
    expect(pastOutcome({ status: "cancelled", errorCode: "cap_reached" })).toBe("cap");
    expect(pastOutcome({ status: "failed", errorCode: null })).toBe("failed");
    const copy = dictionaries.ko.aiSetup.past;
    for (const code of ["cap_reached", "pending_full", "mask_unavailable", "consent_required", "ai_disabled", "stale", "failed"]) {
      const key = pastWhyKey({ status: "failed", errorCode: code });
      expect(key).toBe(`why${code[0].toUpperCase()}${code.slice(1)}`);
      expect(copy[key!]).toBeTruthy();
    }
    expect(pastWhyKey({ status: "failed", errorCode: "new_code" })).toBe("whyFailed");
    expect(pastWhyKey({ status: "failed", errorCode: null })).toBe("whyFailed");
    expect(pastWhyKey({ status: "done", errorCode: null })).toBeNull();
    // 다시 동의한 뒤에는 「1단계에서 동의한 뒤」라고 시키지 않는다 — 다른 이유는 그대로.
    expect(pastWhyKey({ status: "cancelled", errorCode: "consent_required" }, true)).toBe("whyConsentBefore");
    expect(pastWhyKey({ status: "cancelled", errorCode: "consent_required" }, false)).toBe("whyConsent_required");
    expect(pastWhyKey({ status: "failed", errorCode: "stale" }, true)).toBe("whyStale");
    expect(draftUntil("2026-12-16", 4)).toBe("2027-01-13");
  });
});

describe("건물별 주제", () => {
  const item = (over: Partial<KbItemSummary>) =>
    ({ id: "i", topicKey: "trash", scope: "building", buildingId: "a", roomId: null, audience: "booked", state: "active", ...over }) as KbItemSummary;
  it("그 건물에 저장된 답 · 적는 중을 세고 회사 공통 답은 세지 않는다(서버 기준과 같게)", () => {
    const grid = { items: [item({}), item({ topicKey: "wifi", scope: "org", buildingId: null }), item({ topicKey: "parking", audience: "staff_only" })] };
    expect(filledTopics(grid, "a", {})).toBe(1);
    expect(filledTopics(grid, orgColumn, {})).toBe(1);
    expect(filledTopics(grid, "b", { [draftKey("b", "parking")]: "x" })).toBe(1);
  });
  it("복사는 빈 주제에만", () => {
    const grid = { items: [item({ buildingId: "b" })] };
    expect(copyTopics(grid, { trash: "t", wifi: "w", parking: " " }, "b", {})).toEqual({ [draftKey("b", "wifi")]: "w" });
  });
});

describe("문구", () => {
  const keys = (o: object, p = ""): string[] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  it("세 언어 열쇠 · 채울 자리가 같다", () => {
    const holes = (o: object): string[] =>
      Object.values(o).flatMap((v) => (typeof v === "object" ? holes(v) : [String((v as string).match(/\{\w+\}/g)?.toSorted() ?? "")]));
    const ko = dictionaries.ko.aiSetup;
    for (const l of locales) {
      expect(keys(dictionaries[l].aiSetup)).toEqual(keys(ko));
      expect(holes(dictionaries[l].aiSetup)).toEqual(holes(ko));
      expect(dictionaries[l].guestMessages.aiState.topics.nearby).toBeTruthy();
    }
  });
});

describe("4단계 — 지운 글 · 엇갈린 글", () => {
  const item = (id: string, version: number): KbItemSummary =>
    ({ id, version, topicKey: "parking", scope: "building", buildingId: "b1", state: "active", audience: "booked" }) as KbItemSummary;
  const grid = { items: [item("i1", 3)] };

  it("저장된 답이 있는 칸을 비우면 찾아낸다 — 빈 칸 · 글이 있는 칸은 아니다", () => {
    expect(clearedTopics(grid, { [draftKey("b1", "parking")]: "  " })).toEqual([draftKey("b1", "parking")]);
    expect(clearedTopics(grid, { [draftKey("b1", "parking")]: "new", [draftKey("b1", "trash")]: "", [draftKey("b2", "parking")]: "" })).toEqual([]);
  });
  it("적기 시작한 뒤 저장된 글이 바뀌었으면 엇갈림", () => {
    const base = draftBase(item("i1", 3));
    expect(draftIsStale(base, item("i1", 3))).toBe(false);
    expect(draftIsStale(base, item("i1", 4))).toBe(true);
    expect(draftIsStale(base, item("i2", 3))).toBe(true);
    expect(draftIsStale(base, null)).toBe(true);
    expect(draftIsStale(draftBase(null), item("i1", 1))).toBe(true);
    expect(draftIsStale(draftBase(null), null)).toBe(false);
  });
});

describe("진행 읽기 · 지난 대화 · 가져오기", () => {
  it("세 번 이어 실패해야 멈춘다", () => {
    expect([0, 1, 2, 3].map(pollBroken)).toEqual([false, false, false, true]);
  });
  it("예상이 한도를 넘어도 시작할 수 있고, 다 쓴 달만 막는다", () => {
    expect(pastStartBlocked({ monthlyCapMicroUsd: 100, monthlySpentMicroUsd: 99 })).toBe(false);
    expect(pastStartBlocked({ monthlyCapMicroUsd: 100, monthlySpentMicroUsd: 100 })).toBe(true);
  });
  it("「4주」 안내는 저장된 대화가 없는 회사에만", () => {
    expect(showsFourWeekNote(state())).toBe(true);
    expect(showsFourWeekNote(state({ hasStoredConversations: true }))).toBe(false);
  });
  it("3단계 — 파일 · 링크만 넣어도 저장, 읽는 중이어도 시작한 것은 저장, 아무것도 없으면 건너뜀", () => {
    expect(importOutcome({ running: false, hasJob: false, pending: 0, references: 1 })).toBe("saved");
    expect(importOutcome({ running: true, hasJob: true, pending: 0, references: 1 })).toBe("saved");
    expect(importOutcome({ running: false, hasJob: true, pending: 0, references: 0 })).toBe("saved");
    expect(importOutcome({ running: true, hasJob: true, pending: 0, references: 0 })).toBe("saved");
    expect(importOutcome({ running: false, hasJob: false, pending: 0, references: 0 })).toBe("skipped");
  });
});

describe("작은 판정", () => {
  it("말투와 서명을 고쳤는지 — 키 순서 · 빈 서명은 무시", () => {
    const p = state().profile;
    expect(profileDirty(p, { ...p, signature: { en: "" } })).toBe(false);
    expect(profileDirty({ ...p, signature: { en: "a", ko: "b" } }, { ...p, signature: { ko: "b", en: "a" } })).toBe(false);
    expect(profileDirty(p, { ...p, guestDisplayName: "X" })).toBe(true);
    expect(profileDirty(p, { ...p, languages: ["en", "ja"] })).toBe(true);
  });
  it("고지 설명은 글이 있는 첫 답에만", () => {
    expect(firstAnswerId([{ id: "a", answer: { body: null } }, { id: "b", answer: { body: "x" } }, { id: "c", answer: { body: "y" } }])).toBe("b");
    expect(firstAnswerId([{ id: "a", answer: null }])).toBeNull();
  });
  it("출입 안내 며칠 전 — 0 · 1 · 여러 날", () => {
    expect([0, 1, 3].map(accessDaysKey)).toEqual(["chk3Zero", "chk3One", "chk3"]);
  });
});

describe("마지막 고치기 — 멈춤 · 한도 · 충돌 · 개수", () => {
  it("멈춘 회사의 띠는 멈춤을 먼저 말한다 — 동의 기록이 없으면 다시 켤 수 없으니 동의부터 말한다(2026-12-24)", () => {
    expect(bandKind(state({ enabled: true, paused: true, setupStep: 6 }))).toBe("paused");
    expect(bandKind(state({ enabled: true, paused: true, setupStep: 6, consents: outdated }))).toBe("paused");
    expect(bandKind(state({ enabled: true, paused: true, setupStep: 6, consents: overseasMissing }))).toBe("consent");
    expect(bandKind(state({ enabled: true, paused: true, setupStep: 6, consents: overseasWithdrawn }))).toBe("withdrawn");
    expect(bandKind(state({ enabled: true, setupStep: 6, consents: overseasMissing }))).toBe("consent");
    expect(bandKind(state({ paused: true, setupStep: 3 }))).toBe("resume");
  });
  it("직접 고른 기간의 한도가 서버 판정과 하루도 어긋나지 않는다", () => {
    const at = (from: string) => ({ kind: "custom" as const, from, to: "2026-12-16" });
    for (const from of ["2025-12-16", "2025-12-15", "2025-12-14", "2025-12-01"]) {
      expect(rangeReady(at(from)) !== null, from).toBe(resolvePastRange(at(from), "2026-12-16") !== null);
      expect(rangeTooLong(at(from)), from).toBe(resolvePastRange(at(from), "2026-12-16") === null);
    }
    expect(rangeTooLong({ kind: "1y", from: "", to: "" })).toBe(false);
    expect(rangeTooLong({ kind: "custom", from: "2025-01-01", to: "" })).toBe(false);
  });
  it("서명 · AI 고지 글자 수가 서버와 같다(줄바꿈 서명도 받는다)", () => {
    const base = { guestDisplayName: "A", tone: "polite", emoji: false, languages: ["en"], signature: {}, disclosureText: {} };
    const ok = "a".repeat(SETUP_TEXT_MAX);
    expect(normalizeSetupProfile({ ...base, disclosureText: { en: ok } })?.disclosureText.en).toBe(ok);
    expect(normalizeSetupProfile({ ...base, disclosureText: { en: `${ok}a` } })).toBeNull();
    expect(normalizeSetupProfile({ ...base, signature: { en: "Host\n+81 3-0000-0000" } })?.signature.en).toBe("Host\n+81 3-0000-0000");
  });
  it("저장은 됐는데 응답만 잃은 뒤 다시 읽으면 같은 값으로 본다", () => {
    const typed = { guestDisplayName: "  Sora   Stay ", tone: "polite" as const, emoji: false, languages: ["en", "ja"], signature: { ja: "空", en: " Host\nTeam " }, disclosureText: { en: "AI wrote this" } };
    const mine = cleanProfile(typed, { en: "AI wrote this" });
    const saved = normalizeSetupProfile(mine);
    expect(saved && profileDirty(mine, saved)).toBe(false);
    expect(saved && profileDirty(mine, { ...saved, tone: "friendly" })).toBe(true);
  });
  it("한도 0 은 한도 닿음과 같은 자리에서, 다른 까닭으로 말한다", () => {
    expect(pastOutcome({ status: "failed", errorCode: "cap_zero" })).toBe("cap");
    expect(pastWhyKey({ status: "failed", errorCode: "cap_zero" })).toBe("whyCap_zero");
    for (const l of locales) expect(dictionaries[l].aiSetup.errors.cap_zero).toContain("Foldy");
  });
  it("읽기 실패는 이어서 세고 한 번 성공하면 0으로 돌아간다", () => {
    let fails = 0;
    while (!pollBroken(fails) && fails < 100) fails = pollFails(fails, false);
    expect(pollBroken(fails)).toBe(true);
    expect(pollBroken(pollFails(fails, true))).toBe(false);
  });
  it("실패했거나 아직 읽는 중인 참고 자료는 세지 않는다", () => {
    expect(usableReferences([{ status: "failed" }, { status: "active" }, { status: "processing" }, { status: "stale" }])).toBe(2);
    expect(usableReferences([{ status: "failed" }])).toBe(0);
  });
  it("긴 질문은 줄여서 되풀이한다", () => {
    expect(shortQuestion("Is there\n parking?")).toBe("Is there parking?");
    const long = shortQuestion("가".repeat(300));
    expect(Array.from(long).length).toBeLessThanOrEqual(41);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("doneKind — 끝 화면 첫 문장", () => {
  it("한도를 다 썼거나 0이면 초안이 생긴다고 말하지 않는다", () => {
    expect(doneKind(state())).toBe("on");
    expect(doneKind(state({ capBlocked: "reached" }))).toBe("capReached");
    expect(doneKind(state({ capBlocked: "zero" }))).toBe("capZero");
  });
  it("멈춤이 한도보다 먼저", () => {
    expect(doneKind(state({ paused: true, capBlocked: "reached" }))).toBe("paused");
    expect(doneKind(state({ paused: true, capBlocked: "zero" }))).toBe("paused");
  });
});

describe("mergeProfileForm — 다른 어드민이 먼저 저장한 2단계", () => {
  const before = state({ profile: { ...state().profile, guestDisplayName: "Old" }, profileSavedAt: "2026-12-17T00:00:00.000001+00:00" });
  const after = state({ profile: { ...before.profile, guestDisplayName: "New", tone: "friendly" }, profileSavedAt: "2026-12-17T01:00:00.000002+00:00" });
  const base = { profile: before.profile, savedAt: before.profileSavedAt };
  it("적은 것이 없으면 새 값과 저장 시각을 함께 받는다", () => {
    expect(mergeProfileForm({ draft: before.profile, base }, after)).toEqual({ draft: after.profile, base: { profile: after.profile, savedAt: after.profileSavedAt } });
  });
  it("빈칸 · 기본 고지 글만 다른 것은 적은 것이 아니다", () => {
    const draft = { ...before.profile, guestDisplayName: " Old ", disclosureText: { en: "AI wrote this" } };
    expect(mergeProfileForm({ draft, base }, after).draft).toEqual(after.profile);
  });
  it("적은 것이 있으면 적던 글과 옛 기준을 그대로 둔다", () => {
    const form = { draft: { ...before.profile, guestDisplayName: "Mine" }, base };
    expect(mergeProfileForm(form, after)).toBe(form);
  });
});

describe("이미 켠 회사의 6단계 안내", () => {
  const on = { enabled: true, setupCompletedAt: "x" };
  const gone = { overseas_processing: consent(false, false, true), past_conversation_use: consent(true), auto_send_terms: consent(false) };
  it("동의가 빠져 시험 채팅이 막혔으면 써 볼 수 있다고 말하지 않는다", () => {
    expect(enabledHintKey(state({ ...on, paused: true, consents: gone }))).toBe("pausedOnly");
    expect(enabledHintKey(state({ ...on, paused: false, consents: gone }))).toBe("alreadyOnOnly");
    expect(enabledHintKey(state({ ...on, paused: true }))).toBe("pausedOn");
    expect(enabledHintKey(state({ ...on, paused: false }))).toBe("alreadyOn");
  });
});

describe("showConnectLink — Beds24 가 없을 때 「설정 › 연결」 링크(2026-12-18 결정: 열 수 있는 사람에게만)", () => {
  it("관리하고 연결을 열 수 있으면 보인다", () => {
    expect(showConnectLink(state({ canOpenIntegrations: true }), false)).toBe(true);
  });

  it("연결을 못 여는 사람(매니저)에게는 숨긴다 — 눌러도 「권한이 없습니다」만 나오므로", () => {
    expect(showConnectLink(state({ canOpenIntegrations: false }), false)).toBe(false);
  });

  it("보기만(지원 모드 등)이면 숨긴다", () => {
    expect(showConnectLink(state({ canOpenIntegrations: true }), true)).toBe(false);
  });
});
