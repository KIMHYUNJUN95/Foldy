import { describe, expect, it } from "vitest";
import {
  addHandoffWord,
  autoLock,
  autoLockText,
  autoTopicCount,
  buildingCell,
  buildingInput,
  buildingTopics,
  changedPatch,
  channelText,
  compareDate,
  compareFromQuery,
  compareHref,
  compareProgress,
  compareSummary,
  createLatestSaver,
  dayHoursText,
  draftPatch,
  draftedInput,
  fill,
  isEmptyPatch,
  joinList,
  patchJob,
  sendingBlock,
  stoppedText,
  waitSentence,
  withBuilding,
  withConditions,
  groupTopics,
  hasComparisons,
  headTitle,
  isComposingKey,
  scheduleProblem,
  scheduleText,
  tabFromQuery,
  tabHref,
  toggleIn,
  waitChoices,
  waitText,
  weeklyDays,
  withDay,
  withTopic,
} from "@/components/admin/ai-auto-reply/auto-reply-view";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import {
  AUTO_REPLY_CHANNELS,
  AUTO_REPLY_LIMITS,
  type AutoReplyBuilding,
  type AutoReplyBuildingInput,
  type AutoReplyConditions,
  type AutoReplySchedule,
  type AutoReplyTopic,
} from "@/lib/ai/auto-reply-types";
import { locales } from "@/lib/i18n";

const ko = aiAutoReplyDictionary.ko;
const thresholds = { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 };

function topic(patch: Partial<AutoReplyTopic>): AutoReplyTopic {
  return { key: "wifi", name: "와이파이", companyRule: false, state: "ready", mode: "draft", samples: 40, excluded: 0, matchPct: 97, reaskPct: 2, answeredBuildings: "all", stopped: null, ...patch };
}

const openConditions: AutoReplyConditions = { schedule: { mode: "always" }, waitMinutes: 15, channels: ["airbnb", "booking"], stages: ["inquiry", "staying"] };

function building(patch: Partial<AutoReplyBuilding>): AutoReplyBuilding {
  return { id: "b1", name: "하늘 1호점", enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null, ...patch };
}

function head(patch: Partial<Parameters<typeof headTitle>[0]>): Parameters<typeof headTitle>[0] {
  return { pausedAt: null, aiOn: true, sendingOn: true, topics: [], buildings: [building({})], conditions: openConditions, ...patch };
}

function shape(value: unknown): unknown {
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]));
  return typeof value;
}

describe("자동 응답 사전", () => {
  it("세 언어의 키가 같고 모두 글자다(함수 값 없음)", () => {
    const base = shape(aiAutoReplyDictionary.ko);
    expect(JSON.stringify(base)).not.toContain("function");
    for (const locale of locales) expect(shape(aiAutoReplyDictionary[locale])).toEqual(base);
  });

  it("한국어 문구에 한자 · 가나가 없다", () => {
    expect(JSON.stringify(aiAutoReplyDictionary.ko)).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
  });

  it("끌 수 없는 규칙 안내가 세 언어 모두 있다", () => {
    expect(ko.conditions.wordsFixed).toBe("환불, 안전, 의료 문의는 단어를 넣지 않아도 항상 직원에게 넘겨요.");
    for (const locale of locales) expect(aiAutoReplyDictionary[locale].conditions.wordsFixed.length).toBeGreaterThan(10);
  });
});

describe("보기 주소", () => {
  it("모르는 값은 주제 보기", () => {
    expect(tabFromQuery("buildings")).toBe("buildings");
    expect(tabFromQuery("nope")).toBe("topics");
    expect(tabFromQuery(["conditions"])).toBe("topics");
    expect(tabFromQuery(undefined)).toBe("topics");
  });
  it("주제는 주소에 view 를 붙이지 않는다", () => {
    expect(tabHref("topics")).toBe("/admin/ai-replies/auto");
    expect(tabHref("conditions")).toBe("/admin/ai-replies/auto?view=conditions");
  });
});

