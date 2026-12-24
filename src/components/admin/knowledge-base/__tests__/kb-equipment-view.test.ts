import { describe, expect, it } from "vitest";
import type { EquipmentBuilding, EquipmentCell, EquipmentKind, EquipmentRoom } from "@/lib/ai/equipment-types";
import { KB_APPROVE_MAX_ROOMS, type KbItemSummary } from "@/lib/ai/kb-types";
import { kbEquipmentDictionary } from "@/lib/kb-equipment-i18n";
import {
  EQ_FILTER_ALL,
  eqApply,
  eqBuildingCheck,
  eqBulkTargets,
  eqCellSources,
  eqQuoteText,
  eqSourceCounts,
  eqSourcesIn,
  eqCell,
  eqChangedTargets,
  eqCounts,
  eqErrorKey,
  eqFillBlock,
  eqFilterActive,
  eqMatches,
  eqRevert,
  eqRoomKey,
  eqSelectedRooms,
  eqSetInput,
  eqToggleBuilding,
  eqToggleRoom,
  eqUndoInputs,
  eqUndoOutcome,
  eqVisible,
  kbApproveTarget,
  kbReplacedItem,
  pickRoomIds,
  pickVisibleRooms,
} from "../kb-equipment-view";

const evidence = { source: "listing" as const, title: "Airbnb 101", quote: "Washer in unit" };
const cell = (patch: Partial<EquipmentCell> = {}): EquipmentCell => ({ value: null, origin: null, evidence: null, conflict: null, updatedAt: null, ...patch });
const human = (value: "present" | "absent") => cell({ value, origin: "human" });
const ai = (value: "present" | "absent") => cell({ value, origin: "ai", evidence });

const kinds: EquipmentKind[] = [
  { key: "elevator", level: "building", name: "엘리베이터", custom: false, group: "building" },
  { key: "safe", level: "room", name: "금고", custom: false, group: "room" },
  { key: "washer", level: "room", name: "세탁기", custom: false, group: "laundry" },
];
const room = (key: string, label: string, cells: Record<string, EquipmentCell>, roomIds = [`id-${key}`]): EquipmentRoom => ({ key, label, roomIds, cells });
const buildings: EquipmentBuilding[] = [
  {
    id: "b1",
    name: "A동",
    cells: { elevator: human("present") },
    rooms: [
      room("101", "101", { safe: human("present"), washer: ai("present") }),
      room("102", "102", { safe: human("absent") }),
      room("103", "103", { safe: human("present"), washer: cell({ value: "absent", origin: "human", conflict: { value: "present", evidence } }) }, ["id-103a", "id-103b"]),
    ],
  },
  { id: "b2", name: "B동", cells: {}, rooms: [room("201", "201", { safe: human("present"), washer: human("present") })] },
  { id: "b3", name: "C동", cells: { elevator: human("absent") }, rooms: [] },
];

const item = (patch: Partial<KbItemSummary>): KbItemSummary =>
  ({
    id: "i1",
    topicKey: "towels",
    scope: "building",
    buildingId: "b1",
    roomId: null,
    audience: "booked",
    status: "approved",
    state: "active",
    validFrom: null,
    validUntil: null,
    languages: [],
    translatedLangs: [],
    usage30d: 0,
    placeholders: [],
    version: 1,
    source: "manual",
    updatedAt: "2026-12-01T00:00:00Z",
    ...patch,
  }) as KbItemSummary;

