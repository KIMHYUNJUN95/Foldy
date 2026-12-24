// 앱의 건물 이름 바꾸기(`localizeAppBuildingName`)가 웹 `localizeBuildingName()` 과 같은 결과를 내는지 — 표로 비교한다.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { localizeAppBuildingName, type AppBuildingNames } from "@/lib/app-api/contract/building-names";
import { buildAppBuildingNames } from "@/lib/app-api/me-buildings";
import { buildingNamesFor, type BuildingRecord } from "@/lib/buildings/catalog-model";
import type { Locale } from "@/lib/i18n";
import { localizeBuildingName } from "@/lib/room-label-normalization";

type Names = { ko: string | null; ja: string | null; en: string | null };
const building = (key: string, canonicalName: string, names: Names, sortOrder = 0) =>
  ({ id: key, key, canonicalName, names, sortOrder, status: "active" }) as unknown as BuildingRecord;

/** 매처가 아는 건물을 가진 회사. */
const KNOWN = [
  building("arakicho-a", "아라키초A", { ko: "아라키초A", ja: "荒木町A", en: "Arakicho A" }, 1),
  building("arakicho-b", "아라키초B", { ko: "아라키초B", ja: "荒木町B", en: "Arakicho B" }, 2),
  building("kabukicho", "가부키초", { ko: "가부키초", ja: "歌舞伎町", en: "Kabukicho" }, 3),
  building("takadanobaba", "다카다노바바", { ko: "다카다노바바", ja: "高田馬場", en: "Takadanobaba" }, 4),
  building("okubo-a", "오쿠보A", { ko: "오쿠보A", ja: "大久保A", en: "Okubo A" }, 5),
  building("okubo-b", "오쿠보B", { ko: "오쿠보B", ja: "大久保B", en: "Okubo B" }, 6),
  building("okubo-c", "오쿠보C", { ko: "오쿠보C", ja: "大久保C", en: "Okubo C" }, 7),
  // 번역 없는 건물(영어 · 일본어 비어 있음) · 매처가 모르는 건물.
  building("seaside", "바닷가 집", { ko: "바닷가 집", ja: null, en: null }, 8),
  building("harbor", "Harbor House", { ko: "하버 하우스", ja: "ハーバーハウス", en: "Harbor House" }, 9),
];
/** 매처가 아는 건물 일부만(오쿠보 · 사노 없음) + 매처 이름과 겹쳐 보이는 자기 건물. */
const PARTIAL = [
  building("kabukicho", "가부키초", { ko: "가부키초", ja: "歌舞伎町", en: "Kabukicho" }, 1),
  building("okubo-apartment", "Okubo Apartment", { ko: "오쿠보 아파트", ja: null, en: "Okubo Apartment" }, 2),
];
/** 다른 회사 — 매처가 아는 건물이 하나도 없다. 이름이 매처 낱말(sano)을 품고 있어도 자기 이름대로. */
const OTHER = [
  building("casa-sano", "Casa Sano", { ko: "카사 사노", ja: "カーサ佐野", en: "Casa Sano" }, 1),
  building("blue", "Blue Loft", { ko: null, ja: null, en: "Blue Loft" }, 2),
  // 이름이 객체 기본 칸과 같은 건물.
  building("__proto__", "__proto__", { ko: "프로토", ja: null, en: "Proto" }, 3),
  building("ctor", "constructor", { ko: "생성자", ja: null, en: null }, 4),
];

const INPUTS = [
  // 기준 이름 · 건물 키 · 세 언어 이름
  "아라키초A", "arakicho-a", "荒木町A", "Arakicho A", "가부키초", "歌舞伎町", "Kabukicho", "다카다노바바", "오쿠보A", "大久保C", "바닷가 집", "Harbor House", "harbor",
  // 별칭 — 매처가 받아 주는 표기
  "타카다노바바", "Arakicho_A (kr)", "arakicho-b", "ARAKICHO B", "Kabukicho Tokyo 3F", "신주쿠 가부키초 본점", "Takadanobaba (JP)", "高田馬場 2",
  "Okubo A", "okubo_b", "Okubo-C", "OkuboCC", "Okubo_C (kr)", "大久保 A棟", "오쿠보 b", "Okubo Apartment", "Okubo Annex", "OkuboD", "okubo", "Sano", "佐野", "사노 하우스", "Casa Sano", "casa sano",
  // 대소문자 · 앞뒤 공백
  "kabukicho", "KABUKICHO", "  Kabukicho  ", "harbor house", "HARBOR HOUSE", "Harbor  House", "blue loft", "BLUE LOFT", "Blue Loft",
  // 모르는 건물 · 이상한 값
  "없는 건물", "Unknown Tower", "", "   ", "__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "__PROTO__", "Constructor",
  "a".repeat(5000), "(((((", "[a-z", "\\", "İstanbul", "ſano", "K\u212Aabukicho",
];