describe("주제", () => {
  it("상태로 네 묶음을 나눈다", () => {
    const groups = groupTopics([
      topic({ key: "a" }),
      topic({ key: "b", state: "collecting" }),
      topic({ key: "c", state: "low_match" }),
      topic({ key: "d", state: "high_reask" }),
      topic({ key: "e", state: "no_answer" }),
      topic({ key: "f", state: "staff_only" }),
    ]);
    expect(groups.ready.map((t) => t.key)).toEqual(["a"]);
    expect(groups.preparing.map((t) => t.key)).toEqual(["b", "c", "d"]);
    expect(groups.noAnswer.map((t) => t.key)).toEqual(["e"]);
    expect(groups.staffOnly.map((t) => t.key)).toEqual(["f"]);
  });

  it("머리글은 자동 발송 주제만 세고, 멈추면 멈춤 문구", () => {
    const topics = [topic({ key: "a", mode: "auto" }), topic({ key: "b", mode: "auto" }), topic({ key: "c", mode: "confirm" })];
    expect(autoTopicCount(topics)).toBe(2);
    expect(headTitle(head({ topics }), ko.head)).toBe("AI가 2개 주제에 자동으로 답하고 있어요");
    expect(headTitle(head({ topics: [] }), ko.head)).toBe(ko.head.titleNone);
    // 발송이 꺼져 있으면 「답하고 있어요」라고 말하지 않는다.
    expect(headTitle(head({ topics, sendingOn: false }), ko.head)).toBe(ko.head.titleCompareOnly);
    expect(headTitle(head({ topics: [], sendingOn: false }), ko.head)).toBe(ko.head.titleNone);
    expect(headTitle(head({ pausedAt: "2027-01-01T00:00:00Z", topics }), ko.head)).toBe(ko.head.titlePaused);
    expect(headTitle(head({ topics: topics.slice(0, 1) }), aiAutoReplyDictionary.en.head)).toBe("AI is replying automatically on 1 topic");
  });

  it("실제로 아무것도 안 나가면 「답하고 있어요」라고 하지 않고 이유를 말한다", () => {
    const topics = [topic({ mode: "auto" })];
    const on = building({});
    expect(sendingBlock(head({ topics }))).toBeNull();
    // 회사 AI 꺼짐
    expect(headTitle(head({ topics, aiOn: false }), ko.head)).toBe(ko.head.titleAiOff);
    // 켜진 건물 없음
    expect(headTitle(head({ topics, buildings: [building({ enabled: false })] }), ko.head)).toBe(ko.head.titleNoBuilding);
    expect(headTitle(head({ topics, buildings: [] }), ko.head)).toBe(ko.head.titleNoBuilding);
    // 회사 기본 채널 · 단계가 모두 꺼짐
    expect(headTitle(head({ topics, conditions: { ...openConditions, channels: [] } }), ko.head)).toBe(ko.head.titleNoTarget);
    expect(headTitle(head({ topics, conditions: { ...openConditions, stages: [] } }), ko.head)).toBe(ko.head.titleNoTarget);
    // 건물이 자기 채널을 모두 껐다
    expect(headTitle(head({ topics, buildings: [building({ channels: [] })] }), ko.head)).toBe(ko.head.titleNoTarget);
    // 회사 기본은 꺼졌어도 자기 값을 가진 건물 하나가 보낸다
    const own = building({ id: "b2", channels: ["airbnb"] });
    expect(headTitle(head({ topics, buildings: [on, own], conditions: { ...openConditions, channels: [] } }), ko.head)).toContain("답하고 있어요");
    for (const locale of locales) {
      const h = aiAutoReplyDictionary[locale].head;
      for (const title of [h.titleAiOff, h.titleNoBuilding, h.titleNoTarget, h.titleNone, h.titlePaused]) expect(title).not.toBe(h.titleAuto);
    }
  });

  it("자동 발송이 잠긴 이유를 실제 기준값으로 말한다", () => {
    expect(autoLock(topic({}), thresholds)).toBeNull();
    const collecting = autoLock(topic({ state: "collecting", samples: 26 }), thresholds);
    expect(collecting).toEqual({ kind: "collecting", left: 4 });
    expect(autoLockText(collecting!, ko.topics)).toBe("4번 더 비교하면 고를 수 있어요");
    const en = aiAutoReplyDictionary.en.topics;
    expect(autoLockText({ kind: "collecting", left: 1 }, en)).toBe("Available after 1 more comparison");
    expect(autoLockText({ kind: "collecting", left: 2 }, en)).toBe("Available after 2 more comparisons");
    expect(autoLockText(autoLock(topic({ state: "low_match" }), thresholds)!, ko.topics)).toContain("85%");
    expect(autoLockText(autoLock(topic({ state: "high_reask" }), thresholds)!, ko.topics)).toContain("10%");
  });

  it("비교 막대는 기준을 넘지 않는다", () => {
    expect(compareProgress(26, 30)).toEqual({ shown: 26, total: 30, pct: 87 });
    expect(compareProgress(45, 30)).toEqual({ shown: 30, total: 30, pct: 100 });
    expect(compareProgress(0, 0)).toEqual({ shown: 0, total: 1, pct: 0 });
  });
});

