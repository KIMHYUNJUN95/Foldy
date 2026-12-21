import { describe, expect, it } from "vitest";

import { buildingNameOf, findBuilding, matchBuilding, usesSelfCheckin } from "../buildings/model";
import { LOCALES } from "../i18n";
import { matchRoomCodes, sharedCodesOf } from "../kiosk/complete";
import { roomForm } from "../kiosk/rooms";
import { planSync, type ReservationRow } from "../sync/plan";
import { buildingRow, customer1Buildings, CUSTOMER1_PROPERTY_NAMES } from "./fixtures/buildings";
import {
  LEGACY_BUILDING_KEYS,
  LEGACY_BUILDING_NAMES,
  LEGACY_EXCLUDED_PROPERTY_KEYS,
  LEGACY_GUEST_KEYBOX_BUILDINGS,
  legacyBuildingKeyOf,
  legacyCanonicalNameOf,
  legacyRoomForm,
} from "./fixtures/legacy-rules";
import { toCheckinBuilding } from "../buildings/model";

// 같은 결과 시험(0-D ⑤ S3-2): 코드에 박혀 있던 옛 규칙(고정 사본)과 건물 데이터로 푸는 새 규칙이 고객 1번의 건물 · 방 이름 전부에서 같은 답을 내는지.
const ORG = "org-1";
const buildings = customer1Buildings(ORG);
const building = (key: string) => findBuilding(buildings, key)!;

// 예약의 건물 이름 — 시드 대조 말뭉치 + Beds24 숙소 이름(방 링크 시드 `202610020002`) + 옛 표의 이름 조각.
const PROPERTY_NAMES = [
  ...CUSTOMER1_PROPERTY_NAMES,
  "Arakicho A", "Arakicho B", "Kabukicho", "Okubo_A (B棟)", "Okubo_B (A棟)", "Okubo_C (kr)", "Sano", "STAY ARI Apartment Hotel", "Takadanobaba",
  "Okubo AB棟", "Okubo BA棟", "오쿠보 AB동", "오쿠보 BA동", "오쿠보 A", "大久保B", "아라키초 B", "가부키초 호텔", "高田馬場 2", "stay ari apartment hotel", "",
];

// 예약의 방 이름(방 링크 시드 `202610020002` 의 방 전부) + 번호표 쪽 표기(접은 이름 · 층 표기).
const range = (prefix: string, numbers: number[], suffix = "") => numbers.map((n) => `${prefix}${n}${suffix}`);
const ARAKICHO_A = [201, 202, 301, 302, 401, 402, 501, 502, 602, 701, 702];
const KABUKICHO = [202, 203, 302, 303, 402, 403, 502, 603, 802, 803];
const STAY_ARI = [101, 102, 103, 105, 106, 107, 108, 109, 110, 201, 202, 203, 205, 206, 207, 208, 209, 210, 302, 303, 305, 306, 307, 308, 309, 310];
const FLOORS = [2, 3, 4, 5, 6, 7, 8, 9];
const ROOM_LABELS: Record<string, string[]> = {
  arakicho_a: [...range("", ARAKICHO_A), ...range("", ARAKICHO_A, "_2"), "401_2_2", " 201 "],
  arakicho_b: [...range("Ab", [101, 102, 201, 202, 301, 302, 401, 402]), ...range("", [101, 102, 201, 202, 301, 302, 401, 402]), "AB101", "ab101"],
  kabukicho: [...range("K", KABUKICHO), ...range("", KABUKICHO, "#"), ...range("", KABUKICHO)],
  okubo_a: ["오쿠보A", "ファミリー"],
  okubo_b: ["ファミリー", "오쿠보B"],
  okubo_c: ["오쿠보 2-1", "1-13-1-2", "OkuboCC", "오쿠보C"],
  sano: ["別荘"],
  stay_ari: [...range("O", STAY_ARI), ...range("", STAY_ARI)],
  takadanobaba: [...range("", FLOORS), ...range("", FLOORS, "f"), ...range("", FLOORS, "F"), "401_2", "401-2"],
};

describe("같은 결과 — 건물 판별", () => {
  it("fixture 의 건물 키가 옛 표와 같다", () => {
    expect(buildings.map((b) => b.key).sort()).toEqual([...LEGACY_BUILDING_KEYS].sort());
  });

  it.each(PROPERTY_NAMES)("건물 이름 %j", (name) => {
    expect(matchBuilding(buildings, name)?.key ?? null).toBe(legacyBuildingKeyOf(name));
  });

  it("기준 이름(출입 번호 표를 잇는 이름)이 옛 표와 같다", () => {
    for (const key of LEGACY_BUILDING_KEYS) expect(building(key).canonicalName).toBe(legacyCanonicalNameOf(key));
  });
});

