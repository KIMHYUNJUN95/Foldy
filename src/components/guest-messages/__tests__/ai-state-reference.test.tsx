import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const getEvidenceText = vi.fn();
vi.mock("@/actions/guest-conversation-ai", () => ({
  getConversationAiView: vi.fn(),
  getEvidenceText: (...args: unknown[]) => getEvidenceText(...args),
  pauseConversationAi: vi.fn(),
  resumeConversationAi: vi.fn(),
}));

import { EvidenceView, SourceChipsRow } from "@/components/guest-messages/ai-state";
import type { EvidenceChip } from "@/lib/ai/provenance-types";
import { getDictionary } from "@/lib/i18n";

const refChip = (over: Partial<EvidenceChip> = {}): EvidenceChip => ({
  kind: "reference",
  id: "chunk-1",
  name: "하우스 안내서",
  topicKey: "",
  sourceId: "11111111-2222-4333-8444-555555555555",
  page: 3,
  scope: "org",
  buildingId: null,
  roomId: null,
  deleted: false,
  ...over,
});

describe("참고 자료 근거 칩 열기(E2)", () => {
  it.each(["ko", "ja", "en"] as const)("%s — 자료 이름 · 쪽만, 대목 원문은 읽지 않는다", (locale) => {
    const copy = getDictionary(locale).guestMessages.aiState;
    const html = renderToStaticMarkup(<EvidenceView open={{ chip: refChip(), sentTexts: ["x"] }} copy={copy} />).replaceAll("&#x27;", "'");
    expect(html).toContain("하우스 안내서");
    expect(html).toContain(copy.refEvidenceNote);
    expect(html).toContain(copy.refEvidenceLocked);
    expect(html).not.toContain("<a");
    expect(getEvidenceText).not.toHaveBeenCalled();
  });
  it("PC 는 지식베이스 참고 자료로 가는 링크(그 자료 id)", () => {
    const copy = getDictionary("ko").guestMessages.aiState;
    const html = renderToStaticMarkup(
      <EvidenceView open={{ chip: refChip(), sentTexts: [] }} copy={copy} referenceHref={(id) => `/admin/ai-replies?view=reference&source=${id}`} />,
    );
    expect(html).toContain('href="/admin/ai-replies?view=reference&amp;source=11111111-2222-4333-8444-555555555555"');
    expect(html).toContain(copy.refEvidenceOpen);
  });
  it("지워진 자료는 링크 대신 안내", () => {
    const copy = getDictionary("ko").guestMessages.aiState;
    const html = renderToStaticMarkup(
      <EvidenceView open={{ chip: refChip({ deleted: true }), sentTexts: [] }} copy={copy} referenceHref={() => "/x"} />,
    );
    expect(html).toContain(copy.evidenceDeleted);
    expect(html).not.toContain("<a");
  });
});

describe("「자료와 다름」 표시", () => {
  const copy = getDictionary("ko").guestMessages.aiState;
  it("AI 답 줄에만, 칩이 없어도 보인다", () => {
    const html = renderToStaticMarkup(<SourceChipsRow line={{ kind: "ai_draft", name: null, chips: [] }} copy={copy} referenceConflict />);
    expect(html).toContain(copy.referenceConflict);
    expect(html).toContain(copy.referenceConflictHint);
  });
  it("직원 답 · 충돌 없음이면 그리지 않는다", () => {
    expect(renderToStaticMarkup(<SourceChipsRow line={{ kind: "staff", name: "민지" }} copy={copy} referenceConflict />)).toBe("");
    expect(renderToStaticMarkup(<SourceChipsRow line={{ kind: "ai_auto", chips: [] }} copy={copy} />)).toBe("");
  });
});