describe("건물", () => {
  const building = { id: "b1", enabled: true, excludedTopics: ["trash"] };

  it("표에는 확인 후 발송 · 자동 발송 주제만", () => {
    const shown = buildingTopics([topic({ key: "a", mode: "auto" }), topic({ key: "b", mode: "confirm" }), topic({ key: "c", mode: "draft" }), topic({ key: "d", mode: "off" }), topic({ key: "e", mode: "auto", state: "staff_only" })]);
    expect(shown.map((t) => t.key)).toEqual(["a", "b"]);
  });

  it("칸: 꺼진 건물은 빈칸, 답변 없는 건물은 답변 없음", () => {
    expect(buildingCell({ ...building, enabled: false }, topic({}))).toBe("hidden");
    expect(buildingCell(building, topic({ answeredBuildings: ["b2"] }))).toBe("no_answer");
    expect(buildingCell(building, topic({ key: "trash" }))).toBe("excluded");
    expect(buildingCell(building, topic({ answeredBuildings: ["b1"] }))).toBe("on");
  });

  it("주제 넣고 빼기", () => {
    expect(withTopic(building, "trash", true).excludedTopics).toEqual([]);
    expect(withTopic(building, "wifi", false).excludedTopics).toEqual(["trash", "wifi"]);
    expect(withTopic(building, "trash", false).excludedTopics).toEqual(["trash"]);
  });

  it("고른 순서와 상관없이 정해진 순서로 남는다", () => {
    expect(toggleIn(AUTO_REPLY_CHANNELS, ["booking"], "airbnb", true)).toEqual(["airbnb", "booking"]);
    expect(toggleIn(AUTO_REPLY_CHANNELS, ["airbnb", "booking"], "airbnb", false)).toEqual(["booking"]);
  });
});

describe("시간", () => {
  const always: AutoReplySchedule = { mode: "always" };
  const night = withDay(always, "mon", { kind: "range", from: "20:00", to: "08:00" });

  it("요일 하나를 바꾸면 요일마다 정하기가 되고 나머지는 하루 종일", () => {
    expect(night.mode).toBe("weekly");
    expect(weeklyDays(night).tue).toEqual({ kind: "all" });
    expect(scheduleText(night, ko.schedule)).toBe("요일마다 다름");
    expect(scheduleText(always, ko.schedule)).toBe("항상");
  });

  it("모든 요일이 같으면 그 값을 보여 준다", () => {
    const days = Object.fromEntries(Object.keys(weeklyDays(always)).map((day) => [day, { kind: "range", from: "20:00", to: "08:00" }]));
    expect(scheduleText({ mode: "weekly", days } as AutoReplySchedule, ko.schedule)).toBe("20:00–08:00");
  });

  it("시작과 끝이 같으면 저장을 막는다", () => {
    expect(scheduleProblem(always)).toBeNull();
    expect(scheduleProblem(night)).toBeNull();
    expect(scheduleProblem(withDay(always, "sun", { kind: "range", from: "09:00", to: "09:00" }))).toBe("same");
    expect(scheduleProblem(withDay(always, "sun", { kind: "range", from: "9:00", to: "10:00" }))).toBe("invalid");
  });
});

