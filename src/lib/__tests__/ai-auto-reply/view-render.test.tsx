import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionProvider } from "@/components/providers/session-provider";
import { BuildingPanel, TimePanel } from "@/components/admin/ai-auto-reply/auto-reply-panels";
import { BuildingsView, ConditionsView, StartScreen, TopicsView } from "@/components/admin/ai-auto-reply/auto-reply-sections";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import type { AutoReplyTopic, AutoReplyView } from "@/lib/ai/auto-reply-types";
import { locales } from "@/lib/i18n";

const copy = aiAutoReplyDictionary.ko;
const noop = () => {};
const NOW = new Date("2026-12-25T03:00:00Z");
// 공용 드롭다운이 세션(표시 언어)을 읽는다.
const conditions = (node: ReactNode) => renderToStaticMarkup(<SessionProvider initialSession={null}>{node}</SessionProvider>);

function topic(patch: Partial<AutoReplyTopic>): AutoReplyTopic {
  return { key: "wifi", name: "와이파이", companyRule: false, state: "ready", mode: "auto", samples: 41, excluded: 0, matchPct: 97, reaskPct: 2, answeredBuildings: "all", stopped: null, ...patch };
}

function view(patch: Partial<AutoReplyView> = {}): AutoReplyView {
  return {
    canManage: true,
    canPause: true,
    aiOn: true,
    sendingOn: true,
    autoSendAgreed: true,
    startedAt: "2027-02-01T00:00:00Z",
    pausedAt: null,
    timezone: "Asia/Tokyo",
    conditions: { schedule: { mode: "always" }, waitMinutes: 15, channels: ["airbnb", "booking"], stages: ["inquiry", "staying"] },
    handoffWords: ["경찰", "소송"],
    thresholds: { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 },
    disclosure: "AI가 먼저 안내해 드려요.",
    topics: [
      topic({}),
      topic({ key: "checkin", name: "체크인 방법", mode: "confirm", answeredBuildings: ["b1"] }),
      topic({ key: "trash", name: "쓰레기", state: "collecting", mode: "draft", samples: 26, matchPct: 90 }),
      topic({ key: "luggage", name: "짐 보관", state: "no_answer", mode: "off", samples: 0, matchPct: null, reaskPct: null, answeredBuildings: [] }),
      topic({ key: "refund", name: "환불", state: "staff_only", mode: "off" }),
    ],
    buildings: [
      { id: "b1", name: "하늘 1호점", enabled: true, excludedTopics: ["wifi"], schedule: null, waitMinutes: null, channels: ["airbnb"], stages: null },
      { id: "b2", name: "하늘 2호점", enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null },
      { id: "b3", name: "바다 별관", enabled: false, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null },
    ],
    today: { answered: 14, handedOff: 5 },
    ...patch,
  };
}

describe("비교 보기 들어가기", () => {
  const html = (topics: AutoReplyTopic[], locale: "ko" | "ja" | "en" = "ko") =>
    renderToStaticMarkup(<TopicsView view={view({ topics })} copy={aiAutoReplyDictionary[locale]} locale={locale} now={NOW} canFix editable onMode={noop} onCompare={noop} onOpenStaff={noop} />);

  it("비교한 적이 있는 주제에만 — 주소가 있는 링크이고 주제 이름까지 읽힌다", () => {
    const shown = html([topic({})]);
    expect(shown).toContain('href="/admin/ai-replies/auto?topic=wifi"');
    expect(shown).toContain('비교 보기<span class="gm-sr-only"> 와이파이</span>');
    expect(html([topic({ state: "collecting", mode: "draft", samples: 0, matchPct: null, reaskPct: null })])).not.toContain("비교 보기");
  });
  it("모든 언어에 있다", () => {
    expect(html([topic({})], "ja")).toContain("比較を見る");
    expect(html([topic({})], "en")).toContain("View comparisons");
  });
});

