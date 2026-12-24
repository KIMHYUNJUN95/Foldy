import { OPEN_AUTO_REPLY_GATE } from "@/lib/__tests__/ai-auto-reply/open-gate";
import { describe, expect, it } from "vitest";
import { REFERENCE_DECISION_RULES, conflictCandidateIds, decideAiAction, type DecisionInput } from "@/lib/ai/decide";

// 2026-12-15 12:00 Asia/Tokyo
const NOW = new Date("2026-12-15T03:00:00.000Z");
const ORG = { enabled: true, paused: false, humanActiveMinutes: 30, maxConsecutiveAuto: 3, accessInfoDaysBefore: 1 };
const KB = [{ id: "kb-1", status: "approved" as const, audience: "booked" as const, validFrom: null, validUntil: null }];
const HIGH = REFERENCE_DECISION_RULES.conflictMinSimilarity + 0.1;
const MID = (REFERENCE_DECISION_RULES.evidenceMinSimilarity + REFERENCE_DECISION_RULES.conflictMinSimilarity) / 2;
const LOW = REFERENCE_DECISION_RULES.evidenceMinSimilarity - 0.1;

function input(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    now: NOW,
    timezone: "Asia/Tokyo",
    org: ORG,
    platformAutoOn: true,
    budgetLeft: true,
    guestText: "Is there parking nearby?",
    topicKey: "parking",
    policyMode: "auto",
    companyNeverAutoTopics: [],
    evidence: [],
    references: [],
    orgKbCount: 5,
    model: { confident: true, checks: [], body: "There is no parking on site." },
    autoReply: OPEN_AUTO_REPLY_GATE,
    conversation: {
      channel: "airbnb",
      bookingStatus: "confirmed",
      checkInDate: "2026-12-20",
      checkOutDate: "2026-12-23",
      aiPausedUntil: null,
      lastGuestAt: "2026-12-15T02:50:00.000Z",
      lastHumanReplyAt: null,
      consecutiveAutoCount: 0,
    },
    ...overrides,
  };
}

describe("E2-c 판정 순서 — 승인 KB › 참고 자료 › 넘김", () => {
  it("KB 근거가 있으면 KB 로, 자료와 겹치지 않으면 표시 없음 · 자동 가능", () => {
    const d = decideAiAction(input({ evidence: KB, references: [{ id: "r1", similarity: MID }] }));
    expect(d).toMatchObject({ action: "auto", evidenceIds: ["kb-1"], referenceIds: [], referenceConflict: false, reasons: [] });
  });

  it("KB 도 자료도 없으면 넘김(no_evidence)", () => {
    const d = decideAiAction(input({ references: [{ id: "r1", similarity: LOW }] }));
    expect(d.action).toBe("handoff");
    expect(d.reasons).toContain("no_evidence");
    expect(d.referenceIds).toEqual([]);
    expect(d.handoff).toEqual({ reasonCode: "no_evidence", severity: "normal" });
  });

  it("자료만 근거 — 넘기지 않고 초안(reference_auto_send 끔이 기본)", () => {
    const d = decideAiAction(input({ references: [{ id: "r1", similarity: MID }, { id: "r0", similarity: LOW }] }));
    expect(d.action).toBe("draft");
    expect(d.reasons).toEqual(expect.arrayContaining(["reference_only", "reference_not_auto"]));
    expect(d.reasons).not.toContain("no_evidence");
    expect(d.referenceIds).toEqual(["r1"]);
    expect(d.handoff).toBeNull();
  });

  it("자료만 근거 + 회사가 reference_auto_send 켬 → 다른 검사가 다 지나면 자동", () => {
    const d = decideAiAction(input({ org: { ...ORG, referenceAutoSend: true }, references: [{ id: "r1", similarity: MID }] }));
    expect(d.action).toBe("auto");
    expect(d.reasons).toEqual(["reference_only"]);
  });

  it("자동 켬이어도 다른 검사(모델 자신 없음)는 그대로 막는다", () => {
    const d = decideAiAction(input({
      org: { ...ORG, referenceAutoSend: true },
      references: [{ id: "r1", similarity: MID }],
      model: { confident: false, checks: [], body: "x" },
    }));
    expect(d.action).toBe("draft");
    expect(d.reasons).toContain("model_not_confident");
  });

  it("근거 대목은 비슷한 순서로 최대 개수까지", () => {
    const refs = [0.7, 0.9, 0.55, 0.8, 0.95].map((similarity, i) => ({ id: `r${i}`, similarity }));
    const d = decideAiAction(input({ references: refs }));
    expect(d.referenceIds).toEqual(["r4", "r1", "r3"].slice(0, REFERENCE_DECISION_RULES.maxEvidence));
  });
});

