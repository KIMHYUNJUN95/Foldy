/**
 * 메시지 출처 · 근거 칩 계약 — 순수 타입 · 상수(서버 `provenance-server.ts` 와 화면이 같이 쓴다). docs/product/51a §11.
 */

export const MESSAGE_SOURCE_LABELS = ["auto_rule", "staff", "ai_draft", "ai_auto"] as const;
export type MessageSourceLabel = (typeof MESSAGE_SOURCE_LABELS)[number];

export type EvidenceChip = {
  /** `kb` = 승인 KB 항목 · `reference` = 참고 자료 대목(E2-c, 칩 「자료에서 찾음 · 이름 · N쪽」). */
  kind: "kb" | "reference";
  /** KB 항목 id · 자료 대목 id. */
  id: string;
  /** KB = 주제 이름(회사 주제면 그 이름 · 아니면 주제 키) · 자료 = 자료 제목(지금 제목, 지워졌으면 기록 때 제목). */
  name: string;
  /** 자료 칩은 빈 글자. */
  topicKey: string;
  /** 자료 칩만 — 자료 id · 쪽(파일 PDF 만, 링크 · 쪽 없는 파일은 null). */
  sourceId: string | null;
  page: number | null;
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
  /** 승인 KB 답을 썼지만 같은 내용의 참고 자료 대목이 있었다(「자료와 다름」 표시 · KB 가 이김). */
  referenceConflict: boolean;
};

export function sourceLabelOf(origin: string | null): MessageSourceLabel | null {
  return (MESSAGE_SOURCE_LABELS as readonly string[]).includes(origin ?? "") ? (origin as MessageSourceLabel) : null;
}
