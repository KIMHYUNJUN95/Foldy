// 0-D ②-0 동등성 — 시드 스크립트가 만든 건물 데이터로 만든 카탈로그가 지금 상수 함수와 같은 답을 내는지(DB 없음).
// ② 리팩터(상수 → 카탈로그)의 안전망이다. 이 테스트가 깨지면 시드 · 카탈로그 · 상수 중 하나가 어긋난 것.
// 문서: docs/engineering/17-appendix/17c-0D.md §8.
import { describe, expect, it } from "vitest";

import {
  LEGACY_MATCH_CORPUS,
  buildLegacyBuildingSeedRows,
  renderBuildingsSeedSql,
  type BuildingSeedRow,
} from "../../../scripts/dev/buildings-seed-data";
import {
  buildingDisplayName,
  buildingNamesFor,
  buildingRowToRecord,
  indexBuildingCatalog,
  toClientBuildingCatalog,
  type BuildingRow,
} from "@/lib/buildings/catalog-model";
import { locales } from "@/lib/i18n";
import { localizeBuildingName, localizeRoomPlaceLabel } from "@/lib/room-label-normalization";

import LEGACY_EXPECT from "../../../scripts/dev/buildings-seed-legacy-expect.json";

// ② 에서 상수(CALENDAR_BUILDING_ORDER · CANONICAL_TO_BUILDING_KEY · 사전 buildingLabels · PROPERTY_MAP_META ·
// PROPERTY_LOCATIONS)를 지웠다. 그 상수들이 내던 답은 ① 때 scripts/dev 에 얼려 두었다(시드 행 + 기대 이름 JSON) —
// 이제 그 얼린 값과 카탈로그를 맞춘다.
type LegacyExpect = Record<string, { building: Record<string, string>; room: Record<string, string> }>;
const EXPECT = LEGACY_EXPECT as LegacyExpect;

/** ① 때 얼린 캘린더 순서(고객 1번). */
const FROZEN_ORDER = [
  "아라키초A",
  "아라키초B",
  "가부키초",
  "STAY ARI Apartment Hotel",
  "다카다노바바",
  "오쿠보A",
  "오쿠보B",
  "오쿠보C",
  "사노",
];

function toRow(seed: BuildingSeedRow): BuildingRow {
  return {
    ...seed,
    id: `seed-${seed.building_key}`,
    organization_id: "org-test",
    guest_link_id: seed.building_key,
    whole_unit: false,
    room_label_aliases: {},
    extra_names: {},
    timezone: null,
    country_code: null,
    property_client_id: null,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };
}

const seedRows = buildLegacyBuildingSeedRows();
const catalog = indexBuildingCatalog(seedRows.map(toRow).map(buildingRowToRecord));

describe("건물 시드 → 카탈로그 = 얼린 예전 답", () => {
  it("캘린더 순서가 예전 순서와 같다", () => {
    expect(catalog.list.map((b) => b.canonicalName)).toEqual(FROZEN_ORDER);
  });

  it("세 언어 모두 예전 localizeBuildingName 과 같은 이름을 낸다(여러 표기 입력)", () => {
    for (const locale of locales) {
      const names = buildingNamesFor(catalog.all, locale);
      for (const [raw, expected] of Object.entries(EXPECT[locale].building)) {
        const building = catalog.lookup(raw);
        const viaCatalog = building ? buildingDisplayName(building, locale) : raw.trim();
        expect({ raw, locale, name: viaCatalog }).toEqual({ raw, locale, name: expected });
        expect({ raw, locale, name: localizeBuildingName(raw, names) }).toEqual({ raw, locale, name: expected });
      }
    }
  });

  it("「건물 객실」 라벨 — 예전에 바뀌던 것은 똑같이 바뀐다(예전에 못 바꾸던 표기는 지금 더 바뀌어도 된다)", () => {
    for (const locale of locales) {
      const names = buildingNamesFor(catalog.all, locale);
      for (const [raw, expected] of Object.entries(EXPECT[locale].room)) {
        if (expected === raw) continue;
        expect({ raw, locale, label: localizeRoomPlaceLabel(raw, names) }).toEqual({ raw, locale, label: expected });
      }
    }
  });

  it("「건물 객실」 라벨도 건물을 찾는다", () => {
    expect(catalog.lookup("아라키초A 201")?.key).toBe("arakicho_a");
    expect(catalog.lookup("STAY ARI Apartment Hotel 101")?.key).toBe("stay_ari");
    expect(catalog.lookup("오쿠보B")?.key).toBe("okubo_b");
    expect(catalog.lookup("Unknown Inn")).toBeNull();
    expect(catalog.lookup("")).toBeNull();
    expect(catalog.lookup(null)).toBeNull();
  });

  it("지도 자리가 있는 건물은 좌표 · 층수 · 크기가 함께 있다", () => {
    const placed = catalog.all.filter((b) => b.location);
    expect(placed.length).toBeGreaterThan(0);
    for (const building of placed) {
      expect(building.mapStyle.floors ?? 1).toBeGreaterThan(0);
      expect(Number.isFinite(building.location!.lat) && Number.isFinite(building.location!.lng)).toBe(true);
    }
  });

  // 체크인 앱은 이 칸(`guest_keybox_visible`)을 읽는다(0-D ⑤ S3-2) — 옮기기 전 그 앱에 박혀 있던 목록과 같은 값.
  it("열쇠함 공개 건물이 체크인 앱에 박혀 있던 목록과 같다", () => {
    const visible = catalog.all.filter((b) => b.guestKeyboxVisible).map((b) => b.key).sort();
    expect(visible).toEqual(["okubo_a", "okubo_b", "okubo_c", "stay_ari", "takadanobaba"]);
  });

  it("클라이언트 모양은 JSON 으로 오가도 같은 카탈로그가 된다", () => {
    const client = JSON.parse(JSON.stringify(toClientBuildingCatalog(catalog)));
    const again = indexBuildingCatalog(client.buildings);
    expect(again.list.map((b) => b.key)).toEqual(catalog.list.map((b) => b.key));
    expect(again.lookup("Okubo_C (kr)")?.key).toBe("okubo_c");
  });
});