describe("설비 문구", () => {
  it("세 언어의 키가 같고 모두 글자다", () => {
    const flat = (value: unknown, prefix = ""): string[] =>
      Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) => {
        if (typeof entry === "string") return [`${prefix}${key}`];
        expect(typeof entry).toBe("object");
        return flat(entry, `${prefix}${key}.`);
      });
    const ko = flat(kbEquipmentDictionary.ko).sort();
    expect(flat(kbEquipmentDictionary.ja).sort()).toEqual(ko);
    expect(flat(kbEquipmentDictionary.en).sort()).toEqual(ko);
  });
  it("한국어 문구에 한자가 없다", () => {
    expect(JSON.stringify(kbEquipmentDictionary.ko)).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

describe("eqCounts", () => {
  it("없는 칸도 미확인으로 세고, 단계가 맞는 설비만 센다", () => {
    // 건물 칸: b2 엘리베이터 미확인 1. 객실 칸: 102 세탁기 1.
    expect(eqCounts(kinds, buildings)).toEqual({ unknown: 2, conflict: 1 });
  });
});

describe("eqVisible", () => {
  it("필터가 없으면 객실 없는 건물까지 모두 보인다", () => {
    const rows = eqVisible(buildings, kinds, EQ_FILTER_ALL);
    expect(rows.map((row) => [row.building.id, row.rooms.length])).toEqual([
      ["b1", 3],
      ["b2", 1],
      ["b3", 0],
    ]);
    expect(eqFilterActive(EQ_FILTER_ALL)).toBe(false);
  });
  it("미확인 — 미확인 칸이 있는 객실만, 건물 설비만 미확인인 건물은 건물 줄만", () => {
    const rows = eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, status: "unknown" });
    expect(rows.map((row) => [row.building.id, row.rooms.map((entry) => entry.key)])).toEqual([
      ["b1", ["102"]],
      ["b2", []],
    ]);
  });
  it("자료와 다름", () => {
    const rows = eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, status: "conflict" });
    expect(rows.map((row) => [row.building.id, row.rooms.map((entry) => entry.key)])).toEqual([["b1", ["103"]]]);
  });
  it("건물 필터와 객실 검색", () => {
    expect(eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, buildingId: "b2" }).map((row) => row.building.id)).toEqual(["b2"]);
    const rows = eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, query: " 10 " });
    expect(rows.map((row) => [row.building.id, row.rooms.length])).toEqual([["b1", 3]]);
    expect(eqFilterActive({ ...EQ_FILTER_ALL, query: "10" })).toBe(true);
  });
  it("건물 이름(보이는 이름)으로 찾으면 그 건물 객실이 모두 보인다", () => {
    const rows = eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, query: "tower" }, (building) => (building.id === "b2" ? "B Tower" : building.name));
    expect(rows.map((row) => [row.building.id, row.rooms.length])).toEqual([["b2", 1]]);
  });
});

describe("선택", () => {
  const b1 = buildings[0];
  it("객실 하나 고르기 · 풀기", () => {
    const one = eqToggleRoom(new Set(), eqRoomKey("b1", b1.rooms[0]));
    expect(eqBuildingCheck("b1", b1.rooms, one)).toBe("some");
    expect(eqToggleRoom(one, eqRoomKey("b1", b1.rooms[0])).size).toBe(0);
  });
  it("건물의 객실 전체 선택 — 일부만 골랐으면 모두 고르고, 모두 골랐으면 모두 푼다", () => {
    const some = new Set([eqRoomKey("b1", b1.rooms[0]), eqRoomKey("b2", buildings[1].rooms[0])]);
    const all = eqToggleBuilding(some, "b1", b1.rooms);
    expect(eqBuildingCheck("b1", b1.rooms, all)).toBe("all");
    const none = eqToggleBuilding(all, "b1", b1.rooms);
    expect(eqBuildingCheck("b1", b1.rooms, none)).toBe("none");
    // 다른 건물 선택은 그대로.
    expect(none.has(eqRoomKey("b2", buildings[1].rooms[0]))).toBe(true);
  });
  it("객실 없는 건물은 고를 것이 없다", () => {
    expect(eqBuildingCheck("b3", [], new Set(["b3/x"]))).toBe("none");
  });
  it("표에서 사라진 객실은 선택에서 빠진다", () => {
    const picked = eqSelectedRooms(buildings, new Set(["b1/101", "b1/gone", "b2/201"]));
    expect(picked.map((entry) => `${entry.buildingId}/${entry.room.key}`)).toEqual(["b1/101", "b2/201"]);
  });
});

