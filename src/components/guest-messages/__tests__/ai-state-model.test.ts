import { describe, expect, it } from "vitest";
import { aiStatusOf, evidenceChipLabel, highlightUsed, sourceLineOf } from "@/components/guest-messages/ai-state-model";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import { getDictionary } from "@/lib/i18n";
import { canToggleConversationAi } from "@/config/ai-guest-policy";
import { TIER_CAPABILITIES } from "@/config/capabilities";
import { humanActiveOf, pickEvidenceText } from "@/lib/ai/conversation-ai-view";
import type { EvidenceChip, MessageProvenance } from "@/lib/ai/provenance-types";

const chip: EvidenceChip = { kind: "kb", sourceId: null, page: null, id: "kb-1", name: "체크인 시간", topicKey: "checkin_time", scope: "org", buildingId: null, roomId: null, deleted: false };
const prov = (source: MessageProvenance["source"], evidence: EvidenceChip[] = []): MessageProvenance => ({
  messageId: "m1",
  source,
  runId: null,
  decision: null,
  evidence,
  referenceConflict: false,
});

describe("출처 줄(51 §6-2a 결정 2)", () => {
  it("서버 출처가 먼저 — 자동 안내 · AI 자동(칩) · AI 초안 고쳐 보냄(이름 + 칩) · 직원", () => {
    expect(sourceLineOf({ authorName: "민지" }, prov("auto_rule"))).toEqual({ kind: "auto" });
    expect(sourceLineOf({ authorName: null }, prov("ai_auto", [chip]))).toEqual({ kind: "ai_auto", chips: [chip] });
    expect(sourceLineOf({ authorName: "민지" }, prov("ai_draft", [chip]))).toEqual({ kind: "ai_draft", name: "민지", chips: [chip] });
    expect(sourceLineOf({ authorName: "민지" }, prov("staff", [chip]))).toEqual({ kind: "staff", name: "민지" });
  });

  it("출처가 없으면 보낸 큐 종류 · 작성자 이름(예전 표시와 같다)", () => {
    expect(sourceLineOf({ outbox: { kind: "auto" }, authorName: "민지" }, undefined)).toEqual({ kind: "auto" });
    expect(sourceLineOf({ outbox: { kind: "ai" } }, undefined)).toEqual({ kind: "ai_auto", chips: [] });
    expect(sourceLineOf({ outbox: { kind: "reply" }, authorName: "민지" }, prov(null))).toEqual({ kind: "staff", name: "민지" });
    expect(sourceLineOf({ authorName: null }, undefined)).toEqual({ kind: "none" });
  });
});

describe("상태 한 줄(결정 6 · 7) — 하나만, 우선순위대로", () => {
  const base = { paused: false, humanActive: null, handoff: null, kbEmpty: false, canToggle: true };
  it("꺼짐 › 직원 답장 중 › 근거 없어 넘김 › 빈 지식베이스", () => {
    expect(aiStatusOf(null)).toBeNull();
    expect(aiStatusOf(base)).toBeNull();
    expect(aiStatusOf({ ...base, paused: true, humanActive: { name: "a" }, kbEmpty: true })).toBe("paused");
    expect(aiStatusOf({ ...base, humanActive: { name: null }, handoff: { id: "h", reasonCode: "no_evidence" } })).toBe("human_active");
    expect(aiStatusOf({ ...base, handoff: { id: "h", reasonCode: "no_evidence" }, kbEmpty: true })).toBe("no_evidence");
    expect(aiStatusOf({ ...base, handoff: { id: "h", reasonCode: "forbidden_topic" } })).toBeNull();
    expect(aiStatusOf({ ...base, kbEmpty: true })).toBe("kb_empty");
  });
  it("빈 지식베이스 줄은 채울 수 있는 사람(바꾸기 권한)에게만", () => {
    expect(aiStatusOf({ ...base, kbEmpty: true, canToggle: false })).toBeNull();
  });
});