describe("처음 시작 화면", () => {
  it("세 가지 선택이 진짜 라디오이고 추천이 먼저 골라져 있다", () => {
    const html = renderToStaticMarkup(<StartScreen copy={copy} aiOn canManage supportMode={false} starting={false} onStart={noop} />);
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).toContain('role="radiogroup"');
    expect(html).toMatch(/<input[^>]*checked=""[^>]*\/><span class="ar-radio__text"><strong>직원 답변이 늦을 때<em>추천<\/em>/);
    expect(html).toContain("시작하기");
    expect(html).not.toContain("disabled");
  });

  it("AI 가 꺼져 있으면 이유와 켜는 곳 링크를 보여 주고 시작을 막는다", () => {
    const html = renderToStaticMarkup(<StartScreen copy={copy} aiOn={false} canManage supportMode={false} starting={false} onStart={noop} />);
    expect(html).toContain(copy.start.aiOff);
    expect(html).toContain('href="/admin/settings/ai"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>시작하기/);
  });

  it("설정 권한이 없으면 보기만", () => {
    const html = renderToStaticMarkup(<StartScreen copy={copy} aiOn canManage={false} supportMode={false} starting={false} onStart={noop} />);
    expect(html).toContain(copy.start.readOnly);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>시작하기/);
  });
});

describe("주제 보기", () => {
  const html = renderToStaticMarkup(<TopicsView view={view()} copy={copy} locale="ko" now={NOW} canFix editable onMode={noop} onCompare={noop} onOpenStaff={noop} />);

  it("묶음마다 실제 개수와 실제 숫자만 보여 준다", () => {
    expect(html).toContain("자동 발송할 수 있는 주제 <span>2</span>");
    expect(html).toContain("직원 답변과 97% 같았어요");
    expect(html).toContain("30번 중 26번 비교");
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuemax="30"[^>]*aria-valuenow="26"/);
    expect(html).toContain("답변 등록");
    expect(html).toContain("환불");
  });

  it("방식 버튼에 주제 이름과 지금 방식이 이름으로 붙는다", () => {
    expect(html).toContain('aria-label="와이파이 응답 방식: 자동 발송"');
    expect(html).toContain('aria-label="쓰레기 응답 방식: 초안만"');
  });

  it("보기만이면 방식 버튼이 잠기고 주제 추가가 없다", () => {
    const readOnly = renderToStaticMarkup(<TopicsView view={view()} copy={copy} locale="ko" now={NOW} canFix editable={false} onMode={noop} onCompare={noop} onOpenStaff={noop} />);
    expect(readOnly).not.toContain(copy.topics.editStaff);
    expect(readOnly.match(/class="dd__btn"[^>]*disabled=""/g)).toHaveLength(3);
  });

  it("비교가 없는 주제는 % 문구를 지어내지 않는다", () => {
    const none = renderToStaticMarkup(<TopicsView view={view({ topics: [topic({ matchPct: null, samples: 0 })] })} copy={copy} locale="ko" now={NOW} canFix editable onMode={noop} onCompare={noop} onOpenStaff={noop} />);
    expect(none).not.toContain("같았어요");
  });
});

