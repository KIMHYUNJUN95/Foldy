import { describe, expect, it } from "vitest";
import {
  getCanonicalPropertyName,
  getCanonicalRoomLabel,
  getDisplayRoomLabel,
  getDisplaySessionRoomLabel,
  isExcludedOperationalRoom,
  operationalRoomAliasOf,
} from "@/lib/room-label-normalization";
import { TEST_BUILDING_ORDER as CALENDAR_BUILDING_ORDER, TEST_BUILDING_RECORDS } from "./fixtures/building-catalog";

/**
 * 방 이름은 **저장값과 표시값이 다르다** (2026-09-11).
 *
 * `rooms` 의 `UNIQUE (organization_id, room_label)` 때문에 방 이름이 조직 전체에서 유일해야 하고,
 * 아라키초A 가 맨 번호를 선점한 탓에 나중에 붙은 건물은 접두어로 피해 왔다(`AB101`, `K202`, `O102`).
 * 현장에서는 그냥 「101호」다. 그래서 표시 계층에서만 뗀다.
 *
 * 이 테스트가 지키는 것은 두 가지다 — 떼야 할 것을 떼는가, **떼면 안 되는 것을 남기는가.**
 */
describe("getDisplayRoomLabel — 건물 접두어는 표시에서만 뗀다", () => {
  it("스테이아리 O 를 뗀다", () => {
    expect(getDisplayRoomLabel("STAY ARI Apartment Hotel", "O102")).toBe("102");
    expect(getDisplayRoomLabel("STAY ARI Apartment Hotel", "O310")).toBe("310");
  });

  it("아라키초B AB 를 뗀다", () => {
    expect(getDisplayRoomLabel("아라키초B", "AB101")).toBe("101");
    expect(getDisplayRoomLabel("Arakicho B", "AB402")).toBe("402");
  });

  it("아라키초 _N 접미사를 먼저 떼고 접두어를 뗀다", () => {
    // 순서가 뒤집히면 "AB101_2" 가 접두어 규칙(뒤가 전부 숫자)에 안 걸려 그대로 남는다.
    expect(getDisplayRoomLabel("아라키초B", "AB101_2")).toBe("101");
    expect(getDisplayRoomLabel("아라키초A", "402_2")).toBe("402");
    // `_N` 이 두 번 붙은 경우 (2026-09-16). Beds24 는 아라키초A 401호의 두 번째 유닛을
    // `401_2` 라고 부르는데 그 라벨을 **다카다노바바 556719** 가 이미 쓰고 있어
    // (라벨 유니크는 건물별이 아니라 조직 전체) 동기화가 `_2` 를 한 번 더 붙였다.
    // 저장값은 그대로 두고 여기서 뗀다 — 라벨을 바꾸면 청소 기록·예약 매칭이 끊긴다.
    expect(getDisplayRoomLabel("아라키초A", "401_2_2")).toBe("401");
  });

  it("접두어가 없던 건물은 그대로다", () => {
    expect(getDisplayRoomLabel("아라키초A", "201")).toBe("201");
    expect(getDisplayRoomLabel("다카다노바바", "9")).toBe("9");
  });

  it("가부키초는 이미 정규화 단계에서 숫자만 남는다", () => {
    expect(getCanonicalRoomLabel("Kabukicho", "K202")).toBe("202");
    expect(getCanonicalRoomLabel("Kabukicho", "203#")).toBe("203");
  });

  it("뒤가 숫자가 아니면 접두어가 아니라 이름이므로 건드리지 않는다", () => {
    // Okubo_C 의 실제 방 이름. 여기서 "CC" 를 떼면 방을 못 찾는다.
    expect(getDisplayRoomLabel("Okubo_C (kr)", "OkuboCC")).toBe("OkuboCC");
    expect(getDisplayRoomLabel("오쿠보A", "오쿠보A")).toBe("오쿠보A");
    expect(getDisplayRoomLabel("Sano", "別荘")).toBe("別荘");
  });

  it("접두어를 떼도 한 건물 안에서 방이 겹치지 않는다", () => {
    // 겹치면 두 방이 한 줄로 합쳐져 청소·예약이 섞인다.
    const stayAri = [
      "O101", "O102", "O103", "O105", "O106", "O107", "O108", "O109", "O110",
      "O201", "O202", "O203", "O205", "O206", "O207", "O208", "O209", "O210",
      "O302", "O303", "O305", "O306", "O307", "O308", "O309", "O310",
    ];
    const displayed = stayAri.map((label) => getDisplayRoomLabel("STAY ARI Apartment Hotel", label));
    expect(new Set(displayed).size).toBe(stayAri.length);

    const arakichoB = ["AB101", "AB102", "AB201", "AB202", "AB301", "AB302", "AB401", "AB402"];
    const displayedB = arakichoB.map((label) => getDisplayRoomLabel("아라키초B", label));
    expect(new Set(displayedB).size).toBe(arakichoB.length);
  });

  it("건물이 다르면 같은 번호로 보여도 저장값은 그대로 구분된다", () => {
    // 이 프로젝트가 접두어를 붙였던 이유 그 자체. 화면에는 둘 다 "201" 이지만
    // 묶음 키는 「건물+방」 쌍이라 합쳐지지 않는다.
    expect(getDisplayRoomLabel("STAY ARI Apartment Hotel", "O201")).toBe("201");
    expect(getDisplayRoomLabel("아라키초A", "201")).toBe("201");
  });
});

