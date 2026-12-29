// 「답변 필요」 판정(51a §10-19) — 무엇이 남은 질문인가 · 묶기 · 알릴 때.
import { describe, expect, it } from "vitest";
import { gapAlerts, gapRows, gapSince, gapStamp, groupGaps, isGapReply, normalizeGapAlert, type KbGapAnswer, type KbGapQuestion } from "@/lib/ai/kb-gaps-model";

const NOW = new Date("2027-01-31T00:00:00Z");
const TOPICS = new Set(["laundry", "parking"]);
let n = 0;
const ask = (topicKey: string, buildingId: string | null, day: number): KbGapQuestion => ({ messageId: `m${++n}`, topicKey, buildingId, at: `2027-01-${String(day).padStart(2, "0")}T09:00:00+00:00` });
const answer = (id: string, scope: KbGapAnswer["scope"], buildingId: string | null, day: number): KbGapAnswer => ({ id, topicKey: "laundry", scope, buildingId, audience: "booked", approvedAt: `2027-01-${String(day).padStart(2, "0")}T12:00:00.123456+00:00` });
const month = { since: gapSince(NOW, 30), buildingId: null };

describe("isGapReply", () => {
  it("주제를 알고, 답이 없고, 근거를 못 찾은 글만", () => {
    expect(isGapReply({ topic_key: "laundry", body: null, reason_codes: ["policy_not_auto", "no_answer"] })).toBe(true);
    expect(isGapReply({ topic_key: null, body: null, reason_codes: ["no_evidence"] })).toBe(false);
    expect(isGapReply({ topic_key: "laundry", body: "답", reason_codes: ["no_answer"] })).toBe(false);
    expect(isGapReply({ topic_key: "laundry", body: null, reason_codes: ["strong_emotion"] })).toBe(false);
  });
});

describe("groupGaps", () => {
  it("답이 승인되기 전 질문은 끝났고, 승인 뒤에도 못 찾은 질문은 「보완」", () => {
    const [group] = groupGaps([ask("laundry", "b1", 5), ask("laundry", "b1", 20)], [answer("i1", "building", "b1", 10)], TOPICS);
    expect(group).toMatchObject({ kind: "partial", currentItemId: "i1" });
    expect(group.times).toHaveLength(1);
    expect(groupGaps([ask("laundry", "b1", 5)], [answer("i1", "building", "b1", 10)], TOPICS)).toEqual([]);
  });
  it("AI 는 회사 공통 답과 건물 답을 함께 읽는다 — 어느 쪽이든 나중에 승인되면 끝, 보완할 답은 건물 답", () => {
    const answers = [answer("own", "building", "b1", 2), answer("org", "org", null, 25)];
    expect(groupGaps([ask("laundry", "b1", 20), ask("laundry", "b2", 20)], answers, TOPICS)).toEqual([]);
    expect(groupGaps([ask("laundry", "b1", 28)], answers, TOPICS)[0]).toMatchObject({ currentItemId: "own" });
  });
  it("다른 건물의 답은 상관없고, 객실 답만 있으면 질문을 남긴 채 「보완」", () => {
    expect(groupGaps([ask("laundry", "b1", 5)], [answer("x", "building", "b2", 10)], TOPICS)[0].kind).toBe("missing");
    expect(groupGaps([ask("laundry", "b1", 5)], [answer("r", "room", "b1", 10)], TOPICS)[0]).toMatchObject({ kind: "partial", currentItemId: null });
  });
  it("건물을 모르는 질문은 따로 묶고, 없는 주제 · 항상 직원 주제는 뺀다", () => {
    const groups = groupGaps([ask("laundry", null, 5), ask("laundry", "b1", 6), ask("gone", "b1", 7)], [], TOPICS);
    expect(groups.map((group) => group.buildingId)).toEqual(["b1", null]);
  });
});

describe("gapRows", () => {
  it("주제마다 한 줄 · 많이 물은 순 · 기간과 건물로 거른다", () => {
    const groups = groupGaps([ask("parking", "b1", 30), ask("laundry", "b1", 28), ask("laundry", "b2", 29), ask("laundry", "b2", 3), ask("laundry", "b2", 27)], [], TOPICS);
    const rows = gapRows(groups, month);
    expect(rows.map((row) => [row.topicKey, row.count, row.parts.map((part) => part.group.buildingId)])).toEqual([["laundry", 4, ["b2", "b1"]], ["parking", 1, ["b1"]]]);
    expect(rows[0].latestAt).toContain("01-29");
    expect(gapRows(groups, { since: gapSince(NOW, 7), buildingId: "b2" }).map((row) => row.count)).toEqual([2]);
  });
});

describe("gapAlerts", () => {
  const alert = { enabled: true, days: 7, count: 3 };
  const three = [ask("laundry", "b1", 26), ask("laundry", "b1", 27), ask("laundry", "b1", 28)];
  it("같은 건물에서 기준이 차야 알린다 — 여러 건물에 흩어진 질문은 합치지 않는다", () => {
    expect(gapAlerts(groupGaps(three, [], TOPICS), new Set(), alert, NOW)).toEqual([{ topicKey: "laundry", count: 3, since: three[0].at, until: three[2].at }]);
    expect(gapAlerts(groupGaps([...three.slice(1), ask("laundry", "b2", 28)], [], TOPICS), new Set(), alert, NOW)).toEqual([]);
    expect(gapAlerts(groupGaps([...three.slice(1), ask("laundry", "b1", 20)], [], TOPICS), new Set(), alert, NOW)).toEqual([]);
  });
  it("이미 알린 질문이 남아 있으면 다시 알리지 않고, 답을 승인한 뒤 또 쌓이면 알린다", () => {
    const sent = new Set([gapStamp("laundry", "b1", three[0].at)]);
    expect(gapAlerts(groupGaps(three, [], TOPICS), sent, alert, NOW)).toEqual([]);
    const more = [ask("laundry", "b1", 28), ask("laundry", "b1", 29), ask("laundry", "b1", 30)];
    expect(gapAlerts(groupGaps([three[0], ...more], [answer("i", "building", "b1", 27)], TOPICS), sent, alert, NOW)).toHaveLength(1);
  });
  it("꺼 두면 알리지 않는다", () => expect(gapAlerts(groupGaps(three, [], TOPICS), new Set(), { ...alert, enabled: false }, NOW)).toEqual([]));
});

it("normalizeGapAlert — 고를 수 있는 값만", () => {
  expect(normalizeGapAlert({ enabled: true, days: 7, count: 3 })).toEqual({ enabled: true, days: 7, count: 3 });
  for (const bad of [null, {}, { enabled: "y", days: 7, count: 3 }, { enabled: true, days: 8, count: 3 }, { enabled: true, days: 7, count: 0 }]) expect(normalizeGapAlert(bad)).toBeNull();
});
