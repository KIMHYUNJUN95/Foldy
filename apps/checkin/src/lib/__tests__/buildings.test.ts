import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { clearBuildingCache, loadOrgBuildings, readBuildingsByOrg, readOrgBuildings } from "../buildings/load";
import { buildingNameOf, matchBuilding, toCheckinBuilding, usesSelfCheckin } from "../buildings/model";
import { matchRoomCodes } from "../kiosk/complete";
import { roomForm } from "../kiosk/rooms";
import type { CheckinServiceClient } from "../supabase/service";
import { fakeCheckinDb } from "./fake-checkin-db";
import { buildingRow } from "./fixtures/buildings";

const make = (key: string, over: Record<string, unknown> = {}) => toCheckinBuilding(buildingRow("org-1", key, over));
const asDb = (db: unknown) => db as CheckinServiceClient;

describe("건물 판별", () => {
  it("이름 칸은 통째로 같을 때만, 별칭은 들어 있으면 맞는다", () => {
    const list = [make("a", { canonical_name: "A", name_en: "Riverside" }), make("b", { canonical_name: "B동", name_aliases: ["harbor"] })];
    expect(matchBuilding(list, " riverside ")?.key).toBe("a");
    expect(matchBuilding(list, "Riverside Annex")).toBeNull();
    expect(matchBuilding(list, "Banana House")).toBeNull();
    expect(matchBuilding(list, "Harbor (2F)")?.key).toBe("b");
    expect(matchBuilding(list, "  ")).toBeNull();
  });

  it("여러 건물이 맞으면 가장 길게 맞은 쪽, 같으면 순서가 앞선 쪽", () => {
    const list = [
      make("east", { sort_order: 10, name_aliases: ["shinjuku"] }),
      make("east2", { sort_order: 20, name_aliases: ["shinjukueast"] }),
      make("twin", { sort_order: 5, name_aliases: ["shinjuku"] }),
    ];
    expect(matchBuilding(list, "Shinjuku East 201")?.key).toBe("east2");
    expect(matchBuilding(list, "Shinjuku")?.key).toBe("twin");
  });

  it("같은 점수면 셀프 체크인을 쓰는 건물이 먼저 — 보관 · 꺼진 건물이 활성 건물을 가리지 않는다", () => {
    const list = [
      make("old", { sort_order: 1, status: "archived", name_aliases: ["harbor"] }),
      make("off", { sort_order: 2, checkin_enabled: false, name_aliases: ["harbor"] }),
      make("live", { sort_order: 9, name_aliases: ["harbor"] }),
    ];
    expect(matchBuilding(list, "Harbor House")?.key).toBe("live");
    expect(matchBuilding(list.slice(0, 2), "Harbor House")?.key).toBe("old");
    // 더 길게 맞은 쪽이 여전히 먼저다.
    expect(matchBuilding([...list, make("old2", { status: "archived", name_aliases: ["harborhouse"] })], "Harbor House")?.key).toBe("old2");
  });

  it("추가 언어 이름(extra_names)도 통째로 같으면 맞는다", () => {
    expect(matchBuilding([make("a", { extra_names: { "zh-Hans": "海港之家" } })], "海港之家")?.key).toBe("a");
  });

  it("숙박을 만드는 건물: 활성 + 셀프 체크인 켬 + 현장 운영 제외 아님", () => {
    expect(usesSelfCheckin(make("a"))).toBe(true);
    expect(usesSelfCheckin(make("a", { checkin_enabled: false }))).toBe(false);
    expect(usesSelfCheckin(make("a", { operational_excluded: true }))).toBe(false);
    expect(usesSelfCheckin(make("a", { status: "archived" }))).toBe(false);
  });

  it("이름: 그 언어 → 영어 → 기준 이름", () => {
    const full = make("a", { canonical_name: "기준", name_ko: "한글", name_ja: "日本語", name_en: "English", extra_names: { "zh-Hans": "中文" } });
    expect(["ko", "ja", "en", "zh-Hans", "fr"].map((locale) => buildingNameOf(full, locale))).toEqual(["한글", "日本語", "English", "中文", "English"]);
    const bare = make("a", { canonical_name: "기준", name_en: "English" });
    expect(["ko", "ja", "zh-Hans"].map((locale) => buildingNameOf(bare, locale))).toEqual(["English", "English", "English"]);
    expect(buildingNameOf(make("a", { canonical_name: "기준" }), "ja")).toBe("기준");
  });
});