const COMPANIES: [string, BuildingRecord[]][] = [["아는 건물 회사", KNOWN], ["일부만 가진 회사", PARTIAL], ["다른 회사", OTHER], ["빈 회사", []]];
const LOCALES: Locale[] = ["ko", "ja", "en"];

/** 실제로 전선을 건넌 모양(JSON)으로 비교한다. */
const wire = (records: BuildingRecord[], locale: Locale) =>
  JSON.parse(JSON.stringify(buildAppBuildingNames({ all: records }, locale))) as AppBuildingNames;

describe("localizeAppBuildingName — 웹 localizeBuildingName 과 같은 결과", () => {
  for (const [label, records] of COMPANIES) {
    for (const locale of LOCALES) {
      it(`${label} · ${locale}`, () => {
        const table = wire(records, locale);
        const webNames = buildingNamesFor(records, locale);
        for (const input of INPUTS) {
          expect([input, localizeAppBuildingName(input, table)]).toEqual([input, localizeBuildingName(input, webNames)]);
        }
      });
    }
  }

  it("표가 실제로 일한다(비교가 양쪽 다 그대로 돌려줘서 통과한 게 아님)", () => {
    const en = wire(KNOWN, "en");
    expect(localizeAppBuildingName("타카다노바바", en)).toBe("Takadanobaba");
    expect(localizeAppBuildingName("Arakicho_A (kr)", en)).toBe("Arakicho A");
    expect(localizeAppBuildingName("OkuboCC", wire(KNOWN, "ja"))).toBe("大久保C");
    expect(localizeAppBuildingName("HARBOR HOUSE", wire(KNOWN, "ko"))).toBe("하버 하우스");
    // 번역 없는 건물 → 기준 이름
    expect(localizeAppBuildingName("seaside", en)).toBe("바닷가 집");
    // 이름이 `__proto__` 인 건물은 웹 표(`buildingNamesFor`)에도 안 들어간다 — 웹과 같이 받은 이름 그대로, 다른 이름은 물들지 않는다.
    expect(localizeAppBuildingName("__proto__", wire(OTHER, "en"))).toBe("__proto__");
    expect(({} as Record<string, unknown>).ko).toBeUndefined();
    expect(localizeAppBuildingName("constructor", wire(OTHER, "ko"))).toBe("생성자");
    expect(localizeAppBuildingName("toString", wire(OTHER, "ko"))).toBe("toString");
  });
});

describe("buildAppBuildingNames — 실리는 것", () => {
  it("이름만 싣는다 — 주소 · 코드 · 지도 · id 없음", () => {
    const rich = { ...KNOWN[0], address: { ko: "비밀 주소 1-2-3", ja: null, en: null }, mapUrl: "https://maps.example/secret", guestLinkId: "link-secret", payrollSummaryCode: "PAY-SECRET", roomCodePrefix: "RC-SECRET", location: { lat: 35.1234, lng: 139.5678 } } as BuildingRecord;
    const text = JSON.stringify(buildAppBuildingNames({ all: [rich] }, "ko"));
    for (const secret of ["비밀 주소", "maps.example", "link-secret", "PAY-SECRET", "RC-SECRET", "35.1234", "139.5678"]) expect(text).not.toContain(secret);
    expect(Object.keys(buildAppBuildingNames({ all: [rich] }, "ko")).sort()).toEqual(["aliases", "names"]);
  });

  it("빈 회사 = 빈 표 · 매처 건물이 없는 회사에는 표기 규칙이 실리지 않는다", () => {
    expect(buildAppBuildingNames({ all: [] }, "en")).toEqual({ names: {} });
    const other = buildAppBuildingNames({ all: OTHER }, "en");
    expect(other.aliases).toBeUndefined();
    expect(JSON.stringify(other)).not.toMatch(/아라키초|가부키초|okubo|kabukicho/i);
  });

  it("가진 건물만 이름이 붙고, 나머지 규칙은 이름 없이(null) 순서만 지킨다", () => {
    const partial = buildAppBuildingNames({ all: PARTIAL }, "en");
    expect(partial.aliases?.filter((alias) => alias.name !== null).map((alias) => alias.name)).toEqual(["Kabukicho"]);
  });
});

describe("localizeAppBuildingName — 깨진 표에도 죽지 않는다", () => {
  it.each([
    [undefined], [null], [{}], [{ names: null }], [{ names: { a: 1 } }], [{ names: {}, aliases: "x" }],
    [{ names: {}, aliases: [null, 1, { name: "X" }, { name: "X", pattern: "(((" }, { name: "X", pattern: "a".repeat(999) }, { name: "X", contains: [null, ""] }] }],
  ])("%j", (table) => {
    expect(localizeAppBuildingName(" Some Place ", table as never)).toBe("Some Place");
    expect(localizeAppBuildingName(undefined as never, table as never)).toBe("");
  });
});