describe("기다리는 시간", () => {
  it("목록에 없는 저장값도 고를 수 있게 남긴다", () => {
    expect(waitChoices(15)).toEqual([0, 5, 10, 15, 30, 60, 120, 240]);
    expect(waitChoices(45)).toContain(45);
    expect(waitChoices(null)).not.toContain(45);
  });
  it("분 · 시간으로 읽는다", () => {
    expect(waitText(0, ko.wait)).toBe("기다리지 않음");
    expect(waitText(15, ko.wait)).toBe("15분");
    expect(waitText(120, ko.wait)).toBe("2시간");
    expect(waitText(90, ko.wait)).toBe("90분");
  });
});

describe("넘길 단어", () => {
  it("빈 값 · 중복 · 한도를 거른다", () => {
    expect(addHandoffWord([], "   ")).toEqual({ ok: false, reason: "empty" });
    expect(addHandoffWord(["Refund"], " refund ")).toEqual({ ok: false, reason: "duplicate" });
    const full = Array.from({ length: AUTO_REPLY_LIMITS.handoffWords }, (_, i) => `w${i}`);
    expect(addHandoffWord(full, "new")).toEqual({ ok: false, reason: "full" });
  });
  it("앞뒤 공백을 떼고 길이를 자른다", () => {
    expect(addHandoffWord(["a"], "  경찰   신고 ")).toEqual({ ok: true, words: ["a", "경찰 신고"] });
    const long = addHandoffWord([], "가".repeat(60));
    expect(long.ok && long.words[0].length).toBe(AUTO_REPLY_LIMITS.handoffWordLength);
  });
  it("글자를 조합하는 중의 Enter 를 알아본다", () => {
    expect(isComposingKey({ nativeEvent: { isComposing: true } })).toBe(true);
    expect(isComposingKey({ nativeEvent: { keyCode: 229 } })).toBe(true);
    expect(isComposingKey({ nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);
  });
});

describe("fill", () => {
  it("모르는 자리는 그대로 둔다", () => {
    expect(fill("{a} · {b}", { a: 1 })).toBe("1 · {b}");
  });
});

describe("createLatestSaver — 같은 칸의 저장은 한 줄로", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("보내는 중에 두 번 더 바꾸면 마지막 값만 이어서 보낸다", async () => {
    const saver = createLatestSaver();
    const first = deferred<string>();
    const third = deferred<string>();
    const sent: string[] = [];
    const settled: Array<[string, string | null, boolean]> = [];
    const job = (name: string, wait: Promise<string>) => ({
      send: () => {
        sent.push(name);
        return wait;
      },
      settle: (result: string | null, last: boolean) => void settled.push([name, result, last]),
    });

    saver.save("topic:wifi", job("1", first.promise));
    saver.save("topic:wifi", job("2", Promise.resolve("two")));
    saver.save("topic:wifi", job("3", third.promise));
    expect(sent).toEqual(["1"]);
    expect(saver.idle()).toBe(false);
    // 밀려난 2번은 보내지 않고 끝났다고만 알린다.
    expect(settled).toEqual([["2", null, false]]);

    first.resolve("one");
    await tick();
    expect(sent).toEqual(["1", "3"]);
    // 1번의 응답은 「마지막이 아님」으로 온다 — 화면의 새 값을 덮지 않는다.
    expect(settled[1]).toEqual(["1", "one", false]);
    expect(saver.idle()).toBe(false);

    third.resolve("three");
    await tick();
    expect(settled[2]).toEqual(["3", "three", true]);
    expect(saver.idle()).toBe(true);
  });

  it("다른 칸은 서로 기다리지 않고, 던진 요청은 null 로 끝난다", async () => {
    const saver = createLatestSaver();
    const sent: string[] = [];
    const settled: Array<[string, unknown, boolean]> = [];
    saver.save("a", { send: async () => void sent.push("a"), settle: (r, last) => void settled.push(["a", r, last]) });
    saver.save("b", {
      send: async () => {
        sent.push("b");
        throw new Error("network");
      },
      settle: (r, last) => void settled.push(["b", r, last]),
    });
    expect(sent).toEqual(["a", "b"]);
    await tick();
    expect(settled).toContainEqual(["b", null, true]);
    expect(saver.idle()).toBe(true);
  });
});

describe("바뀐 칸만 저장", () => {
  const saved = buildingInput(building({ excludedTopics: ["wifi"] }));

  it("바뀐 칸만 남기고, 같은 값이면 보낼 것이 없다", () => {
    expect(changedPatch(saved, { enabled: true, waitMinutes: 30 })).toEqual({ waitMinutes: 30 });
    expect(isEmptyPatch(changedPatch(saved, { enabled: true, channels: null }))).toBe(true);
    // null(회사 기본)로 되돌리는 것도 바뀐 칸이다
    const own: AutoReplyBuildingInput = { ...saved, channels: ["airbnb"] };
    expect(changedPatch(own, { channels: null })).toEqual({ channels: null });
    // 목록은 순서가 달라도 같은 값
    expect(isEmptyPatch(changedPatch({ ...saved, excludedTopics: ["a", "b"] }, { excludedTopics: ["b", "a"] }))).toBe(true);
  });

  it("패널 초안은 고친 칸만 들고, 나머지는 최신 서버 값을 따른다", () => {
    const edits = { waitMinutes: 30, topics: { checkin: false } };
    expect(draftedInput(saved, edits)).toMatchObject({ enabled: true, waitMinutes: 30, excludedTopics: ["wifi", "checkin"] });
    // 표에서 같은 건물을 끄고 다른 주제를 넣어도 초안(기다리는 시간 · 체크인 빼기)은 그대로
    const fromTable: AutoReplyBuildingInput = { ...saved, enabled: false, excludedTopics: [] };
    expect(draftedInput(fromTable, edits)).toMatchObject({ enabled: false, waitMinutes: 30, excludedTopics: ["checkin"] });
    expect(draftPatch(fromTable, edits)).toEqual({ waitMinutes: 30, excludedTopics: ["checkin"] });
  });

  it("고쳤다가 되돌린 칸은 보내지 않는다", () => {
    expect(draftPatch(saved, { enabled: true, topics: { wifi: false } })).toEqual({});
    expect(draftPatch(saved, { topics: { wifi: true } })).toEqual({ excludedTopics: [] });
  });

  it("낙관적 표시는 patch 의 칸만 바꾼다", () => {
    const view = { buildings: [building({ channels: ["airbnb"] })], conditions: openConditions } as never;
    expect(withBuilding(view, "b1", { enabled: false }).buildings[0]).toMatchObject({ enabled: false, channels: ["airbnb"] });
    expect(withConditions(view, { waitMinutes: 5 }).conditions).toEqual({ ...openConditions, waitMinutes: 5 });
  });
});

describe("patchJob — 줄 서 있는 patch 는 덮지 않고 합친다", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("보내는 중에 온 두 patch 를 합쳐 한 번에 보내고, 부탁한 곳마다 끝을 알린다", async () => {
    const saver = createLatestSaver();
    const first = deferred<boolean>();
    const sent: object[] = [];
    const settled: Array<[object, boolean]> = [];
    const done: string[] = [];
    const io = {
      send: (patch: object) => {
        sent.push(patch);
        return sent.length === 1 ? first.promise : Promise.resolve(true);
      },
      settle: (patch: object, result: boolean | null, last: boolean) => {
        settled.push([patch, last]);
        return result === true;
      },
    };
    saver.save("b1", patchJob({ enabled: false }, [(ok) => done.push(`표:${ok}`)], io));
    // 패널 저장이 줄을 서고, 뒤이어 표의 체크가 온다 — 패널 저장이 밀려나면 안 된다
    saver.save("b1", patchJob({ waitMinutes: 30, enabled: true }, [(ok) => done.push(`패널:${ok}`)], io));
    saver.save("b1", patchJob({ excludedTopics: ["wifi"] }, [(ok) => done.push(`체크:${ok}`)], io));
    expect(done).toEqual([]);
    first.resolve(true);
    await tick();
    expect(sent).toEqual([{ enabled: false }, { waitMinutes: 30, enabled: true, excludedTopics: ["wifi"] }]);
    expect(settled).toEqual([
      [{ enabled: false }, false],
      [{ waitMinutes: 30, enabled: true, excludedTopics: ["wifi"] }, true],
    ]);
    expect(done).toEqual(["표:true", "패널:true", "체크:true"]);
    expect(saver.idle()).toBe(true);
  });

  it("같은 칸은 나중 값이 이기고, 실패는 부탁한 곳 모두에 알린다", async () => {
    const saver = createLatestSaver();
    const first = deferred<boolean>();
    const sent: object[] = [];
    const done: boolean[] = [];
    const io = {
      send: (patch: object) => {
        sent.push(patch);
        return sent.length === 1 ? first.promise : Promise.reject(new Error("network"));
      },
      settle: (_patch: object, result: boolean | null) => result === true,
    };
    saver.save("c", patchJob({ waitMinutes: 5 }, [], io));
    saver.save("c", patchJob({ waitMinutes: 10 }, [(ok) => done.push(ok)], io));
    saver.save("c", patchJob({ waitMinutes: 15 }, [(ok) => done.push(ok)], io));
    first.resolve(true);
    await tick();
    expect(sent[1]).toEqual({ waitMinutes: 15 });
    expect(done).toEqual([false, false]);
  });
});