describe("eqApply · eqSetInput · eqUndoInputs", () => {
  const targets = [
    { buildingId: "b1", roomKey: "101" },
    { buildingId: "b1", roomKey: "102" },
    { buildingId: "b1", roomKey: "103" },
  ];
  it("AI 가 넣은 값을 반대로 고치면 사람 값이 되고 그 자료가 「자료와 다름」으로 남는다", () => {
    const next = eqApply(buildings, "washer", "absent", targets);
    const c = eqCell(next[0].rooms[0].cells, "washer");
    expect(c).toMatchObject({ value: "absent", origin: "human", evidence: null, conflict: { value: "present", evidence } });
    // 같은 값으로 정하면 다름이 없다.
    expect(eqCell(eqApply(buildings, "washer", "present", targets)[0].rooms[0].cells, "washer").conflict).toBeNull();
    // 이미 다르던 칸을 자료와 같은 값으로 고치면 다름이 풀린다.
    expect(eqCell(eqApply(buildings, "washer", "present", targets)[0].rooms[2].cells, "washer").conflict).toBeNull();
  });
  it("안 바뀐 건물 · 객실은 같은 객체, 원본은 그대로", () => {
    const next = eqApply(buildings, "washer", "absent", [targets[0]]);
    expect(next[1]).toBe(buildings[1]);
    expect(next[0].rooms[1]).toBe(buildings[0].rooms[1]);
    expect(eqCell(buildings[0].rooms[0].cells, "washer").origin).toBe("ai");
  });
  it("건물 칸과 미확인으로 되돌리기", () => {
    const next = eqApply(buildings, "elevator", null, [{ buildingId: "b1", roomKey: null }]);
    expect(eqCell(next[0].cells, "elevator")).toMatchObject({ value: null, origin: null });
    expect(next[0].rooms).toBe(buildings[0].rooms);
  });
  it("서버 입력 — 객실 줄마다 roomIds 묶음, 건물 칸은 buildingId", () => {
    expect(eqSetInput(buildings, "washer", "present", [...targets, { buildingId: "b1", roomKey: "gone" }])).toEqual({
      kindKey: "washer",
      value: "present",
      targets: [{ roomIds: ["id-101"] }, { roomIds: ["id-102"] }, { roomIds: ["id-103a", "id-103b"] }],
    });
    expect(eqSetInput(buildings, "elevator", "absent", [{ buildingId: "b2", roomKey: null }]).targets).toEqual([{ buildingId: "b2" }]);
  });
  it("되돌리기 — 사람이 정했던 칸은 그 값으로, AI · 미확인이던 칸은 미확인으로", () => {
    const inputs = eqUndoInputs(buildings, "washer", targets);
    expect(inputs).toEqual([
      { kindKey: "washer", value: null, targets: [{ roomIds: ["id-101"] }, { roomIds: ["id-102"] }] },
      { kindKey: "washer", value: "absent", targets: [{ roomIds: ["id-103a", "id-103b"] }] },
    ]);
  });
  it("이미 사람이 같은 값으로 정한 칸은 보내지 않는다", () => {
    expect(eqChangedTargets(buildings, "washer", "absent", targets).map((target) => target.roomKey)).toEqual(["101", "102"]);
    // AI 가 넣은 같은 값은 사람이 확인하는 것이라 보낸다.
    expect(eqChangedTargets(buildings, "washer", "present", [targets[0]])).toHaveLength(1);
    // 미확인으로 — 사람 값이 있는 칸만.
    expect(eqChangedTargets(buildings, "washer", null, targets).map((target) => target.roomKey)).toEqual(["103"]);
  });
});

describe("오류 · 자동 입력 막힘", () => {
  it("모르는 오류 키는 failed", () => {
    expect(eqErrorKey("links_full")).toBe("links_full");
    expect(eqErrorKey("whatever")).toBe("failed");
  });
  it("동의 없음 · AI 꺼짐", () => {
    expect(eqFillBlock(null, false)).toBeNull();
    expect(eqFillBlock(null, true)).toBe("consent");
    expect(eqFillBlock("consent_required", false)).toBe("consent");
    expect(eqFillBlock("ai_disabled", true)).toBe("ai_off");
    expect(eqFillBlock("busy", false)).toBeNull();
  });
});