describe("빈 회사 · 보관 건물", () => {
  it("건물 0개면 빈 카탈로그 — 오류 없음", () => {
    const empty = indexBuildingCatalog([]);
    expect(empty.list).toEqual([]);
    expect(empty.lookup("아라키초A 201")).toBeNull();
    expect(empty.byKey.size).toBe(0);
  });

  it("보관 건물은 목록에서 빠지지만 이름은 계속 풀린다", () => {
    const records = seedRows.map(toRow).map(buildingRowToRecord).map((b) => (b.key === "sano" ? { ...b, status: "archived" as const } : b));
    const archived = indexBuildingCatalog(records);
    expect(archived.list.map((b) => b.key)).not.toContain("sano");
    expect(archived.lookup("佐野")?.key).toBe("sano");
  });

  it("다른 회사 건물 이름은 정규식이 아니라 이름으로 찾는다", () => {
    const other = indexBuildingCatalog([
      buildingRowToRecord({
        ...toRow(seedRows[0]),
        id: "b-1",
        building_key: "kabukicho_east",
        canonical_name: "Kabukicho East",
        name_ko: null,
        name_ja: "歌舞伎町イースト",
        name_en: null,
      }),
    ]);
    // 정규식은 「가부키초」 로 바꾸지만 이 회사에는 없다 → 이름으로 찾는다.
    expect(other.lookup("Kabukicho East")?.key).toBe("kabukicho_east");
    expect(other.lookup("歌舞伎町イースト 203")?.key).toBe("kabukicho_east");
    expect(buildingDisplayName(other.list[0], "en")).toBe("Kabukicho East");
  });
});

describe("시드 SQL", () => {
  const sql = renderBuildingsSeedSql({ slug: "example-org" }, seedRows, LEGACY_MATCH_CORPUS);

  it("조직을 slug 로 찾고 uuid 를 박지 않는다", () => {
    expect(sql).toContain("slug = 'example-org'");
    // 지도 링크(https://…) 안의 장소 식별자는 uuid 모양일 수 있어 빼고 본다.
    const withoutUrls = sql.replace(/https:\/\/[^'\s]+/g, "");
    expect(withoutUrls).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it("출입 번호 · 비밀번호를 넣지 않는다", () => {
    // 코드 기본 출입 번호는 지웠다 — 시드 행에 출입 관련 칸 자체가 없어야 한다.
    // 주소 · 지도 링크 글자는 빼고 본다(긴 링크 안의 숫자가 우연히 겹칠 수 있다).
    const text = JSON.stringify(
      seedRows.map((row) => ({ ...row, map_url: null, address_ko: null, address_ja: null, address_en: null })),
    );
    // `payroll_summary_code` · `room_code_*` 는 출입 번호가 아니다(0-D ⑤ S2 — 급여 · 알림 표기용 코드).
    expect(text).not.toMatch(/access|(?<!payroll_summary_)code"|password|keybox_code/i);
    expect(sql).not.toMatch(/sharedAccess|roomAccess|password/i);
  });

  it("작은따옴표를 이스케이프한다", () => {
    const quoted = renderBuildingsSeedSql({ name: "O'Neil Stay" }, [{ ...seedRows[0], name_en: "O'Neil" }], ["O'Neil"]);
    expect(quoted).toContain("name = 'O''Neil Stay'");
    expect(quoted).toContain("'O''Neil'");
  });
});