describe("자동 발송이 멈춘 주제", () => {
  const stopped = { at: "2026-12-25T01:00:00Z", reason: "low_match" } as const;
  const render = (patch: Partial<AutoReplyTopic>, canFix = true) =>
    renderToStaticMarkup(
      <TopicsView view={view({ topics: [topic({ mode: "confirm", stopped, ...patch })] })} copy={copy} locale="ko" now={NOW} canFix={canFix} editable onMode={noop} onCompare={noop} onOpenStaff={noop} />,
    );

  it("준비 중이든 자동 발송할 수 있는 주제든 이유와 「답변 고치기」가 보인다", () => {
    for (const state of ["low_match", "collecting", "ready"] as const) {
      const html = render({ state, matchPct: 78 });
      expect(html).toContain("직원 답변과 다른 답이 22%로 늘어 오늘 자동 발송을 멈췄어요");
      expect(html).toMatch(/<a class="ar-link ar-fix" href="\/admin\/ai-replies">답변 고치기<span class="gm-sr-only"> 와이파이<\/span><\/a>/);
    }
  });

  it("답변을 고칠 수 없는 사람에게는 이유만", () => {
    const html = render({ state: "low_match", matchPct: 78 }, false);
    expect(html).toContain("자동 발송을 멈췄어요");
    expect(html).not.toContain("답변 고치기");
  });

  it("다시 자동 발송이면 평소 문구", () => {
    const html = render({ mode: "auto" });
    expect(html).not.toContain("멈췄어요");
    expect(html).toContain("직원 답변과 97% 같았어요");
  });
});

describe("건물별 보기", () => {
  const html = renderToStaticMarkup(<BuildingsView view={view()} copy={copy} editable selectedId="b1" onPatch={noop} onOpen={noop} />);

  it("주제 열은 확인 후 발송 · 자동 발송 주제만", () => {
    expect(html).toContain(">와이파이</th>");
    expect(html).toContain(">체크인 방법</th>");
    expect(html).not.toContain(">쓰레기</th>");
    expect(html).toContain("--ar-topics:2");
  });

  it("스위치 · 체크에 건물과 주제 이름이 붙는다", () => {
    expect(html).toContain('role="switch" aria-checked="true" aria-label="하늘 1호점 자동 응답"');
    expect(html).toContain('role="switch" aria-checked="false" aria-label="바다 별관 자동 응답"');
    expect(html).toMatch(/<input type="checkbox" class="ar-check" aria-label="하늘 1호점 와이파이"\/>/);
    expect(html).toMatch(/<input type="checkbox" class="ar-check" aria-label="하늘 2호점 와이파이" checked=""\/>/);
  });

  it("답변 없는 칸은 「답변 없음」, 꺼진 건물은 빈칸", () => {
    // 체크인 방법은 b1 에만 답변이 있다 → b2 한 칸만 「답변 없음」.
    expect(html.match(/답변 없음/g)).toHaveLength(1);
    expect(html).toMatch(/data-off="true"[^>]*>.*바다 별관/);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
  });

  it("회사 기본과 건물만의 값을 구분하고, 고른 줄을 표시한다", () => {
    expect(html).toContain('<td class="ar-table__channel" data-own="true">Airbnb</td>');
    expect(html).toContain('<td class="ar-table__channel">회사 기본</td>');
    expect(html).toMatch(/<tr data-selected="true"[^>]*aria-label="하늘 1호점 설정 열기"/);
  });

  it("보낼 주제가 없으면 안내 문구", () => {
    const none = renderToStaticMarkup(
      <BuildingsView view={view({ topics: [topic({ mode: "draft" })] })} copy={copy} editable selectedId={null} onPatch={noop} onOpen={noop} />,
    );
    expect(none).toContain(copy.buildings.noTopics);
    expect(none).not.toContain('type="checkbox"');
  });
});