describe("getDisplaySessionRoomLabel — 건물명은 남기고 방 번호만 다듬는다", () => {
  it("청소 세션 라벨에도 같은 규칙이 적용된다", () => {
    expect(getDisplaySessionRoomLabel("아라키초B AB101")).toBe("아라키초B 101");
    expect(getDisplaySessionRoomLabel("아라키초A 201_2")).toBe("아라키초A 201");
  });

  it("건물명만 있는 오쿠보 라벨은 그대로다", () => {
    expect(getDisplaySessionRoomLabel("오쿠보A")).toBe("오쿠보A");
  });
});

/**
 * 캘린더 건물 순서.
 *
 * 계약: 회사 건물 카탈로그 `sort_order`(0-D ②) — 여기선 고객 1번 시드(scripts/dev/buildings-seed-data.ts)로 묶는다.
 *
 * **목록에 없는 건물은 조용히 가나다순으로 뒤에 붙는다.** 전에 스테이아리와 사노가
 * 그래서 오쿠보 뒤로 밀려 있었다 — 아무도 에러를 보지 못했다. 건물이 늘 때 여기서 잡는다.
 */
describe("CALENDAR_BUILDING_ORDER", () => {
  it("시드 건물이 하나도 빠지지 않는다", () => {
    const missing = TEST_BUILDING_RECORDS.map((building) => building.canonicalName).filter(
      (name) => !CALENDAR_BUILDING_ORDER.includes(name),
    );
    expect(missing).toEqual([]);
  });

  it("정규화가 돌려주는 이름이 전부 목록에 있다", () => {
    // `getCanonicalPropertyName` 이 매핑하는 8개 + 매핑 없이 통과하는 스테이아리.
    const canonical = [
      "Arakicho A",
      "Arakicho B",
      "Kabukicho",
      "Takadanobaba",
      "Okubo_A (B棟)",
      "Okubo_B (A棟)",
      "Okubo_C (kr)",
      "Sano",
      "STAY ARI Apartment Hotel",
    ].map((name) => getCanonicalPropertyName(name));
    const missing = canonical.filter((name) => !CALENDAR_BUILDING_ORDER.includes(name));
    expect(missing).toEqual([]);
  });

  it("스테이아리는 가부키초 바로 뒤, 사노는 맨 뒤다 (2026-09-25 사용자 확인)", () => {
    const order = [...CALENDAR_BUILDING_ORDER];
    expect(order[order.indexOf("가부키초") + 1]).toBe("STAY ARI Apartment Hotel");
    expect(order[order.length - 1]).toBe("사노");
  });

  it("중복이 없다 — 중복이면 indexOf 가 앞엣것만 보고 뒤는 죽은 줄이 된다", () => {
    expect(new Set(CALENDAR_BUILDING_ORDER).size).toBe(CALENDAR_BUILDING_ORDER.length);
  });
});

describe("operationalRoomAliasOf — 운영에서 뺀 같은 방 유닛 (2026-10-07)", () => {
  it("다카다노바바 401_2 는 401호(라벨 4)로 센다 — 격자에서는 계속 숨긴다", () => {
    expect(operationalRoomAliasOf("Takadanobaba", "401_2")).toBe("4");
    expect(operationalRoomAliasOf("다카다노바바", "401-2")).toBe("4");
    expect(isExcludedOperationalRoom("Takadanobaba", "401_2")).toBe(true);
  });
  it("다른 방은 그대로", () => {
    expect(operationalRoomAliasOf("Takadanobaba", "4")).toBeNull();
    expect(operationalRoomAliasOf("Arakicho A", "401_2")).toBeNull();
    expect(isExcludedOperationalRoom("Arakicho A", "401_2")).toBe(false);
  });
});