describe("「AI 켜짐 ▾」 바꾸기 권한 — 서버 액션과 같은 판정(51a §6 시험 6)", () => {
  it.each([
    ["admin", true],
    ["manager", true],
    ["staff", false],
  ] as const)("%s", (tier, allowed) => {
    expect(canToggleConversationAi([...TIER_CAPABILITIES[tier]], null)).toBe(allowed);
  });
  it("지원 보기(읽기 전용)는 어드민 권한이어도 막는다", () => {
    expect(canToggleConversationAi([...TIER_CAPABILITIES.admin], { kind: "support" })).toBe(false);
  });
});

describe("직원 답장 중 — 판정과 같은 규칙", () => {
  const now = new Date("2026-12-15T03:00:00.000Z");
  it("마지막 사람 답이 N분 안이면 그 사람 · 자동 답은 건너뛴다", () => {
    const rows = [
      { origin: "ai_auto", sent_at: "2026-12-15T02:59:00.000Z", author_user_id: null },
      { origin: "staff", sent_at: "2026-12-15T02:40:00.000Z", author_user_id: "u1" },
    ];
    expect(humanActiveOf(rows, now, 30)).toEqual({ userId: "u1", sentAt: "2026-12-15T02:40:00.000Z" });
    expect(humanActiveOf(rows, now, 10)).toBeNull();
    expect(humanActiveOf([{ origin: "auto_rule", sent_at: "2026-12-15T02:59:00.000Z", author_user_id: null }], now, 30)).toBeNull();
  });
});

describe("근거 글 — 언어 고르기 · 쓰인 부분 강조(결정 1)", () => {
  it("보는 사람 언어 › 영어 › 사람이 쓴 글", () => {
    const texts = [
      { lang: "ja", body: "日本語", machine_translated: true },
      { lang: "en", body: "English", machine_translated: false },
    ];
    expect(pickEvidenceText(texts, "ja")?.lang).toBe("ja");
    expect(pickEvidenceText(texts, "ko")?.lang).toBe("en");
    expect(pickEvidenceText([{ lang: "ja", body: "  ", machine_translated: false }], "ko")).toBeNull();
  });

  it("보낸 글에 그대로 들어 있는 문장만 강조 · 짧은 문장은 강조하지 않는다", () => {
    const body = "Check-in is from 3 pm. Luggage drop is free. Yes.";
    const parts = highlightUsed(body, ["Hello! Check-in is from 3 pm, see you.", null]);
    expect(parts.filter((part) => part.used).map((part) => part.text.trim())).toEqual(["Check-in is from 3 pm."]);
    expect(parts.map((part) => part.text).join("")).toBe(body);
    expect(highlightUsed("Yes. No.", ["yes no"]).some((part) => part.used)).toBe(false);
  });

  it("일본어 문장 끝(。)도 나눈다", () => {
    const parts = highlightUsed("チェックインは15時からです。荷物は預かれます。", ["チェックインは15時からです"]);
    expect(parts[0]).toEqual({ text: "チェックインは15時からです。", used: true });
  });
});

describe("근거 칩 이름 — 주제 키를 그대로 보이지 않는다", () => {
  const copy = getDictionary("ko").guestMessages.aiState;
  it("회사 이름 › 기본 주제 이름 › 「참고 자료」", () => {
    expect(evidenceChipLabel({ name: "우리 체크인", topicKey: "checkin_time" }, copy)).toBe("우리 체크인");
    expect(evidenceChipLabel({ name: "checkin_time", topicKey: "checkin_time" }, copy)).toBe(copy.topics.checkin_time);
    expect(evidenceChipLabel({ name: "old_topic", topicKey: "old_topic" }, copy)).toBe(copy.topicFallback);
    expect(evidenceChipLabel({ name: " ", topicKey: "toString" }, copy)).toBe(copy.topicFallback);
  });
  it.each(["ko", "ja", "en"] as const)("%s — 기본 주제 목록 전부 이름이 있다", (locale) => {
    const topics: Record<string, string> = getDictionary(locale).guestMessages.aiState.topics;
    for (const key of KB_DEFAULT_TOPIC_KEYS) expect(topics[key], key).toBeTruthy();
    expect(Object.keys(topics).sort()).toEqual([...KB_DEFAULT_TOPIC_KEYS].sort());
  });
});