describe("운영 조건 보기", () => {
  it("넘길 단어는 진짜 입력칸 + 단어마다 삭제 버튼, 끌 수 없는 규칙 안내가 있다", () => {
    const html = conditions(<ConditionsView view={view()} copy={copy} editable timePanelOpen={false} onConditions={noop} onWords={noop} onOpenTime={noop} />);
    expect(html).toMatch(/<label class="gm-sr-only" for="[^"]+">직원에게 바로 넘길 단어 추가<\/label><input/);
    expect(html).toContain('aria-label="경찰 삭제"');
    expect(html).toContain('aria-label="소송 삭제"');
    expect(html).toContain("환불, 안전, 의료 문의는 단어를 넣지 않아도 항상 직원에게 넘겨요.");
    expect(html).toContain("AI가 먼저 안내해 드려요.");
    expect(html).toContain('href="/admin/ai/setup?step=2"');
    expect(html).toContain('aria-label="AI가 답하는 시간: 항상"');
  });

  it("보기만이면 입력칸 · 삭제 · 문구 수정이 없다", () => {
    const html = conditions(<ConditionsView view={view()} copy={copy} editable={false} timePanelOpen={false} onConditions={noop} onWords={noop} onOpenTime={noop} />);
    expect(html).not.toContain("ar-tags__input");
    expect(html).not.toContain("삭제");
    expect(html).not.toContain(copy.conditions.disclosureEdit);
    expect(html).toContain("경찰");
  });

  it("채널 · 예약 단계를 모두 끄면 나가지 않는다고 알린다", () => {
    const base = view();
    const render = (patch: Partial<AutoReplyView["conditions"]>) =>
      conditions(
        <ConditionsView view={view({ conditions: { ...base.conditions, ...patch } })} copy={copy} editable timePanelOpen={false} onConditions={noop} onWords={noop} onOpenTime={noop} />,
      );
    expect(render({})).not.toContain(copy.conditions.noChannels);
    expect(render({ channels: [] })).toContain(copy.conditions.noChannels);
    expect(render({ stages: [] })).toContain(copy.conditions.noStages);
  });

  it("세 언어 모두 그려진다", () => {
    for (const locale of locales) {
      const c = aiAutoReplyDictionary[locale];
      const html = conditions(<ConditionsView view={view()} copy={c} editable timePanelOpen={false} onConditions={noop} onWords={noop} onOpenTime={noop} />);
      expect(html).toContain(c.conditions.wordsFixed.replace(/'/g, "&#x27;"));
      expect(html).not.toMatch(/\{\w+\}/);
    }
  });
});

describe("건물 패널", () => {
  const panel = (v: AutoReplyView, editable: boolean, id = "b1") =>
    conditions(
      <BuildingPanel building={v.buildings.find((b) => b.id === id)!} topics={v.topics} company={v.conditions} copy={copy} editable={editable} onSave={noop} onClose={noop} />,
    );

  it("보기만 권한도 시간 · 채널 · 예약 단계를 펼쳐 볼 수 있다(저장은 없다)", () => {
    const html = panel(view(), false);
    const values = html.match(/<button[^>]*class="ar-own__val"[^>]*>/g) ?? [];
    expect(values).toHaveLength(3);
    for (const button of values) expect(button).not.toContain("disabled");
    expect(html).toContain('aria-label="채널: Airbnb"');
    expect(html).not.toContain(copy.panel.save);
  });

  it("고친 것이 없으면 저장이 잠겨 있다", () => {
    expect(panel(view(), true)).toMatch(/<button[^>]*class="gm-btn gm-btn--primary"[^>]*disabled=""[^>]*>저장</);
  });

  it("채널이나 예약 단계가 모두 꺼진 건물에는 나가지 않는다고 알린다", () => {
    const v = view();
    const off = view({ buildings: [{ ...v.buildings[0], channels: [] }], conditions: { ...v.conditions, stages: [] } });
    const html = panel(off, true);
    expect(html).toContain(copy.panel.noChannels);
    expect(html).toContain(copy.panel.noStages);
    expect(panel(v, true)).not.toContain(copy.panel.noChannels);
  });

  it("패널 이름은 사전의 이음 글자로 만든다", () => {
    expect(panel(view(), true)).toContain('aria-label="건물별 자동 응답 · 하늘 1호점"');
    const ja = aiAutoReplyDictionary.ja;
    const html = conditions(<TimePanel schedule={{ mode: "always" }} timezone="Asia/Tokyo" locale="ja" copy={ja} editable onSave={noop} onClose={noop} />);
    expect(html).toContain(`aria-label="${ja.timePanel.kicker}・${ja.timePanel.title}"`);
  });
});
