/**
 * 메시지 출처 · 근거 칩 계약 — 순수 타입 · 상수(서버 `provenance-server.ts` 와 화면이 같이 쓴다). docs/product/51a §11.
 */

export const MESSAGE_SOURCE_LABELS = ["auto_rule", "staff", "ai_draft", "ai_auto"] as const;
export type MessageSourceLabel = (typeof MESSAGE_SOURCE_LABELS)[number];

export type EvidenceChip = {
  id: string;
  /** 주제 이름(회사 주제면 그 이름 · 아니면 주제 키). */
  name: string;
  topicKey: string;
  scope: "org" | "building" | "room";
  buildingId: string | null;
  roomId: string | null;
  /** 지금은 지워진(또는 보관된) 항목. */
  deleted: boolean;
};

export type MessageProvenance = {
  messageId: string;
  source: MessageSourceLabel | null;
  runId: string | null;
  decision: "draft" | "auto" | "handoff" | null;
  evidence: EvidenceChip[];
};

export function sourceLabelOf(origin: string | null): MessageSourceLabel | null {
  return (MESSAGE_SOURCE_LABELS as readonly string[]).includes(origin ?? "") ? (origin as MessageSourceLabel) : null;
}