describe("방 이름 공용 규칙", () => {
  const plain = make("a");
  it("기호 · 판매 줄 꼬리 · 건물 코드 접두어를 뗀다", () => {
    expect(roomForm(plain, "202#").display).toBe("202");
    expect(roomForm(plain, "401_2_2").display).toBe("401");
    expect(roomForm(plain, "Ab101").display).toBe("101");
    expect(roomForm(plain, "2f").matchKey).toBe(roomForm(plain, "2").matchKey);
  });
  it("하이픈 번호 · 글자 이름은 그대로 — 서로 다른 방이 하나로 접히지 않는다", () => {
    expect(roomForm(plain, "3-201").matchKey).not.toBe(roomForm(plain, "3-202").matchKey);
    expect(roomForm(plain, "A_1").display).toBe("A_1");
    expect(roomForm(plain, "別荘").display).toBe("別荘");
    expect(roomForm(plain, "#").display).toBe("#");
  });
  it("예외 표가 공용 규칙보다 먼저, 독채가 그보다 먼저", () => {
    const aliased = make("a", { room_label_aliases: { "201_2": "201B" } });
    expect(roomForm(aliased, "201_2").display).toBe("201B");
    expect(roomForm(aliased, "201").display).toBe("201");
    const whole = make("a", { canonical_name: "Villa", whole_unit: true, room_label_aliases: { "201_2": "201B" } });
    expect(roomForm(whole, "201_2")).toEqual({ display: "Villa", matchKey: "VILLA", unitName: true });
  });
});

describe("번호표 맞추기 — 접은 이름이 겹치는 방", () => {
  const plain = make("a");
  const codes = (rooms: string[], access: Array<[string, string]>) =>
    matchRoomCodes(plain, rooms, access.map(([roomLabel, code]) => ({ roomLabel, code })));

  it("A101 · B101 — 자기 방 번호만 나가고 이름도 접지 않는다", () => {
    const access: Array<[string, string]> = [["A101", "x"], ["B101", "y"]];
    expect(codes(["B101"], access)).toEqual([{ label: "B101", code: "y", unit_name: false }]);
    expect(codes([" b101 "], access)).toEqual([{ label: "b101", code: "y", unit_name: false }]);
    expect(codes(["A101", "B101"], access)).toEqual([
      { label: "A101", code: "x", unit_name: false },
      { label: "B101", code: "y", unit_name: false },
    ]);
  });

  it("겹치는 키로는 맞추지 않는다 — 정확히 같은 줄이 없으면 닫힌다", () => {
    expect(codes(["C101"], [["A101", "x"], ["B101", "y"]])).toEqual([{ label: "C101", code: null, unit_name: false }]);
    expect(codes(["101"], [["A101", "x"], ["B101", "y"]])).toEqual([{ label: "101", code: null, unit_name: false }]);
    expect(codes(["201"], [["201_1", "x"], ["201_2", "y"]])).toEqual([{ label: "201", code: null, unit_name: false }]);
    expect(codes(["201_2"], [["201_1", "x"], ["201_2", "y"]])).toEqual([{ label: "201_2", code: "y", unit_name: false }]);
    expect(codes(["3F"], [["3", "x"], ["3F", "y"]])).toEqual([{ label: "3F", code: "y", unit_name: false }]);
    expect(codes(["3"], [["3", "x"], ["3F", "y"]])).toEqual([{ label: "3", code: "x", unit_name: false }]);
    expect(codes(["3f"], [["3", "x"], ["3F", "y"]])).toEqual([{ label: "3f", code: "y", unit_name: false }]);
  });

  it("겹쳐도 번호가 같으면 한 방으로 본다 · 겹치지 않으면 전처럼 접어 맞춘다", () => {
    expect(codes(["K202"], [["202", "x"], ["202#", "x"]])).toEqual([{ label: "202", code: "x", unit_name: false }]);
    expect(codes(["201", "201_2"], [["201", "x"]])).toEqual([{ label: "201", code: "x", unit_name: false }]);
    expect(codes(["2"], [["2f", "x"], ["3f", "y"]])).toEqual([{ label: "2", code: "x", unit_name: false }]);
  });

  it("독채 — 번호표 줄이 여럿이고 번호가 다르면 정확히 같은 줄만", () => {
    const villa = make("a", { canonical_name: "Villa", whole_unit: true });
    const access = [{ roomLabel: "East", code: "x" }, { roomLabel: "West", code: "y" }];
    expect(matchRoomCodes(villa, ["West"], access)).toEqual([{ label: "Villa", code: "y", unit_name: true }]);
    expect(matchRoomCodes(villa, ["Family"], access)).toEqual([{ label: "Villa", code: null, unit_name: true }]);
    expect(matchRoomCodes(villa, ["Family"], [access[0]])).toEqual([{ label: "Villa", code: "x", unit_name: true }]);
  });
});