describe("검토 패널 객실 고르기", () => {
  const rooms = buildings[0].rooms;
  const base = { rooms, topicKey: "towels", items: [] as KbItemSummary[] };
  it("고른 줄의 판매 유닛을 모두 펼친다", () => {
    expect(pickRoomIds(rooms, new Set(["101", "103"]))).toEqual(["id-101", "id-103a", "id-103b"]);
  });
  it("안 고름 · 회사 공통 · 건물 전체", () => {
    expect(kbApproveTarget({ ...base, place: "", mode: "rooms", picked: new Set(["101"]) })).toEqual({ kind: "none" });
    // 회사 공통은 객실 선택 상태가 남아 있어도 회사 공통.
    expect(kbApproveTarget({ ...base, place: "org", mode: "rooms", picked: new Set(["101"]) })).toEqual({ kind: "org" });
    expect(kbApproveTarget({ ...base, place: "b1", mode: "building", picked: new Set(["101"]) })).toEqual({ kind: "building", buildingId: "b1" });
  });
  it("객실 선택 — 하나도 안 고르면 승인 못 함", () => {
    expect(kbApproveTarget({ ...base, place: "b1", mode: "rooms", picked: new Set() })).toMatchObject({ kind: "rooms", blocked: "empty", roomIds: [] });
    expect(kbApproveTarget({ ...base, place: "b1", mode: "rooms", picked: new Set(["101", "103"]) })).toEqual({
      kind: "rooms",
      buildingId: "b1",
      roomIds: ["id-101", "id-103a", "id-103b"],
      rows: 2,
      blocked: null,
      taken: [],
    });
  });
  it("한도를 넘거나 고른 객실에 이미 승인 답이 있으면 막는다", () => {
    const many = Array.from({ length: KB_APPROVE_MAX_ROOMS + 1 }, (_, i) => room(`r${i}`, `r${i}`, {}));
    expect(kbApproveTarget({ ...base, rooms: many, place: "b1", mode: "rooms", picked: new Set(many.map((entry) => entry.key)) })).toMatchObject({ blocked: "too_many" });
    const items = [item({ id: "r1", scope: "room", roomId: "id-103b" })];
    expect(kbApproveTarget({ ...base, items, place: "b1", mode: "rooms", picked: new Set(["103"]) })).toMatchObject({ blocked: "has_answer" });
    expect(kbApproveTarget({ ...base, items, place: "b1", mode: "rooms", picked: new Set(["101"]) })).toMatchObject({ blocked: null });
    // 다른 주제 · 끝난 답은 막지 않는다.
    expect(kbApproveTarget({ ...base, items: [item({ scope: "room", roomId: "id-103b", topicKey: "wifi" })], place: "b1", mode: "rooms", picked: new Set(["103"]) })).toMatchObject({
      blocked: null,
    });
  });
  it("바뀌는 답 — 건물 · 회사 승인만. 객실로 승인하면 건물 · 회사 답은 그대로", () => {
    const items = [item({ id: "org", scope: "org", buildingId: null }), item({ id: "bld" })];
    expect(kbReplacedItem({ kind: "org" }, "towels", items)?.id).toBe("org");
    expect(kbReplacedItem({ kind: "building", buildingId: "b1" }, "towels", items)?.id).toBe("bld");
    expect(kbReplacedItem({ kind: "building", buildingId: "b2" }, "towels", items)).toBeNull();
    expect(kbReplacedItem({ kind: "rooms", buildingId: "b1", roomIds: ["id-101"], rows: 1, blocked: null, taken: [] }, "towels", items)).toBeNull();
    expect(kbReplacedItem({ kind: "none" }, "towels", items)).toBeNull();
  });
  it("객실 검색", () => {
    expect(pickVisibleRooms(rooms, "").length).toBe(3);
    expect(pickVisibleRooms(rooms, "02").map((entry) => entry.key)).toEqual(["102"]);
  });
});

