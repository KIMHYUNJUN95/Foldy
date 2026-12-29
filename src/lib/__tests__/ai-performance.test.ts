/** AI 응대 관리 › 성과(51e) — 칸 나누기 · 주 · 기간 · 점수 · 표기 · 권한 · 문구. */
import { readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const session = vi.hoisted(() => ({ current: null as unknown, load: vi.fn() }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => session.current,
  hasOrganizationContext: (value: { organization?: { id?: string } } | null) => Boolean(value?.organization?.id),
}));
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: async () => ({ timezone: "America/New_York" }) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/ai/performance-server", async (original) => ({ ...(await original<object>()), loadPerformance: session.load }));

import { exportAiPerformanceReport, exportAiPerformanceWorkbook } from "@/actions/ai-performance";
import { NeverStarted, PerformanceConsole } from "@/components/admin/ai-performance/performance-console";
import { CHART_BASE, chartX, chartY, labelBaseline, textWidth } from "@/components/admin/ai-performance/reply-time-chart";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { aiPerformanceDictionary } from "@/lib/ai-performance-i18n";
import { durationText, performanceHref, shortDate } from "@/lib/ai/performance-format";
import {
  PERFORMANCE_PARTS,
  REASON_PART,
  countOutcomes,
  defaultPeriod,
  finishedWeeks,
  partOf,
  percentOf,
  periodBounds,
  readPeriod,
  replyWeeks,
  startPosition,
  summarizeMatch,
  topicPercents,
  weekBounds,
  type OutcomeGroup,
  type PerformanceView,
} from "@/lib/ai/performance-model";
import { readFacts, readOutcomes, sendingState } from "@/lib/ai/performance-server";
import type { AutoReplyView } from "@/lib/ai/auto-reply-types";
import { getDictionary, locales } from "@/lib/i18n";

const row = (patch: Partial<OutcomeGroup>): OutcomeGroup => ({ status: "skipped", byStaff: false, hasBody: false, topicKey: null, reasons: [], n: 1, ...patch });

