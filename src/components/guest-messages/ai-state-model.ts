/**
 * 메시지함 ① 화면 판정 — 출처 줄 · AI 상태 줄 · 근거 강조. 순수 함수(시험 대상). docs/product/51 §6-2a.
 */

import { HANDOFF_NO_EVIDENCE_REASON } from "@/lib/ai-handoffs/types";
import type { ConversationAiView } from "@/lib/ai/conversation-ai-view";
import type { EvidenceChip, MessageProvenance } from "@/lib/ai/provenance-types";

export type SourceLine =
  | { kind: "auto" }
  | { kind: "ai_auto"; chips: EvidenceChip[] }
  | { kind: "ai_draft"; name: string | null; chips: EvidenceChip[] }
  | { kind: "staff"; name: string }
  | { kind: "none" };

/**
 * 말풍선 아래 회색 한 줄의 출처(결정 2). 서버 출처(origin)가 먼저, 없으면 보낸 큐 종류 · 작성자 이름.
 * 근거 칩은 AI 가 쓴 글(자동 · 초안)에만 붙인다.
 */
export function sourceLineOf(
  message: { outbox?: { kind: "reply" | "auto" | "ai" } | null; authorName?: string | null },
  provenance: MessageProvenance | undefined,
): SourceLine {
  const chips = provenance?.evidence ?? [];
  switch (provenance?.source) {
    case "auto_rule":
      return { kind: "auto" };
    case "ai_auto":
      return { kind: "ai_auto", chips };
    case "ai_draft":
      return { kind: "ai_draft", name: message.authorName ?? null, chips };
    default:
      break;
  }
  if (message.outbox?.kind === "auto") return { kind: "auto" };
  if (message.outbox?.kind === "ai") return { kind: "ai_auto", chips };
  return message.authorName ? { kind: "staff", name: message.authorName } : { kind: "none" };
}

export type AiStatus = "paused" | "human_active" | "no_evidence" | "kb_empty" | null;

/**
 * 답장 칸 위 상태 한 줄(결정 6 · 7) — 하나만. 꺼짐 › 직원 답장 중 › 근거 없어 넘김 › 빈 지식베이스(바꿀 수 있는 사람에게만).
 * 빈 지식베이스는 채울 수 있는 매니저 · 어드민에게만 보인다 — 스태프에게는 할 수 있는 일이 없는 줄이라.
 */
export function aiStatusOf(view: Pick<ConversationAiView, "paused" | "humanActive" | "handoff" | "kbEmpty" | "canToggle"> | null): AiStatus {
  if (!view) return null;
  if (view.paused) return "paused";
  if (view.humanActive) return "human_active";
  if (view.handoff?.reasonCode === HANDOFF_NO_EVIDENCE_REASON) return "no_evidence";
  if (view.kbEmpty && view.canToggle) return "kb_empty";
  return null;
}

export type HighlightPart = { text: string; used: boolean };

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** 이보다 짧은 문장은 우연히 겹치기 쉬워 강조하지 않는다. */
const MIN_USED_CHARS = 8;

/**
 * 근거 글에서 이 답에 쓰인 부분(결정 1 — 옅은 보라). 서버에 쓰인 구간 기록이 아직 없어서,
 * 근거 글의 문장이 보낸 글(원문 · 번역)에 그대로 들어 있을 때만 강조한다(아니면 강조 없음 — 틀린 강조보다 낫다).
 */
export function highlightUsed(body: string, sentTexts: ReadonlyArray<string | null | undefined>): HighlightPart[] {
  const haystacks = sentTexts.filter((text): text is string => Boolean(text && text.trim())).map(normalize);
  const pieces = body.split(/(?<=[.!?。！？\n])/u);
  const parts: HighlightPart[] = [];
  for (const piece of pieces) {
    if (!piece) continue;
    const core = normalize(piece.replace(/[.!?。！？]+\s*$/u, ""));
    const used = core.length >= MIN_USED_CHARS && haystacks.some((text) => text.includes(core));
    const last = parts[parts.length - 1];
    if (last && last.used === used) last.text += piece;
    else parts.push({ text: piece, used });
  }
  return parts;
}

/**
 * 근거 칩 · 근거 칸 제목 — 회사가 붙인 이름 › 플랫폼 기본 주제 이름 › 「참고 자료」. 주제 키(`checkin_time`)는 그대로 보이지 않는다.
 * 서버는 회사 이름이 없으면 키를 그대로 넣어 보낸다(`loadTopicNames`) — 이름이 키와 같으면 회사 이름이 없는 것.
 */
export function evidenceChipLabel(
  chip: Pick<EvidenceChip, "name" | "topicKey"> & Partial<Pick<EvidenceChip, "kind" | "page">>,
  copy: { topics: Readonly<Record<string, string>>; topicFallback: string; refChip?: string; refChipPage?: string },
): string {
  // 참고 자료 대목(E2-c) — 「자료에서 찾음 · 제목 · N쪽」. 제목이 비면 「참고 자료」.
  if (chip.kind === "reference") {
    const name = chip.name.trim() || copy.topicFallback;
    const template = chip.page != null ? copy.refChipPage : copy.refChip;
    return template ? template.replace("{page}", String(chip.page)).replace("{name}", name) : name;
  }
  const custom = chip.name.trim();
  if (custom && custom !== chip.topicKey) return custom;
  return (Object.hasOwn(copy.topics, chip.topicKey) ? copy.topics[chip.topicKey] : null) || copy.topicFallback;
}