describe("화면 시험 지적(2026-12-23)", () => {
  const label = (building: EquipmentBuilding) => (building.id === "b1" ? "Arakicho A" : building.name);

  it("검색은 화면에 보이는 건물 이름 + 객실 이름으로, 대소문자 · 전각 반각 · 띄어쓰기 차이 없이", () => {
    expect(eqMatches("ＡＲＡＫＩＣＨＯ　１０１", ["Arakicho A", "101"])).toBe(true);
    expect(eqMatches("arakichoa", ["Arakicho A"])).toBe(true);
    expect(eqMatches("arakicho 999", ["Arakicho A", "101"])).toBe(false);
    // 건물 이름 + 객실 번호를 함께 쳐도 그 객실만 남는다.
    const rows = eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, query: "arakicho a 102" }, label);
    expect(rows.map((row) => [row.building.id, row.rooms.map((entry) => entry.key)])).toEqual([["b1", ["102"]]]);
    // 건물 이름만 치면 그 건물 객실 전부.
    expect(eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, query: "ARAKICHO" }, label)[0].rooms.length).toBe(3);
    // 저장된 이름(A동)으로도 찾는다.
    expect(eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, query: "a동" }, label).map((row) => row.building.id)).toEqual(["b1"]);
    expect(pickVisibleRooms(buildings[0].rooms, "１０２").map((entry) => entry.key)).toEqual(["102"]);
  });

  it("묶음 대상은 보이는 줄만 — 가려진 객실은 빠지고 그 수를 알려 준다", () => {
    const selected = new Set([eqRoomKey("b1", buildings[0].rooms[0]), eqRoomKey("b1", buildings[0].rooms[1]), eqRoomKey("b2", buildings[1].rooms[0])]);
    const all = eqBulkTargets(buildings, eqVisible(buildings, kinds, EQ_FILTER_ALL), selected);
    expect([all.picked.length, all.hidden]).toEqual([3, 0]);
    const narrowed = eqBulkTargets(buildings, eqVisible(buildings, kinds, { ...EQ_FILTER_ALL, query: "102" }), selected);
    expect(narrowed.picked.map((entry) => entry.room.key)).toEqual(["102"]);
    expect(narrowed.hidden).toBe(2);
    expect(eqBulkTargets(buildings, [], new Set()).picked).toEqual([]);
  });

  it("겹치는 저장: 앞 저장이 실패해도 뒤에 성공한 값은 그대로", () => {
    const t101 = { buildingId: "b1", roomKey: "101" };
    const t102 = { buildingId: "b1", roomKey: "102" };
    // 저장 1(101 금고 → 없음) 을 반영한 뒤, 저장 2(102 세탁기 → 있음) 가 이어서 반영됐다.
    const applied1 = eqApply(buildings, "safe", "absent", [t101]);
    const applied2 = eqApply(applied1, "washer", "present", [t102]);
    // 저장 1 실패 → 101 금고만 되돌아가고 102 세탁기는 남는다.
    const afterFail = eqRevert(applied2, applied1, buildings, "safe", [t101]);
    expect(eqCell(afterFail[0].rooms[0].cells, "safe").value).toBe("present");
    expect(eqCell(afterFail[0].rooms[1].cells, "washer").value).toBe("present");
    // 같은 칸을 뒤 저장이 다시 바꿨으면(101 금고 → 모름) 앞 저장의 실패가 그 값을 덮지 않는다.
    const applied3 = eqApply(applied1, "safe", null, [t101]);
    expect(eqCell(eqRevert(applied3, applied1, buildings, "safe", [t101])[0].rooms[0].cells, "safe").value).toBe(null);
    // 서버 값을 다시 읽어 표가 통째로 바뀐 뒤에도 덮지 않는다.
    const reloaded = structuredClone(applied1);
    expect(eqCell(eqRevert(reloaded, applied1, buildings, "safe", [t101])[0].rooms[0].cells, "safe").value).toBe("absent");
    // 건물 설비도 같은 규칙.
    const b1 = { buildingId: "b1", roomKey: null };
    const appliedB = eqApply(buildings, "elevator", "absent", [b1]);
    expect(eqCell(eqRevert(appliedB, appliedB, buildings, "elevator", [b1])[0].cells, "elevator").value).toBe("present");
  });

  it("실행 취소 결과: 전부 · 일부 · 실패를 가른다", () => {
    expect(eqUndoOutcome([{ ok: true }, { ok: true }])).toBe("ok");
    expect(eqUndoOutcome([{ ok: true }, { ok: false }])).toBe("partial");
    expect(eqUndoOutcome([{ ok: false }, { ok: false }])).toBe("failed");
    for (const locale of ["ko", "ja", "en"] as const) {
      const t = kbEquipmentDictionary[locale];
      expect(new Set([t.undone, t.undoPartial, t.undoFailed]).size).toBe(3);
    }
  });

  it("이미 답이 있는 객실만 짚어 준다 — 그 객실을 빼면 나머지는 승인할 수 있다", () => {
    const items = [item({ id: "r", scope: "room", roomId: "id-103b" })];
    const base = { place: "b1", mode: "rooms" as const, rooms: buildings[0].rooms, topicKey: "towels", items };
    const blocked = kbApproveTarget({ ...base, picked: new Set(["101", "103"]) });
    expect(blocked).toMatchObject({ blocked: "has_answer", taken: ["103"] });
    expect(kbApproveTarget({ ...base, picked: new Set(["101"]) })).toMatchObject({ blocked: null, taken: [], roomIds: ["id-101"] });
    for (const locale of ["ko", "ja", "en"] as const) {
      expect(kbEquipmentDictionary[locale].pick.roomHasAnswer).toContain("{rooms}");
      expect(kbEquipmentDictionary[locale].errors.ai_disabled.length).toBeGreaterThan(0);
      expect(kbEquipmentDictionary[locale].fillAiOff.length).toBeGreaterThan(0);
    }
    expect(eqErrorKey("ai_disabled")).toBe("ai_disabled");
    expect(eqFillBlock("ai_disabled", false)).toBe("ai_off");
  });
});

