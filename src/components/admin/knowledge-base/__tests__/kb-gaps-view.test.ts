import { describe, expect, it } from "vitest";
import type { KbGapGroup, KbGapRow } from "@/lib/ai/kb-gaps-model";
import { gapRows } from "@/lib/ai/kb-gaps-model";
import type { KbItemSummary } from "@/lib/ai/kb-types";
import { kbGapsDictionary } from "@/lib/kb-gaps-i18n";
import { addReplyToDraft, firstGapPlace, gapItemAt, gapPartsAt, gapsByCell, shownGapGroups } from "../kb-gaps-view";
import { kbCell } from "../kb-view";

const group = (buildingId: string | null, count: number, over: Partial<KbGapGroup> = {}): KbGapGroup => ({
  topicKey: "laundry",
  buildingId,
  kind: "missing",
  currentItemId: null,
  times: Array.from({ length: count }, (_, i) => `2027-01-${String(28 - i).padStart(2, "0")}T00:00:00Z`),
  latestMessageId: `${buildingId}-m`,
  ...over,
});
const rowOf = (...groups: KbGapGroup[]): KbGapRow => gapRows(groups, { since: "2027-01-01T00:00:00Z", buildingId: null })[0];
const item = (id: string, buildingId: string | null) => ({ id, topicKey: "laundry", scope: buildingId ? "building" : "org", buildingId, status: "approved", state: "active", audience: "booked", translatedLangs: [], validUntil: null }) as unknown as KbItemSummary;
const places = (row: KbGapRow, place: string) => gapPartsAt(row, place).map((part) => part.group.buildingId);

describe("적용 범위", () => {
  it("가장 많이 물은 건물부터, 건물을 모르면 회사 공통", () => {
    expect(firstGapPlace(rowOf(group("b1", 1), group("b2", 3)), [])).toBe("b2");
    expect(firstGapPlace(rowOf(group(null, 3), group("b1", 1)), [])).toBe("org");
  });
  it("회사 공통 답을 쓰는 건물이면 그 답을 보완한다", () => {
    const org = item("i-org", null);
    expect(firstGapPlace(rowOf(group("b1", 2, { kind: "partial", currentItemId: "i-org" })), [org])).toBe("org");
    const own = item("i-b1", "b1");
    expect(firstGapPlace(rowOf(group("b1", 2, { kind: "partial", currentItemId: "i-b1" })), [org, own])).toBe("b1");
  });
  it("회사 공통 답은 모든 건물에, 건물 답은 그 건물에만 닿는다", () => {
    const row = rowOf(group("b1", 2, { kind: "partial" }), group("b2", 1, { kind: "partial" }), group(null, 1, { kind: "partial" }));
    expect(places(row, "org")).toEqual(["b1", "b2", null]);
    expect(places(row, "b1")).toEqual(["b1"]);
  });
  it("그 범위의 답만 바꿀 답으로 본다", () => {
    expect(gapItemAt([item("i-org", null)], "laundry", "b1")).toBeNull();
    expect(gapItemAt([item("i-org", null)], "laundry", "org")?.id).toBe("i-org");
  });
});

it("표에 없는 건물의 질문은 빼고, 건물을 모르는 질문은 남긴다", () => {
  expect(shownGapGroups([group("b1", 1), group("old", 1), group(null, 1)], new Set(["b1"])).map((each) => each.buildingId)).toEqual(["b1", null]);
});

it("답 표 — 답이 없고 질문이 있으면 「비어 있음」, 항상 직원 주제는 그대로", () => {
  const cells = gapsByCell([group("b1", 4), group(null, 1)], "2027-01-01T00:00:00Z");
  const grid = { items: [], today: "2027-01-31" };
  expect(kbCell(grid, { key: "laundry", neverAuto: false }, "b1", new Map(), cells)).toMatchObject({ tone: "empty", questions: 4 });
  expect(kbCell(grid, { key: "laundry", neverAuto: false }, null, new Map(), cells)).toMatchObject({ tone: "empty", questions: 1 });
  expect(kbCell(grid, { key: "laundry", neverAuto: false }, "b2", new Map(), cells)).toMatchObject({ tone: "none", questions: 0 });
  expect(kbCell(grid, { key: "laundry", neverAuto: true }, "b1", new Map(), cells)).toMatchObject({ tone: "human", questions: 0 });
});

it("답장 넣기 — 빈 칸은 답장의 언어로, 쓰던 글은 그 언어 그대로 뒤에 붙인다", () => {
  const empty = { text: "  ", lang: "ko", used: [] };
  const first = addReplyToDraft(empty, { id: "a", text: "Coin laundry on 1F", lang: "en" });
  expect(first).toEqual({ text: "Coin laundry on 1F", lang: "en", used: ["a"] });
  expect(addReplyToDraft({ text: "1층에 있어요.\n", lang: "ko", used: ["a"] }, { id: "b", text: "세제는 무료예요.", lang: "ja" })).toEqual({ text: "1층에 있어요.\n세제는 무료예요.", lang: "ko", used: ["a", "b"] });
});

it("문구 자리 표시가 세 언어에서 같다", () => {
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [key, value] of Object.entries(kbGapsDictionary.ko)) {
    for (const locale of ["ja", "en"] as const) expect([key, holes(kbGapsDictionary[locale][key as keyof typeof kbGapsDictionary.ko])]).toEqual([key, holes(value)]);
  }
});