describe("사전 밖 이음 글자를 쓰지 않는다", () => {
  it("이름 잇기 · 시간 범위는 사전 자리표시로", () => {
    expect(joinList(["A", "B", "C"], ko.format)).toBe("A, B, C");
    expect(joinList(["A", "B"], aiAutoReplyDictionary.ja.format)).toBe("A、B");
    expect(joinList(["A"], ko.format)).toBe("A");
    expect(channelText(AUTO_REPLY_CHANNELS, ["airbnb", "booking"], aiAutoReplyDictionary.ja)).toBe("Airbnb、Booking.com");
    expect(channelText(AUTO_REPLY_CHANNELS, [], ko)).toBe(ko.panel.none);
    expect(dayHoursText({ kind: "range", from: "20:00", to: "08:00" }, ko.schedule)).toBe("20:00–08:00");
  });

  it("일본어는 「会社の既定」", () => {
    const ja = aiAutoReplyDictionary.ja;
    expect(ja.buildings.companyDefault).toBe("会社の既定");
    expect(ja.panel.companyDefault).toBe("会社の既定");
    expect(JSON.stringify(ja)).not.toContain("会社の基本");
  });
});

describe("자동 발송이 멈춘 이유", () => {
  // 도쿄 12월 25일 00:30 = UTC 12월 24일 15:30.
  const now = new Date("2026-12-24T15:30:00Z");
  const text = (patch: Partial<AutoReplyTopic>, locale: (typeof locales)[number] = "ko", timeZone = "Asia/Tokyo") =>
    stoppedText(topic({ mode: "confirm", state: "low_match", matchPct: 78, ...patch }), { thresholds, timeZone, locale, now }, aiAutoReplyDictionary[locale].topics);
  const today = { at: "2026-12-24T15:10:00Z", reason: "low_match" } as const;
  const yesterday = { at: "2026-12-24T14:50:00Z", reason: "low_match" } as const;

  it("직원 답변과 달라짐 — 회사 시간대로 오늘이면 「오늘」, 아니면 날짜", () => {
    expect(text({ stopped: today })).toBe("직원 답변과 다른 답이 22%로 늘어 오늘 자동 발송을 멈췄어요");
    expect(text({ stopped: yesterday })).toBe("직원 답변과 다른 답이 22%로 늘어 12월 24일 자동 발송을 멈췄어요");
    expect(text({ stopped: yesterday }, "ko", "UTC")).toContain("오늘");
  });

  it("다시 묻는 일이 늘어남", () => {
    expect(text({ state: "high_reask", reaskPct: 18, stopped: { ...today, reason: "high_reask" } })).toBe("고객이 다시 묻는 일이 18%로 늘어 오늘 자동 발송을 멈췄어요");
  });

  it("숫자가 없거나 지금은 기준 안이면 숫자 없는 문장 — 「3%로 늘어」라고 하지 않는다", () => {
    expect(text({ matchPct: null, stopped: today })).toBe("직원 답변과 다른 답이 늘어 오늘 자동 발송을 멈췄어요");
    expect(text({ state: "ready", matchPct: 97, stopped: today })).toBe("직원 답변과 다른 답이 늘어 오늘 자동 발송을 멈췄어요");
    expect(text({ reaskPct: null, stopped: { ...today, reason: "high_reask" } })).toBe("고객이 다시 묻는 일이 늘어 오늘 자동 발송을 멈췄어요");
  });

  it("멈춘 적이 없거나 지금 자동 발송이면 없다", () => {
    expect(text({ stopped: null })).toBeNull();
    expect(text({ mode: "auto", stopped: today })).toBeNull();
  });

  it("일본어 · 영어 날짜", () => {
    expect(text({ stopped: yesterday }, "ja")).toBe("スタッフの回答と異なる割合が22%に増えたため、12月24日に自動送信を停止しました");
    expect(text({ stopped: yesterday }, "en")).toBe("Automatic sending stopped on December 24 because 22% of answers differed from staff");
    expect(text({ stopped: today }, "en")).toContain("stopped today because");
  });
});