describe("칸 나누기", () => {
  it("차례: 자동으로 보냄 › 본문 있음 › 직원 › 답하지 못함 › 주제 없음 › 그 밖", () => {
    expect(partOf(row({ status: "sent", hasBody: true, topicKey: "wifi" }))).toBe("auto");
    // 직원이 확인해 보낸 답 · 「지금 보내기」를 누른 답은 자동이 아니다
    expect(partOf(row({ status: "sent", byStaff: true, hasBody: true, topicKey: "wifi" }))).toBe("prepared");
    expect(partOf(row({ status: "confirmed", hasBody: true, topicKey: "wifi" }))).toBe("prepared");
    expect(partOf(row({ status: "shadow", hasBody: true, reasons: ["forbidden.refund"] }))).toBe("prepared");
    expect(partOf(row({ reasons: ["topic_unknown", "forbidden.complaint"] }))).toBe("staff");
    expect(partOf(row({ reasons: ["forbidden.some_new_topic"] }))).toBe("staff");
    expect(partOf(row({ topicKey: "wifi", reasons: ["no_answer"] }))).toBe("nokb");
    // 답이 아예 없는 주제 — topic_unknown 과 함께 주제가 적힌다(「답변 필요」와 같은 글)
    expect(partOf(row({ topicKey: "luggage", reasons: ["topic_unknown", "no_evidence"] }))).toBe("nokb");
    expect(partOf(row({ reasons: ["topic_unknown", "no_evidence"] }))).toBe("unknown");
    expect(partOf(row({ status: "gave_up", reasons: ["failed"] }))).toBe("other");
  });

  it("모르는 이유 · 이유 없음 · 물려받은 이름은 그 밖 — 사라지지 않는다", () => {
    for (const reasons of [["brand_new_reason"], [], ["constructor"]]) expect(partOf(row({ reasons }))).toBe("other");
  });

  it("합계 = 칸의 합, 주제별 표의 합 = 자동 + 만든 답 + 답하지 못함", () => {
    const statuses = ["sent", "confirmed", "confirm", "shadow", "cancelled", "handed_off", "skipped", "gave_up"];
    const reasons = [...Object.keys(REASON_PART), "forbidden.refund", "unheard_of"];
    const groups = statuses.flatMap((status, a) =>
      reasons.flatMap((reason, b) => [true, false].flatMap((hasBody) => [null, "wifi", "parking"].map((topicKey, c) => row({ status, hasBody, topicKey, reasons: [reason], n: 1 + ((a + b + c) % 5) })))),
    );
    const { total, parts, topics } = countOutcomes(groups);
    expect(total).toBe(groups.reduce((sum, group) => sum + group.n, 0));
    expect(PERFORMANCE_PARTS.reduce((sum, part) => sum + parts[part], 0)).toBe(total);
    expect(topics.reduce((sum, topic) => sum + topic.made, 0)).toBe(parts.auto + parts.prepared);
    expect(topics.reduce((sum, topic) => sum + topic.unanswered, 0)).toBe(parts.nokb);
    expect(topics.map((topic) => topic.key)).toContain(null);
    const sizes = topics.map((topic) => topic.made + topic.unanswered);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it("DB 함수가 이유로 남기는 말은 모두 표에 있다", () => {
    const dir = "supabase/migrations";
    const latest = (name: string) => {
      const sql = readdirSync(dir).sort().reverse().map((file) => readFileSync(`${dir}/${file}`, "utf8")).find((each) => new RegExp(`create (?:or replace )?function public\\.${name}\\(`).test(each));
      const from = sql!.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`));
      const start = sql!.indexOf("$$", from) + 2;
      return sql!.slice(start, sql!.indexOf("$$", start));
    };
    const answers = new Set(["ok", "not_found", "already_done", "not_due"]);
    const found = ["ai_auto_reply_enqueue", "ai_auto_reply_drop_stale"].flatMap((name) => [...latest(name).matchAll(/(?::= |select )'([a-z_]+)'/g)].map((match) => match[1])).filter((code) => !answers.has(code));
    expect(found.length).toBeGreaterThan(3);
    expect(found.filter((code) => !(code in REASON_PART))).toEqual([]);
  });

  it("직원이 누른 답은 상태와 상관없이 직원 확인으로 센다", () => {
    const { parts, reviewed } = countOutcomes([row({ status: "sent", hasBody: true, n: 4 }), row({ status: "sent", byStaff: true, hasBody: true, n: 2 }), row({ status: "confirmed", byStaff: true, hasBody: true })]);
    expect([parts.auto, parts.prepared, reviewed]).toEqual([4, 3, 3]);
  });

  it("0건이면 0%", () => {
    expect(percentOf(0, 0)).toBe(0);
    expect(percentOf(48, 564)).toBe(9);
  });
});

describe("기간", () => {
  const now = new Date("2026-12-30T03:00:00Z"); // 뉴욕 12/29 22:00 · 도쿄 12/30 12:00

  it("기본은 회사 시간대의 오늘까지 7일", () => {
    expect(defaultPeriod("America/New_York", now)).toEqual({ from: "2026-12-23", to: "2026-12-29" });
    expect(defaultPeriod("Asia/Tokyo", now)).toEqual({ from: "2026-12-24", to: "2026-12-30" });
  });

  it("잘못된 값은 받지 않는다", () => {
    const read = (from: unknown, to: unknown) => readPeriod(from, to, "Asia/Tokyo", now);
    expect(read("2026-12-01", "2026-12-30")).toEqual({ from: "2026-12-01", to: "2026-12-30" });
    expect(read("2026-10-02", "2026-12-30")).not.toBeNull(); // 90일
    expect(read("2026-10-01", "2026-12-30")).toBeNull(); // 91일
    for (const [from, to] of [["2026-12-30", "2026-12-01"], ["2026-02-30", "2026-03-02"], ["2026-13-01", "2026-13-02"], ["x", "2026-12-30"], [undefined, undefined], [["2026-12-01"], "2026-12-02"], ["2026-12-31", "2026-12-31"], ["0000-01-01", "0000-01-02"]]) {
      expect(read(from, to)).toBeNull();
    }
  });

  it("서머타임이 바뀌는 날도 그 회사의 하루 전체", () => {
    // 뉴욕 2026-03-08 은 23시간, 2026-11-01 은 25시간
    const hours = (day: string) => {
      const bounds = periodBounds({ from: day, to: day }, "America/New_York");
      return (Date.parse(bounds.to) - Date.parse(bounds.from)) / 3_600_000;
    };
    expect([hours("2026-03-08"), hours("2026-11-01"), hours("2026-12-01")]).toEqual([23, 25, 24]);
  });
});

describe("첫 답변 시간의 주", () => {
  const at = (iso: string) => new Date(iso);

  it("오늘이 든 주는 끝나지 않아 뺀다 — 월요일이 되면 들어온다", () => {
    const period = { from: "2026-12-21", to: "2026-12-30" };
    expect(finishedWeeks(period, "Asia/Tokyo", at("2026-12-27T14:59:00Z"))).toEqual(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(finishedWeeks(period, "Asia/Tokyo", at("2026-12-27T15:00:00Z")).at(-1)).toBe("2026-12-21");
    // 같은 순간, 뉴욕은 아직 일요일
    expect(finishedWeeks(period, "America/New_York", at("2026-12-27T15:00:00Z")).at(-1)).toBe("2026-12-14");
  });

  it("지난 기간이면 그 끝 날짜까지 끝난 주 — 일요일이면 그 주도", () => {
    const now = at("2026-12-30T03:00:00Z");
    expect(finishedWeeks({ from: "2026-12-01", to: "2026-12-13" }, "Asia/Tokyo", now).at(-1)).toBe("2026-12-07");
    expect(finishedWeeks({ from: "2026-12-01", to: "2026-12-12" }, "Asia/Tokyo", now).at(-1)).toBe("2026-11-30");
  });

  it("경계는 회사 시간대의 월요일 0시 — 서머타임이 낀 주는 167시간", () => {
    const weeks = finishedWeeks({ from: "2026-03-01", to: "2026-03-22" }, "America/New_York", at("2026-04-10T00:00:00Z"));
    const bounds = weekBounds(weeks, "America/New_York").map((value) => Date.parse(value));
    expect(bounds).toHaveLength(6);
    expect(new Set(bounds.slice(1).map((value, i) => (value - bounds[i]) / 3_600_000))).toEqual(new Set([168, 167]));
  });

  it("답이 없는 주는 값이 없다", () => {
    const weeks = ["2026-12-07", "2026-12-14"];
    expect(replyWeeks(weeks, [{ weekNo: 2, minutes: 11.5, answers: 4 }])).toEqual([
      { monday: "2026-12-07", minutes: null, answers: 0 },
      { monday: "2026-12-14", minutes: 11.5, answers: 4 },
    ]);
  });

  it("자동 발송 시작은 5주 안일 때만, 회사 날짜로", () => {
    const weeks = ["2026-12-07", "2026-12-14"];
    expect(startPosition("2026-12-13T15:30:00Z", weeks, "Asia/Tokyo")).toBe(0.5); // 도쿄 12/14
    expect(startPosition("2026-12-06T14:59:00Z", weeks, "Asia/Tokyo")).toBeNull();
    expect(startPosition("2026-12-20T15:00:00Z", weeks, "Asia/Tokyo")).toBeNull();
    expect(startPosition(null, weeks, "Asia/Tokyo")).toBeNull();
  });

  it("시간 표기", () => {
    const t = aiPerformanceDictionary.ko.replyTime;
    expect([0.2, 11.5, 59.6, 65, 120].map((n) => durationText(n, t))).toEqual(["1분 미만", "12분", "1시간", "1시간 5분", "2시간"]);
    expect([shortDate("2026-11-23", "ko"), shortDate("2026-11-23", "en")]).toEqual(["11/23", "Nov 23"]);
  });
});

describe("직원 답변과 일치", () => {
  const thresholds = { minSamples: 40, minMatchPct: 85, maxReaskPct: 10 };
  it("회사 기준 횟수를 채운 주제가 있을 때만 %", () => {
    const few = summarizeMatch([{ samples: 39, same: 39, reask: 0, answered: 39 }], {}, thresholds);
    expect(few).toMatchObject({ samples: 39, matchPct: null, reaskPct: null });
    const enough = summarizeMatch([{ samples: 40, same: 37, reask: 1, answered: 50 }, { samples: 2, same: 0, reask: 0, answered: 2 }], {}, thresholds);
    expect(enough).toMatchObject({ samples: 42, same: 37, matchPct: 88, reaskPct: 2 });
    expect(topicPercents({ samples: 39, same: 39, reask: 0, answered: 39 }, thresholds).matchPct).toBeNull();
    expect(topicPercents(null, thresholds).matchPct).toBeNull();
  });
  it("다른 점은 많은 순, 모르는 코드는 기타에 합치고 기타는 맨 끝", () => {
    expect(summarizeMatch([], { time: 1, step: 2, other: 2, mystery: 3 }, thresholds).differences).toEqual([{ code: "step", n: 2 }, { code: "time", n: 1 }, { code: "other", n: 5 }]);
  });
});

describe("서버 응답 확인", () => {
  it("모양이 다르면 0 으로 보이지 않고 던진다", () => {
    expect(readOutcomes([{ status: "sent", by_staff: false, has_body: true, topic_key: null, reasons: [], n: 3 }])).toEqual([{ status: "sent", byStaff: false, hasBody: true, topicKey: null, reasons: [], n: 3 }]);
    for (const bad of [null, {}, [{ status: "sent" }], [{ status: "sent", by_staff: false, has_body: true, reasons: [], n: "x" }], [{ status: "sent", has_body: true, reasons: [], n: 1 }]]) expect(() => readOutcomes(bad)).toThrow();
    expect(() => readFacts({ differences: {}, has_rows: "yes" })).toThrow();
  });

  it("보낸 적이 있으면 「보낸 답변은 없어요」라고 하지 않는다", () => {
    const view = { startedAt: "x", pausedAt: null, aiOn: true, sendingOn: false, topics: [], buildings: [], conditions: { channels: [], stages: [] } } as unknown as AutoReplyView;
    expect(sendingState(view, { everAuto: false, reviewed: 0, staffSendOn: true })).toBe("comparing_never_sent");
    expect(sendingState(view, { everAuto: true, reviewed: 0, staffSendOn: true })).toBe("comparing");
    expect(sendingState(view, { everAuto: false, reviewed: 1, staffSendOn: true })).toBe("comparing");
    expect(sendingState({ ...view, pausedAt: "x" }, { everAuto: true, reviewed: 0, staffSendOn: true })).toBe("stopped");
    expect(sendingState({ ...view, aiOn: false }, { everAuto: false, reviewed: 0, staffSendOn: true })).toBe("stopped");
  });
});

describe("직원 확인 후 발송 상태", () => {
  const base = {
    startedAt: "x", pausedAt: null, aiOn: true, sendingOn: false,
    topics: [{ key: "wifi", mode: "confirm", state: "ready" }],
    buildings: [{ enabled: true, channels: null, stages: null }],
    conditions: { channels: ["airbnb"], stages: ["staying"] },
  } as unknown as AutoReplyView;
  const sent = { everAuto: false, reviewed: 0, staffSendOn: true };

  it("플랫폼 자동 발송 스위치가 꺼져 있어도 직원이 확인한 답은 나간다", () => {
    expect(sendingState(base, sent)).toBe("reviewing");
    // 자동 발송이 꺼진 자동 주제는 비교만 한다 — 확인 주제가 있으면 직원 확인
    expect(sendingState({ ...base, topics: [{ key: "a", mode: "auto", state: "ready" }, ...base.topics] } as AutoReplyView, sent)).toBe("reviewing");
  });

  it("직원 발송이 막혔거나 켠 건물이 없으면 직원 확인이 아니다", () => {
    expect(sendingState(base, { ...sent, staffSendOn: false })).toBe("comparing_never_sent");
    expect(sendingState({ ...base, buildings: [] }, sent)).toBe("comparing_never_sent");
  });
});

describe("그래프 숫자 자리", () => {
  const place = (minutes: Array<number | null>, index: number, startAt: number | null = null) => {
    const max = Math.max(1, ...minutes.map((n) => n ?? 0));
    const points = minutes.map((n, i) => ({ x: chartX(i, minutes.length), y: n === null ? null : chartY(n, max, startAt !== null) }));
    const half = textWidth(durationText(minutes[index]!, aiPerformanceDictionary.ko.replyTime)) / 2;
    const { x, y } = points[index] as { x: number; y: number };
    const baseline = labelBaseline(points, index, half);
    const box = { left: x - half, right: x + half, top: baseline - 10, bottom: baseline + 2 };
    // 이웃과 잇는 선이 글자 칸을 지나나
    const crosses = [index - 1, index + 1].some((near) => {
      const other = points[near];
      if (!other || other.y === null) return false;
      for (let t = 0; t <= 1; t += 0.005) {
        const px = x + (other.x - x) * t;
        const py = y + (other.y - y) * t;
        if (px > box.left && px < box.right && py > box.top && py < box.bottom) return true;
      }
      return false;
    });
    return { box, crosses, y };
  };

  it("가파르게 오르내려도 선 · 축과 겹치지 않는다", () => {
    const values = [1, 5, 22, 40, 95, 300, 700];
    for (const start of [null, 3.5]) {
      for (const a of values) for (const b of values) for (const c of [...values, null]) {
        const { box, crosses } = place([a, b, c, 10, 10], 1, start);
        expect([a, b, c, crosses]).toEqual([a, b, c, false]);
        expect(box.bottom).toBeLessThanOrEqual(CHART_BASE);
        expect(box.top).toBeGreaterThanOrEqual(start === null ? 0 : 18);
        expect(place([a, b, c, 10, 10], 0, start).crosses).toBe(false);
      }
    }
  });

  it("22분 → 1시간 35분이면 점 아래, 완만하면 점 위", () => {
    const steep = place([24, 22, 95, 30, 20], 1);
    expect(steep.box.top).toBeGreaterThan(steep.y);
    const flat = place([22, 24, 22, 31, 12], 1);
    expect(flat.box.bottom).toBeLessThan(flat.y);
  });
});

const VIEW: PerformanceView = {
  period: { from: "2026-12-23", to: "2026-12-29" },
  defaultPeriod: { from: "2026-12-23", to: "2026-12-29" },
  neverStarted: false,
  canStart: true,
  sending: "comparing_never_sent",
  autoTopics: 0,
  total: 20,
  parts: { auto: 0, prepared: 9, staff: 3, nokb: 2, unknown: 6, other: 0 },
  topics: Array.from({ length: 10 }, (_, i) => ({ key: i === 9 ? null : `t${i}`, name: i === 8 ? null : `주제${i}`, made: i === 9 ? 1 : 1, unanswered: i < 2 ? 1 : 0, comparisons: i, matchPct: null, reaskPct: null, mode: "draft" as const })).slice(0, 9),
  match: { samples: 8, same: 0, matchPct: null, reaskPct: null, differences: [{ code: "time", n: 8 }], minSamples: 40, compareTopicKey: null },
  weeks: ["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"].map((monday, i) => (i === 2 ? { monday, minutes: null, answers: 0 } : { monday, minutes: 10 + i, answers: 5 })),
  startAt: null,
};
const html = (view: PerformanceView, locale: "ko" | "ja" | "en" = "ko") =>
  renderToStaticMarkup(createElement(PerformanceConsole, { view, copy: aiPerformanceDictionary[locale], modes: aiAutoReplyDictionary[locale].modes, shared: getDictionary(locale).admin.shared, locale }));

describe("화면", () => {
  it("비교 중 — 만든 답 이름 · 회사 기준 횟수 · 끊긴 선 · 8줄 + 더 보기", () => {
    const shown = html(VIEW);
    expect(shown).toContain("고객 메시지 20건 중 9건에 AI가 답변을 만들었어요");
    expect(shown).toContain("1분 안에 이어서 보낸 메시지는 1건으로 세요");
    expect(shown).toContain("AI가 답변을 만듦");
    expect(shown).not.toContain("AI가 자동으로 답변");
    expect(shown).not.toContain("그 밖");
    expect(shown).toContain("주제마다 40회가 모이면");
    expect(shown).toContain("최근 90일");
    expect(shown.match(/<polyline/g)).toHaveLength(2);
    expect(shown.match(/<circle/g)).toHaveLength(4);
    expect(shown.match(/<th scope="row"/g)).toHaveLength(8);
    expect(shown).toContain("주제 1개 더 보기");
    expect(shown.match(/답변 보완/g)).toHaveLength(2);
    expect(shown).toContain("지식베이스 보기");
    expect(shown).toContain("주별 첫 답변 시간");
    expect(shown).not.toContain("최근 5주");
    expect(shown).toContain('href="/admin/ai-replies?view=gaps"');
    expect(shown).toContain("12월 7일 주 답변 없음");
  });

  it("자동 발송이 있는 기간 — 이름 · 열 · 시작 표시", () => {
    const shown = html({ ...VIEW, sending: "sending", autoTopics: 1, startAt: 3.5, total: 26, parts: { ...VIEW.parts, auto: 5, other: 1 }, match: { ...VIEW.match, samples: 50, same: 46, matchPct: 92, reaskPct: 4, compareTopicKey: "wifi" } });
    for (const text of ["고객 메시지 26건 중 5건에 AI가 자동으로 답했어요", "주제 1개에 자동으로 답하고 있어요", "AI가 만든 답변", "직원이 확인하거나 비교에만 쓴 답변", "그 밖", "자동 발송 시작", "집계 중", "초안만", "92%", 'href="/admin/ai-replies/auto?topic=wifi"']) expect(shown).toContain(text);
    expect(shown).not.toContain("비교 횟수");
  });

  it("기록이 없는 기간은 기간 고르기를 남기고, 처음 회사는 권한이 있을 때만 버튼", () => {
    const none = html({ ...VIEW, total: 0, parts: { auto: 0, prepared: 0, staff: 0, nokb: 0, unknown: 0, other: 0 }, topics: [] });
    expect(none).toContain("이 기간에는 AI가 확인한 고객 메시지가 없어요");
    expect(none).toContain("datepick");
    expect(none).not.toContain("<table");
    expect(html({ ...VIEW, neverStarted: true })).toContain("자동 응답 시작하기");
    expect(renderToStaticMarkup(createElement(NeverStarted, { copy: aiPerformanceDictionary.ko, canStart: false }))).not.toContain("자동 응답 시작하기");
  });

  it("「답변 필요」 보기에 나오지 않는 줄에는 「답변 보완」이 없다 — 지운 주제 · 주제 없음 · 항상 직원", () => {
    const topic = { ...VIEW.topics[0], unanswered: 3 };
    const count = (patch: Partial<(typeof VIEW.topics)[number]>) => html({ ...VIEW, topics: [{ ...topic, ...patch }] }).match(/답변 보완/g)?.length ?? 0;
    expect([count({}), count({ name: null, mode: null }), count({ key: null, name: null, mode: null }), count({ mode: "staff" })]).toEqual([1, 0, 0, 0]);
  });

  it("다시 물은 비율은 답한 사람을 말하지 않는다 — 비교 중에는 직원 답 뒤도 센다", () => {
    expect(aiPerformanceDictionary.ko.match.reask).not.toContain("AI");
    expect(aiPerformanceDictionary.ja.match.reask).not.toContain("AI");
    expect(aiPerformanceDictionary.en.match.reask).not.toContain("AI");
  });

  it("영어 단수", () => {
    expect(html({ ...VIEW, autoTopics: 1, sending: "sending" }, "en")).toContain("Show 1 more topic<");
  });
});

describe("내보내기", () => {
  const person = (capabilities: string[]) => ({ capabilities, organization: { id: "org-1", name: "Sample Stay" }, user: { preferredLanguage: "ko" }, supportMode: null });
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-30T03:00:00Z"), toFake: ["Date"] });
    session.load.mockReset().mockResolvedValue(VIEW);
  });
  const period = { from: "2026-12-23", to: "2026-12-29" };

  it("로그인 없음 · 보기 권한 없음은 forbidden — 읽지 않는다", async () => {
    for (const current of [null, person([]), person(["guest_messages.send"]), { ...person(["guest_messages.view"]), organization: {} }]) {
      session.current = current;
      expect(await exportAiPerformanceWorkbook(period)).toEqual({ ok: false, reason: "forbidden" });
      expect(await exportAiPerformanceReport(period)).toEqual({ ok: false, reason: "forbidden" });
    }
    expect(session.load).not.toHaveBeenCalled();
  });

  it("기간을 다시 검증한다", async () => {
    session.current = person(["guest_messages.view"]);
    for (const bad of [{ from: "2026-01-01", to: "2026-12-29" }, { from: "2026-12-30", to: "2026-12-30" }, null as never]) expect(await exportAiPerformanceReport(bad)).toEqual({ ok: false, reason: "error" });
    expect(session.load).not.toHaveBeenCalled();
  });

  it("Excel · PDF 가 같은 표 — 모든 주제와 회사 시간대의 만든 시각", async () => {
    session.current = person(["guest_messages.view"]);
    const xls = await exportAiPerformanceWorkbook(period);
    const pdf = await exportAiPerformanceReport(period);
    expect(xls).toMatchObject({ ok: true, filename: "AI성과_20261223_20261229.xlsx" });
    expect(pdf.ok && xls.ok && pdf.rowCount === xls.rowCount).toBe(true);
    if (!pdf.ok) throw new Error();
    for (const text of ["삭제된 주제 (t8)", "AI가 답변을 만듦", "22:00", "2026-11-23 – 2026-12-27 주별 첫 답변 시간"]) expect(pdf.html).toContain(text);
    expect(session.load.mock.calls[0][1]).toMatchObject({ organizationId: "org-1" });
  });

  it("없으면 empty, 읽기 실패는 error", async () => {
    session.current = person(["guest_messages.view"]);
    session.load.mockResolvedValueOnce({ ...VIEW, total: 0 });
    expect(await exportAiPerformanceWorkbook(period)).toEqual({ ok: false, reason: "empty" });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    session.load.mockRejectedValueOnce(new Error("x"));
    expect(await exportAiPerformanceWorkbook(period)).toEqual({ ok: false, reason: "error" });
    quiet.mockRestore();
  });
});

describe("다시 시도", () => {
  const now = new Date("2026-12-30T03:00:00Z");
  it("고른 기간이 맞으면 그대로, 아니면 기본 주소", () => {
    expect(performanceHref(readPeriod("2026-12-01", "2026-12-07", "UTC", now))).toBe("/admin/ai-replies/performance?from=2026-12-01&to=2026-12-07");
    expect(performanceHref(readPeriod("2026-12-07", "javascript:1", "UTC", now))).toBe("/admin/ai-replies/performance");
    expect(readFileSync("src/app/admin/ai-replies/performance/page.tsx", "utf8")).toContain("href={performanceHref(");
  });
});

describe("문구", () => {
  const leaves = (value: unknown, path = ""): Array<[string, unknown]> =>
    typeof value === "object" && value !== null ? Object.entries(value).flatMap(([key, each]) => leaves(each, `${path}.${key}`)) : [[path, value]];
  const holes = (text: unknown) => [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

  it("3개 언어 모두 같은 칸 · 같은 자리표시자, 함수 없음 · 빈 글 없음", () => {
    const base = leaves(aiPerformanceDictionary.ko);
    for (const locale of locales) {
      const mine = leaves(aiPerformanceDictionary[locale]);
      expect(mine.map(([path]) => path)).toEqual(base.map(([path]) => path));
      mine.forEach(([path, text], i) => {
        expect(typeof text, path).toBe("string");
        expect(String(text).trim(), path).not.toBe("");
        expect(holes(text), `${locale}${path}`).toEqual(holes(base[i][1]));
      });
    }
  });

  it("한국어에 한자가 없다", () => {
    expect(JSON.stringify(aiPerformanceDictionary.ko)).not.toMatch(/\p{Script=Han}/u);
  });
});