describe("가져온 곳", () => {
  const beds24 = { source: "beds24" as const, title: "Beds24", quote: "BATH_COMBO_TUB_SHOWER" };
  const both = cell({ value: "present", origin: "ai", evidence: beds24, also: [evidence] });
  const grid: EquipmentBuilding[] = [
    { id: "b1", name: "A", cells: { elevator: ai("present") }, rooms: [room("1", "1", { safe: both }), room("2", "2", { safe: human("present") }), room("3", "3", { safe: ai("present") }), room("4", "4", {})] },
  ];
  const rows = (source: "beds24" | "listing" | "human" | "reference") => eqVisible(grid, kinds, { ...EQ_FILTER_ALL, source }).flatMap((entry) => entry.rooms.map((r) => r.key));

  it("자동 입력한 값에만 적고, 두 곳이면 둘 다 적는다", () => {
    expect(eqCellSources(both)).toEqual(["beds24", "listing"]);
    expect(eqCellSources(human("present"))).toEqual([]);
    expect(eqCellSources(cell({ evidence: beds24, conflict: { value: "absent", evidence } }))).toEqual([]);
  });
  it("가져온 곳별로 세고 거른다", () => {
    expect(eqSourceCounts(grid)).toEqual([{ source: "beds24", n: 1 }, { source: "listing", n: 3 }]);
    expect(rows("beds24")).toEqual(["1"]);
    expect(rows("listing")).toEqual(["1", "3"]);
    expect(rows("human")).toEqual(["2"]);
    expect(rows("reference")).toEqual([]);
    expect(eqFilterActive({ ...EQ_FILTER_ALL, source: "beds24" })).toBe(true);
    expect(eqVisible(grid, kinds, { ...EQ_FILTER_ALL, source: "beds24", status: "unknown" })).toEqual([]);
  });
  it("상태와 함께 골라도 자료와 다른 칸 · 자료끼리 달라 미확인인 칸을 찾는다", () => {
    const split = [{ ...grid[0], rooms: [
      room("h", "h", { safe: cell({ value: "absent", origin: "human", conflict: { value: "present", evidence: beds24, also: [evidence] } }) }),
      room("u", "u", { safe: cell({ evidence: beds24, conflict: { value: "absent", evidence } }) }),
      room("n", "n", {}),
    ] }];
    const find = (status: "unknown" | "conflict", source: "beds24" | "listing" | "human") => eqVisible(split, kinds, { ...EQ_FILTER_ALL, status, source }).flatMap((entry) => entry.rooms.map((r) => r.key));
    expect(find("conflict", "beds24")).toEqual(["h", "u"]);
    expect(find("conflict", "listing")).toEqual(["h", "u"]);
    expect(find("conflict", "human")).toEqual(["h"]);
    expect(find("unknown", "beds24")).toEqual(["u"]);
  });
  it("필터에는 표에 있는 가져온 곳만", () => {
    expect(eqSourcesIn(grid)).toEqual(["beds24", "listing"]);
    expect(eqSourcesIn([])).toEqual([]);
  });
  it("직원이 반대로 고치면 자료 전부가 「자료와 다름」으로 남는다", () => {
    const next = eqApply(grid, "safe", "absent", [{ buildingId: "b1", roomKey: "1" }]);
    expect(next[0].rooms[0].cells.safe.conflict).toEqual({ value: "present", evidence: beds24, also: [evidence] });
  });
  it("항목 코드는 읽기 쉽게, 문장은 그대로", () => {
    expect(eqQuoteText("BATH_COMBO_TUB_SHOWER")).toBe("Bath combo tub shower");
    expect(eqQuoteText("Washer in unit")).toBe("Washer in unit");
    expect(eqQuoteText("TV")).toBe("TV");
  });
});