describe("동의 창의 보내는 때", () => {
  it("회사 설정 시간을 그대로, 0이면 기다리지 않는다는 문장", () => {
    expect(waitSentence(15, ko.consent)).toBe("직원이 15분 동안 답하지 않으면 보내요");
    expect(waitSentence(120, ko.consent)).toBe("직원이 2시간 동안 답하지 않으면 보내요");
    expect(waitSentence(0, ko.consent)).toBe("고객 메시지가 오면 직원을 기다리지 않고 보내요");
  });

  it("영어는 단수 · 복수를 나눈다", () => {
    const en = aiAutoReplyDictionary.en.consent;
    expect(waitSentence(1, en)).toContain("1 minute,");
    expect(waitSentence(15, en)).toContain("15 minutes,");
    expect(waitSentence(60, en)).toContain("1 hour,");
    expect(waitSentence(120, en)).toContain("2 hours,");
  });
});

describe("비교 보기 규칙", () => {
  const limits = { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 };
  const say = (samples: number, same: number, reask = 0, locale: "ko" | "ja" | "en" = "ko", excluded = 0) =>
    compareSummary({ samples, same, reask, answered: samples, excluded, excludedSame: 0, excludedReask: 0 }, limits, aiAutoReplyDictionary[locale].compare);

  it("주소 ↔ 화면", () => {
    expect(compareFromQuery("wifi", undefined)).toEqual({ topicKey: "wifi", filter: "different" });
    expect(compareFromQuery("wifi", "same")).toEqual({ topicKey: "wifi", filter: "same" });
    expect(compareFromQuery("wifi", "zzz")).toEqual({ topicKey: "wifi", filter: "different" });
    expect(compareFromQuery(undefined, "same")).toBeNull();
    expect(compareFromQuery(["wifi", "x"], "same")).toBeNull();
    for (const filter of ["different", "same", "reasked"] as const) {
      const query = new URL(compareHref({ topicKey: "co_1.a", filter }), "https://x").searchParams;
      expect(compareFromQuery(query.get("topic"), query.get("show"))).toEqual({ topicKey: "co_1.a", filter });
    }
  });

  it("머리글 — 자동 발송까지 남은 것 하나만", () => {
    expect(say(0, 0)).toBe("아직 직원 답과 비교한 적이 없어요.");
    expect(say(36, 28)).toBe("최근 90일 36번 중 28번 같았어요(77%). 85% 이상이면 자동 발송을 고를 수 있어요.");
    expect(say(42, 41)).toBe("최근 90일 42번 중 41번 같았어요(97%)");
    expect(say(26, 26)).toBe("최근 90일 26번 모두 같았어요. 4번 더 비교하면 자동 발송을 고를 수 있어요.");
    expect(say(1, 1)).toContain("1번 중 1번 같았어요(100%). 29번 더");
    expect(say(40, 40, 8)).toBe("최근 90일 40번 모두 같았어요. 다시 묻는 고객이 10% 이하면 자동 발송을 고를 수 있어요.");
    expect(say(29, 20, 0, "en")).toBe("20 of 29 matched in the last 90 days (68%). Auto-send is available after 1 more comparison.");
    expect(say(36, 28, 0, "ja")).toBe("直近90日間の36回中28回が同じ回答でした（77%）。85%以上で自動送信を選べます。");
  });

  it("머리글 — 점수에서 뺀 수와 까닭", () => {
    expect(say(0, 0, 0, "ko", 2)).toBe("아직 점수에 넣을 비교가 없어요. 자동으로 보내지 않았을 답 2개는 점수에서 뺐어요.");
    expect(say(42, 41, 0, "ko", 3)).toBe("최근 90일 42번 중 41번 같았어요(97%). 자동으로 보내지 않았을 답 3개는 점수에서 뺐어요.");
    expect(say(0, 0, 0, "ja", 2)).toBe("スコアの対象になる比較はまだありません。自動送信の対象外だった回答{n}件はスコアに含めていません。".replace("{n}", "2"));
    expect(say(0, 0, 0, "en", 1)).toBe("No scored comparisons yet. 1 answer that wouldn't have been auto-sent isn't scored.");
    expect(say(0, 0, 0, "en", 2)).toContain("2 answers that wouldn't have been auto-sent aren't scored.");
  });

  it("날짜는 회사 시간대로", () => {
    expect(compareDate("2026-12-24T16:00:00Z", "ko", "Asia/Tokyo")).toBe("12월 25일");
    expect(compareDate("2026-12-24T16:00:00Z", "en", "America/New_York")).toBe("Dec 24");
  });

  it("비교가 없으면 들어갈 곳이 없다 — AI 만 보낸 주제는 다시 물음이 있을 때만", () => {
    expect(hasComparisons({ samples: 1, excluded: 0, reaskPct: 0 })).toBe(true);
    expect(hasComparisons({ samples: 0, excluded: 0, reaskPct: 5 })).toBe(true);
    expect(hasComparisons({ samples: 0, excluded: 2, reaskPct: null })).toBe(true);
    expect(hasComparisons({ samples: 0, excluded: 0, reaskPct: 0 })).toBe(false);
    expect(hasComparisons({ samples: 0, excluded: 0, reaskPct: null })).toBe(false);
  });
});