describe("같은 결과 — 방 이름", () => {
  const cases = Object.entries(ROOM_LABELS).flatMap(([key, labels]) => labels.map((label) => [key, label] as const));
  it.each(cases)("%s %j", (key, label) => {
    expect(roomForm(building(key), label)).toEqual(legacyRoomForm(key, label));
  });

  it("방 이름이 전부 들어 있다(건물 9곳)", () => {
    expect(Object.keys(ROOM_LABELS).sort()).toEqual([...LEGACY_BUILDING_KEYS].sort());
    expect(cases.length).toBeGreaterThan(150);
  });

  it("번호표와 맞춘 결과도 같다 — 접은 이름으로 적힌 번호표", () => {
    for (const [key, labels] of Object.entries(ROOM_LABELS)) {
      const access = [...new Set(labels.map((label) => legacyRoomForm(key, label).matchKey))].map((roomLabel, index) => ({ roomLabel, code: `code-${index}` }));
      const expected = new Map(access.map((entry) => [entry.roomLabel, entry.code]));
      for (const row of matchRoomCodes(building(key), labels, access)) {
        const old = legacyRoomForm(key, labels.find((label) => legacyRoomForm(key, label).display === row.label)!);
        expect(row).toEqual({ label: old.display, code: expected.get(old.matchKey), unit_name: old.unitName });
      }
    }
  });
});

describe("같은 결과 — 열쇠함 · 숙박 만들기 · 화면 이름", () => {
  const sharedAccess = [
    { labelKey: "doorPassword", code: "d" },
    { labelKey: "keyBox", code: "k" },
    { labelKey: "keyBoxPassword", code: "p" },
  ];
  it.each(LEGACY_BUILDING_KEYS)("%s", (key) => {
    const keyBox = sharedCodesOf(sharedAccess, building(key).guestKeyboxVisible).some((code) => code.label_key.startsWith("keyBox"));
    expect(keyBox).toBe(LEGACY_GUEST_KEYBOX_BUILDINGS.includes(key));
    expect(usesSelfCheckin(building(key))).toBe(!LEGACY_EXCLUDED_PROPERTY_KEYS.has(key));
    for (const locale of LOCALES) expect(buildingNameOf(building(key), locale)).toBe(LEGACY_BUILDING_NAMES[locale][key]);
  });
});

describe("다른 회사", () => {
  const resv = (over: Partial<ReservationRow>): ReservationRow => ({
    id: "r1",
    organization_id: ORG,
    original_reservation_id: "HM1",
    property_name: "가부키초",
    room_label: "K202",
    check_in_date: "2026-11-05",
    check_out_date: "2026-11-07",
    status: "confirmed",
    raw_payload: { numAdult: 2 },
    ...over,
  });

  it("건물이 없는 회사(첫날) — 아무 건물도 맞지 않고 숙박을 만들지 않는다", () => {
    expect(matchBuilding([], "가부키초")).toBeNull();
    const plan = planSync([resv({ organization_id: "org-empty" })], [], [], "2026-11-02", new Map([[ORG, buildings]]));
    expect(plan.inserts).toHaveLength(0);
    expect(plan.unknownProperty).toBe(1);
    // 건물 줄을 못 찾아도 방 이름은 공용 규칙으로 접힌다 — 열쇠함 번호는 닫힌다.
    expect(roomForm(null, "K202")).toEqual({ display: "202", matchKey: "202", unitName: false });
  });

  it("같은 건물 키를 쓰는 다른 회사 — 자기 건물 줄의 규칙만 따른다", () => {
    const other = [
      toCheckinBuilding(buildingRow("org-2", "kabukicho", { canonical_name: "Harbor House", name_en: "Harbor House", whole_unit: true, guest_keybox_visible: true, room_label_aliases: { K202: "Penthouse" } })),
      toCheckinBuilding(buildingRow("org-2", "annex", { canonical_name: "Annex", checkin_enabled: false })),
    ];
    const byOrg = new Map([[ORG, buildings], ["org-2", other]]);
    const plan = planSync(
      [
        resv({}),
        resv({ id: "r2", organization_id: "org-2", original_reservation_id: "HM2", property_name: "Harbor House" }),
        resv({ id: "r3", organization_id: "org-2", original_reservation_id: "HM3", property_name: "가부키초" }),
        resv({ id: "r4", organization_id: "org-2", original_reservation_id: "HM4", property_name: "Annex" }),
      ],
      [],
      [],
      "2026-11-02",
      byOrg,
    );
    expect(plan.inserts.map((stay) => [stay.organization_id, stay.property_key])).toEqual([[ORG, "kabukicho"], ["org-2", "kabukicho"]]);
    expect(plan.unknownProperty).toBe(1);
    expect(plan.excludedProperty).toBe(1);

    expect(roomForm(findBuilding(other, "kabukicho"), "K202")).toEqual({ display: "Harbor House", matchKey: "HARBORHOUSE", unitName: true });
    expect(roomForm(building("kabukicho"), "K202").display).toBe("202");
    expect(findBuilding(other, "kabukicho")!.guestKeyboxVisible).toBe(true);
    expect(building("kabukicho").guestKeyboxVisible).toBe(false);
  });
});