describe("「자료와 다름」 — KB 가 이기고 표시만", () => {
  it("KB 답과 비교해 실제로 다른 자료 대목(differs)만 reference_conflict · 둘 다 기록 · 자동은 막지 않음", () => {
    const d = decideAiAction(input({ evidence: KB, references: [{ id: "r1", similarity: HIGH, differs: true }, { id: "r2", similarity: MID, differs: true }] }));
    expect(d.action).toBe("auto");
    expect(d.evidenceIds).toEqual(["kb-1"]);
    expect(d.referenceIds).toEqual(["r1"]);
    expect(d.referenceConflict).toBe(true);
    expect(d.reasons).toEqual(["reference_conflict"]);
  });

  it("다른 이유로 초안이어도 표시는 남는다", () => {
    const d = decideAiAction(input({ evidence: KB, policyMode: "draft", references: [{ id: "r1", similarity: HIGH, differs: true }] }));
    expect(d.action).toBe("draft");
    expect(d.reasons).toEqual(expect.arrayContaining(["policy_not_auto", "reference_conflict"]));
  });

  it("비슷하기만 하고 비교하지 않았거나(미정) 같다고 나오면 표시 · 기록 없음", () => {
    for (const differs of [undefined, false]) {
      const d = decideAiAction(input({ evidence: KB, references: [{ id: "r1", similarity: HIGH, differs }] }));
      expect(d).toMatchObject({ action: "auto", referenceIds: [], referenceConflict: false });
      expect(d.reasons).toEqual([]);
    }
  });

  it("비교 대상 = 비슷함 0.6 이상 상위 3개(differs 와 무관)", () => {
    const refs = [
      { id: "a", similarity: HIGH },
      { id: "b", similarity: HIGH + 0.05 },
      { id: "c", similarity: MID },
      { id: "d", similarity: HIGH + 0.01 },
      { id: "e", similarity: HIGH + 0.02 },
    ];
    expect(conflictCandidateIds(refs)).toEqual(["b", "e", "d"]);
  });
});

describe("주제를 모름(topicKey null)", () => {
  it("자료가 있으면 넘기지 않고 초안 — 주제 정책이 없어 자동은 안 됨", () => {
    const d = decideAiAction(input({
      topicKey: null,
      policyMode: null,
      org: { ...ORG, referenceAutoSend: true },
      evidence: KB,
      references: [{ id: "r1", similarity: MID }],
    }));
    expect(d.action).toBe("draft");
    expect(d.evidenceIds).toEqual([]);
    expect(d.referenceIds).toEqual(["r1"]);
    expect(d.reasons).toEqual(expect.arrayContaining(["reference_only", "policy_not_auto"]));
    expect(d.reasons).not.toContain("topic_unknown");
  });

  it("자료도 없으면 예전처럼 topic_unknown 넘김", () => {
    const d = decideAiAction(input({ topicKey: null, policyMode: null, references: [] }));
    expect(d.action).toBe("handoff");
    expect(d.reasons).toEqual(expect.arrayContaining(["topic_unknown", "no_evidence"]));
  });
});

describe("자료가 있어도 넘김 규칙이 먼저", () => {
  it("금지 주제(안전)는 자료가 있어도 넘김", () => {
    const d = decideAiAction(input({ guestText: "There is a gas smell in the room", references: [{ id: "r1", similarity: HIGH }] }));
    expect(d.action).toBe("handoff");
  });

  it("주제 정책 off 는 자료가 있어도 넘김", () => {
    const d = decideAiAction(input({ policyMode: "off", references: [{ id: "r1", similarity: HIGH }] }));
    expect(d.action).toBe("handoff");
    expect(d.reasons).toContain("topic_off");
  });
});

describe("L2 — 넘김이면 자료를 근거로 남기지 않음", () => {
  it("금지 주제 넘김 — 자료 id · 충돌 · 자료 이유 모두 비움", () => {
    const d = decideAiAction(input({ guestText: "There is a gas smell in the room", references: [{ id: "r1", similarity: HIGH }] }));
    expect(d.action).toBe("handoff");
    expect(d.referenceIds).toEqual([]);
    expect(d.referenceConflict).toBe(false);
    expect(d.reasons).not.toContain("reference_only");
  });

  it("KB 와 자료가 겹쳐도 넘김이면 충돌 표시 없음", () => {
    const d = decideAiAction(input({ policyMode: "off", evidence: KB, references: [{ id: "r1", similarity: HIGH }] }));
    expect(d.action).toBe("handoff");
    expect(d).toMatchObject({ referenceIds: [], referenceConflict: false });
    expect(d.reasons).not.toContain("reference_conflict");
  });
});