describe("건물 읽기", () => {
  beforeEach(() => clearBuildingCache());

  it("그 회사 건물만 순서대로 읽는다", async () => {
    const db = fakeCheckinDb({
      buildings: [buildingRow("org-1", "b", { sort_order: 2 }), buildingRow("org-2", "a"), buildingRow("org-1", "a", { sort_order: 1 })],
    });
    expect((await loadOrgBuildings(asDb(db), "org-1")).map((b) => [b.organizationId, b.key])).toEqual([["org-1", "a"], ["org-1", "b"]]);
    expect(await loadOrgBuildings(asDb(db), "org-empty")).toEqual([]);
  });

  it("60초 동안 다시 읽지 않고, 지나면 다시 읽는다", async () => {
    const db = fakeCheckinDb({ buildings: [buildingRow("org-1", "a")] });
    expect(await loadOrgBuildings(asDb(db), "org-1", 0)).toHaveLength(1);
    db.tables.buildings.push(buildingRow("org-1", "b"));
    expect(await loadOrgBuildings(asDb(db), "org-1", 59_999)).toHaveLength(1);
    expect(await loadOrgBuildings(asDb(db), "org-1", 60_000)).toHaveLength(2);
  });

  it("캐시 없이 읽기 — 바뀐 값을 바로 본다(번호를 내보내는 곳)", async () => {
    const db = fakeCheckinDb({ buildings: [buildingRow("org-1", "a", { guest_keybox_visible: true }), buildingRow("org-2", "a")] });
    expect((await loadOrgBuildings(asDb(db), "org-1", 0))[0].guestKeyboxVisible).toBe(true);
    db.tables.buildings[0].guest_keybox_visible = false;
    expect((await loadOrgBuildings(asDb(db), "org-1", 1))[0].guestKeyboxVisible).toBe(true);
    const fresh = await readOrgBuildings(asDb(db), "org-1");
    expect(fresh.map((b) => [b.organizationId, b.guestKeyboxVisible])).toEqual([["org-1", false]]);
  });

  it("읽기에 실패하면 던지고, 실패를 기억하지 않는다", async () => {
    const db = fakeCheckinDb({ buildings: [buildingRow("org-1", "a")] });
    db.hooks.selectError = (table) => (table === "buildings" ? { code: "XX000", message: "down" } : null);
    await expect(loadOrgBuildings(asDb(db), "org-1")).rejects.toThrow("buildings 읽기 실패");
    await expect(readBuildingsByOrg(asDb(db), ["org-1"])).rejects.toThrow("buildings 읽기 실패");
    db.hooks.selectError = null;
    expect(await loadOrgBuildings(asDb(db), "org-1")).toHaveLength(1);
  });

  it("여러 회사를 회사별로 나눠 준다 — 건물이 없는 회사는 빈 목록", async () => {
    const db = fakeCheckinDb({ buildings: [buildingRow("org-1", "a"), buildingRow("org-2", "a"), buildingRow("org-3", "a")] });
    const byOrg = await readBuildingsByOrg(asDb(db), ["org-1", "org-2", "org-empty"]);
    expect([...byOrg.keys()]).toEqual(["org-1", "org-2", "org-empty"]);
    expect(byOrg.get("org-1")!.map((b) => b.organizationId)).toEqual(["org-1"]);
    expect(byOrg.get("org-empty")).toEqual([]);
    expect(await readBuildingsByOrg(asDb(db), [])).toEqual(new Map());
  });
});
