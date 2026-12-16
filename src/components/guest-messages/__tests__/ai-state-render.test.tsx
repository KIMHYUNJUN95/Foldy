import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/actions/guest-conversation-ai", () => ({
  getConversationAiView: vi.fn(),
  getEvidenceText: vi.fn(),
  pauseConversationAi: vi.fn(),
  resumeConversationAi: vi.fn(),
}));

import { AiMenuBody, AiStatusLine, AiToggle, EvidenceChips, SourceChipsRow, SourceFoot, type ConversationAi } from "@/components/guest-messages/ai-state";
import type { SourceLine } from "@/components/guest-messages/ai-state-model";
import type { ConversationAiView } from "@/lib/ai/conversation-ai-view";
import type { EvidenceChip } from "@/lib/ai/provenance-types";
import { getDictionary, type Locale } from "@/lib/i18n";

const copy = getDictionary("ko").guestMessages.aiState;
const chip = (id: string, name: string, deleted = false): EvidenceChip => ({ kind: "kb", sourceId: null, page: null, id, name, topicKey: id, scope: "org", buildingId: null, roomId: null, deleted });

function aiOf(view: Partial<ConversationAiView> | null): ConversationAi {
  const full: ConversationAiView | null = view
    ? { paused: false, pausedByName: null, canToggle: false, supportView: false, kbEmpty: false, humanActive: null, handoff: null, provenance: [], ...view }
    : null;
  return { view: full, provenance: new Map(), pending: false, pause: vi.fn(), resume: vi.fn() };
}

describe("근거 칩", () => {
  it("이름마다 하나 · 누를 수 있으면 버튼 · 지운 항목은 표시", () => {
    const html = renderToStaticMarkup(<EvidenceChips chips={[chip("a", "체크인 시간"), chip("b", "주차", true)]} copy={copy} onOpen={() => {}} />);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toContain("체크인 시간");
    expect(html).toContain('data-deleted=""');
    expect(html).toContain(`aria-label="${copy.evidenceAria}"`);
  });
  it.each(["ko", "ja", "en"] as const)("%s — 주제 키는 그대로 보이지 않는다(회사 이름 › 기본 이름 › 「참고 자료」)", (locale: Locale) => {
    const c = getDictionary(locale).guestMessages.aiState;
    const raw = (topicKey: string): EvidenceChip => ({ ...chip("x-" + topicKey, topicKey), topicKey });
    const html = renderToStaticMarkup(
      <EvidenceChips chips={[raw("checkin_time"), raw("pet_policy"), raw("old_topic"), { ...raw("parking"), name: "우리 주차장" }]} copy={c} />,
    );
    for (const key of ["checkin_time", "pet_policy", "old_topic"]) expect(html).not.toContain(`>${key}<`);
    expect(html).toContain(c.topics.checkin_time);
    expect(html).toContain(c.topics.pet_policy);
    expect(html).toContain(c.topicFallback);
    expect(html).toContain("우리 주차장");
  });
  it("칩이 없으면 아무것도 그리지 않는다", () => {
    expect(renderToStaticMarkup(<EvidenceChips chips={[]} copy={copy} />)).toBe("");
  });
});

describe("출처 글 — 색 배지 없이 글만", () => {
  it("AI 초안 고쳐 보냄 + 이름 — 칩은 출처 줄이 아니라 아래 자기 줄(좁은 폰에서 잘리지 않게)", () => {
    const line: SourceLine = { kind: "ai_draft", name: "민지", chips: [chip("a", "체크인 시간")] };
    const html = renderToStaticMarkup(<SourceFoot line={line} copy={copy} autoLabel="자동 안내" />);
    expect(html).toContain("민지");
    expect(html).toContain(copy.srcAiDraft);
    expect(html).not.toContain("체크인 시간");
    expect(renderToStaticMarkup(<SourceChipsRow line={line} copy={copy} />)).toContain("체크인 시간");
    expect(renderToStaticMarkup(<SourceChipsRow line={{ kind: "staff", name: "민지" }} copy={copy} />)).toBe("");
  });
  it("자동 안내", () => {
    expect(renderToStaticMarkup(<SourceFoot line={{ kind: "auto" }} copy={copy} autoLabel="자동 안내" />)).toBe("<span>자동 안내</span>");
  });
});

describe("「AI 켜짐 ▾」 · 상태 줄 — 권한에 따라", () => {
  it("메뉴 아래 안내 — 바꿀 수 있음 · 권한 없음 · 지원 보기(답장 권한이 있어도 못 바꿈)", () => {
    const note = (view: Partial<ConversationAiView>) => renderToStaticMarkup(<AiMenuBody ai={aiOf(view)} copy={copy} onDone={() => {}} />);
    expect(note({ canToggle: true })).toContain(copy.whoCan);
    expect(note({ canToggle: false })).toContain(copy.viewOnly);
    const support = note({ canToggle: false, supportView: true });
    expect(support).toContain(copy.supportViewOnly);
    expect(support).not.toContain(copy.viewOnly);
  });
  it("상태를 아직 모르면 그리지 않는다(깜빡임 없음)", () => {
    expect(renderToStaticMarkup(<AiToggle ai={aiOf(null)} copy={copy} variant="pc" />)).toBe("");
  });
  it("켜짐 · 꺼짐 글", () => {
    expect(renderToStaticMarkup(<AiToggle ai={aiOf({})} copy={copy} variant="pc" />)).toContain(copy.on);
    expect(renderToStaticMarkup(<AiToggle ai={aiOf({ paused: true })} copy={copy} variant="phone" />)).toContain(copy.off);
  });
  it("꺼짐 줄의 「다시 켜기」는 바꿀 수 있는 사람(손님 답장 권한)에게만", () => {
    const href = (id: string) => `/admin/handoffs?handoff=${id}`;
    const manager = renderToStaticMarkup(<AiStatusLine ai={aiOf({ paused: true, canToggle: true })} copy={copy} handoffHref={href} />);
    const staff = renderToStaticMarkup(<AiStatusLine ai={aiOf({ paused: true, canToggle: false })} copy={copy} handoffHref={href} />);
    expect(manager).toContain(copy.pausedLine);
    expect(manager).toContain(copy.resume);
    expect(staff).toContain(copy.pausedLine);
    expect(staff).not.toContain(copy.resume);
  });
  it("근거 없어 넘김 → 넘긴 일 링크 · 직원 답장 중 → 이름", () => {
    const href = (id: string) => `/mobile/handoffs/${id}`;
    const handed = renderToStaticMarkup(
      <AiStatusLine ai={aiOf({ handoff: { id: "h1", reasonCode: "no_evidence" } })} copy={copy} handoffHref={href} />,
    );
    expect(handed).toContain('href="/mobile/handoffs/h1"');
    const human = renderToStaticMarkup(<AiStatusLine ai={aiOf({ humanActive: { name: "민지" } })} copy={copy} handoffHref={href} />);
    expect(human).toContain("민지 님이 답장을 쓰고 있어요");
  });
});
