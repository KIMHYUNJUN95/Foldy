import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

// 0-D ⑤ S3-1 — 건물 체크인 칸(guest_link_id · whole_unit · room_label_aliases · extra_names).
// 예시 건물은 가짜(어느 회사 것도 아님). 고객 1번 값은 개발용 시드(scripts/dev)에서만 읽는다.
// DB 에서 실제로 돌려 보는 검사는 scripts/dev/0d5-s3-apply-check.sql(로컬 전용 · rollback).

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  unstable_cache: (fn: () => unknown) => fn,
}));

const selects: string[] = [];
let answer: (columns: string) => { data: unknown; error: { code: string } | null } = () => ({ data: [], error: null });
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: () => {
      let columns = "";
      const q: Record<string, unknown> = {};
      q.select = (value: string) => {
        columns = value;
        selects.push(value);
        return q;
      };
      q.eq = () => q;
      q.order = () => q;
      q.then = (resolve: (v: unknown) => unknown) => resolve(answer(columns));
      return q;
    },
  }),
}));

import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import {
  BUILDING_COLUMNS,
  BUILDING_COLUMNS_ALL,
  BUILDING_COLUMNS_BASE,
  BUILDING_COLUMNS_CHECKIN,
  CLIENT_OMITTED_BUILDING_FIELDS,
  GUEST_LINK_ID_PATTERN,
  buildingRowToRecord,
  indexBuildingCatalog,
  toClientBuildingCatalog,
  type BuildingRow,
} from "@/lib/buildings/catalog-model";

import {
  RANDOM_GUEST_LINK_ID_SQL_PATTERN,
  buildLegacyBuildingCheckinSeedRows,
  buildLegacyBuildingSeedRows,
  mergeNameAliasCandidates,
  renderBuildingsCheckinSeedSql,
  renderBuildingsSeedSql,
} from "../../../scripts/dev/buildings-seed-data";

const NEW_COLUMNS = ["guest_link_id", "whole_unit", "room_label_aliases", "extra_names"] as const;

function row(extra: Partial<BuildingRow> = {}): BuildingRow {
  return {
    id: "b-1",
    organization_id: "org-1",
    building_key: "maple",
    canonical_name: "Maple House",
    name_ko: null,
    name_ja: null,
    name_en: "Maple House",
    sort_order: 10,
    kind: "hotel",
    status: "active",
    address_ko: null,
    address_ja: null,
    address_en: null,
    map_url: null,
    lat: null,
    lng: null,
    map_style: {},
    timezone: null,
    country_code: null,
    guest_keybox_visible: false,
    property_client_id: null,
    created_at: "2026-12-21T00:00:00Z",
    updated_at: "2026-12-21T00:00:00Z",
    operational_excluded: false,
    checkin_enabled: false,
    room_code_style: "raw",
    room_code_prefix: null,
    payroll_summary_code: null,
    name_aliases: [],
    guest_link_id: "0a1b2c3d4e",
    whole_unit: false,
    room_label_aliases: {},
    extra_names: {},
    ...extra,
  };
}

function without(source: BuildingRow, columns: readonly string[]): BuildingRow {
  const copy = { ...source } as Record<string, unknown>;
  for (const column of columns) delete copy[column];
  return copy as unknown as BuildingRow;
}

describe("카탈로그 모델 — 체크인 칸 읽기", () => {
  it("DB 값을 그대로 옮긴다", () => {
    const record = buildingRowToRecord(
      row({
        guest_link_id: "maple-7f3a",
        whole_unit: true,
        room_label_aliases: { R2_B: "2", " R3 ": " 3 " },
        extra_names: { "zh-Hans": "枫叶之家", fr: "Maison Maple" },
      }),
    );
    expect(record.guestLinkId).toBe("maple-7f3a");
    expect(record.wholeUnit).toBe(true);
    expect(record.roomLabelAliases).toEqual({ R2_B: "2", R3: "3" });
    expect(record.extraNames).toEqual({ "zh-Hans": "枫叶之家", fr: "Maison Maple" });
  });

  it("새 회사 기본값 — 무작위 링크 id · 규칙 없음", () => {
    const record = buildingRowToRecord(row());
    expect(record).toMatchObject({ guestLinkId: "0a1b2c3d4e", wholeUnit: false, roomLabelAliases: {}, extraNames: {} });
  });

  it("칸을 안 읽은 줄(마이그레이션 전 · 설정 화면 목록 · 옛 캐시)은 링크 id 가 null — 건물 키로 채우지 않는다", () => {
    const record = buildingRowToRecord(without(row(), NEW_COLUMNS));
    expect(record).toMatchObject({ wholeUnit: false, roomLabelAliases: {}, extraNames: {} });
    // 건물 키를 링크 id 인 척 내보내면 「모르는 값」과 「진짜 주소」를 구별하지 못한다(옛 주소 호환은 체크인 앱이 따로 정한다 — S3-2).
    expect(record.guestLinkId).toBeNull();
  });

  it("BUILDING_COLUMNS(설정 화면 목록)로 읽은 줄 — 링크 id null", () => {
    const picked = Object.fromEntries(
      BUILDING_COLUMNS.split(", ").map((column) => [column, (row() as Record<string, unknown>)[column]]),
    ) as unknown as BuildingRow;
    expect(picked).not.toHaveProperty("guest_link_id");
    expect(buildingRowToRecord(picked).guestLinkId).toBeNull();
  });

  it("모양이 틀린 값은 버린다(jsonb 를 믿지 않는다)", () => {
    const record = buildingRowToRecord(
      row({
        guest_link_id: "   ",
        whole_unit: "yes" as unknown as boolean,
        room_label_aliases: { R2_B: 2, R3: "", "": "9", R4: "4", R5: null } as unknown as BuildingRow["room_label_aliases"],
        extra_names: ["zh-Hans"] as unknown as BuildingRow["extra_names"],
      }),
    );
    expect(record.guestLinkId).toBeNull();
    expect(record.wholeUnit).toBe(false);
    expect(record.roomLabelAliases).toEqual({ R4: "4" });
    expect(record.extraNames).toEqual({});
  });

  it("추가 언어 이름에서 ko · ja · en 과 그 지역 갈래(en-US · ja-JP …)는 읽지 않는다(전용 칸이 이긴다)", () => {
    const record = buildingRowToRecord(
      row({ extra_names: { en: "Other", "en-US": "Other US", "ja-JP": "別", "ko-KR": "다른", "zh-Hans": "枫叶之家", fr: "  ", eo: "Acero", kok: "Maple" } }),
    );
    // eo · kok 처럼 앞 글자만 겹치는 다른 언어는 그대로 읽는다.
    expect(record.extraNames).toEqual({ "zh-Hans": "枫叶之家", eo: "Acero", kok: "Maple" });
  });

  it("클라이언트로 넘겨도 모르는 링크 id 는 null 그대로다", () => {
    const catalog = indexBuildingCatalog([buildingRowToRecord(without(row(), NEW_COLUMNS))]);
    const client = JSON.parse(JSON.stringify(toClientBuildingCatalog(catalog))) as ReturnType<typeof toClientBuildingCatalog>;
    expect(client.buildings[0].guestLinkId).toBeNull();
    expect(indexBuildingCatalog(client.buildings).all[0].guestLinkId).toBeNull();
  });

  it("프로토타입 키로 객체를 더럽히지 않는다", () => {
    const record = buildingRowToRecord(row({ room_label_aliases: JSON.parse('{"__proto__": "x", "R1": "1"}') }));
    expect(record.roomLabelAliases.R1).toBe("1");
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(Object.getPrototypeOf(record.roomLabelAliases)).toBe(Object.prototype);
  });

  it("링크 id 모양 — DB check 와 같은 정규식", () => {
    for (const ok of ["0a1b2c3d4e", "maple", "maple_house-2", "abc"]) expect(ok).toMatch(GUEST_LINK_ID_PATTERN);
    for (const bad of ["ab", "Maple", "-maple", "_maple", "maple/1", "maple house", "a".repeat(41), ""]) {
      expect(bad).not.toMatch(GUEST_LINK_ID_PATTERN);
    }
  });

  it("클라이언트로는 링크 id 만 넘기고 방 예외 · 추가 언어 · 독채는 넘기지 않는다 — 다시 색인하면 기본값", () => {
    const catalog = indexBuildingCatalog([
      buildingRowToRecord(
        row({ guest_link_id: "maple-7f3a", whole_unit: true, room_label_aliases: { R2_B: "2" }, extra_names: { fr: "Maison Maple" } }),
      ),
    ]);
    const client = JSON.parse(JSON.stringify(toClientBuildingCatalog(catalog))) as ReturnType<typeof toClientBuildingCatalog>;
    for (const field of ["wholeUnit", "roomLabelAliases", "extraNames"] as const) {
      expect(CLIENT_OMITTED_BUILDING_FIELDS).toContain(field);
      expect(client.buildings[0]).not.toHaveProperty(field);
    }
    expect(JSON.stringify(client)).not.toMatch(/Maison|R2_B/);
    expect(client.buildings[0].guestLinkId).toBe("maple-7f3a");

    const again = indexBuildingCatalog(client.buildings);
    expect(again.all[0]).toMatchObject({ guestLinkId: "maple-7f3a", wholeUnit: false, roomLabelAliases: {}, extraNames: {} });
    // 서버 기록은 색인해도 같은 객체다(값을 잃지 않는다).
    expect(catalog.all[0].extraNames).toEqual({ fr: "Maison Maple" });
  });

  it("읽는 칸 목록 — 전체 목록에만 있고, 설정 화면 목록 · 옛 목록에는 없다", () => {
    for (const column of NEW_COLUMNS) {
      expect(BUILDING_COLUMNS_CHECKIN).toContain(column);
      expect(BUILDING_COLUMNS_ALL).toContain(column);
      // 설정 화면 · 저장(BUILDING_COLUMNS)은 이 마이그레이션 전에도 돌아야 한다.
      expect(BUILDING_COLUMNS).not.toContain(column);
      expect(BUILDING_COLUMNS_BASE).not.toContain(column);
    }
    expect(BUILDING_COLUMNS_ALL.startsWith(BUILDING_COLUMNS)).toBe(true);
  });
});

describe("카탈로그 로더 — 칸 없음(42703)이면 한 단계씩 옛 목록으로", () => {
  const ORG = "00000000-0000-4000-8000-000000000001";
  const missing = { data: null, error: { code: "42703" } };

  beforeEach(() => {
    selects.length = 0;
  });

  it("칸이 다 있으면 한 번만 읽는다", async () => {
    answer = () => ({ data: [row({ guest_link_id: "maple-7f3a", whole_unit: true })], error: null });
    const catalog = await getOrgBuildingCatalog(ORG);
    expect(selects).toEqual([BUILDING_COLUMNS_ALL]);
    expect(catalog.byKey.get("maple")).toMatchObject({ guestLinkId: "maple-7f3a", wholeUnit: true });
  });

  it("202701230101 전 — 체크인 칸만 없으면 S2 칸까지는 읽는다", async () => {
    answer = (columns) =>
      columns === BUILDING_COLUMNS_ALL
        ? missing
        : { data: [without(row({ checkin_enabled: true, payroll_summary_code: "M2" }), NEW_COLUMNS)], error: null };
    const catalog = await getOrgBuildingCatalog(ORG);
    expect(selects).toEqual([BUILDING_COLUMNS_ALL, BUILDING_COLUMNS]);
    expect(catalog.byKey.get("maple")).toMatchObject({
      checkinEnabled: true,
      payrollSummaryCode: "M2",
      guestLinkId: null,
      wholeUnit: false,
      roomLabelAliases: {},
      extraNames: {},
    });
  });

  it("202701210101 전 — 옛 칸만으로도 건물 이름 · 순서가 읽힌다", async () => {
    const legacyColumns = [...NEW_COLUMNS, "operational_excluded", "checkin_enabled", "room_code_style", "room_code_prefix", "payroll_summary_code", "name_aliases"];
    answer = (columns) => (columns === BUILDING_COLUMNS_BASE ? { data: [without(row(), legacyColumns)], error: null } : missing);
    const catalog = await getOrgBuildingCatalog(ORG);
    expect(selects).toEqual([BUILDING_COLUMNS_ALL, BUILDING_COLUMNS, BUILDING_COLUMNS_BASE]);
    expect(catalog.list.map((b) => b.canonicalName)).toEqual(["Maple House"]);
    expect(catalog.byKey.get("maple")).toMatchObject({ guestLinkId: null, checkinEnabled: false, roomCodeStyle: "raw" });
  });

  it("다른 오류는 옛 목록으로 넘어가지 않는다(빈 카탈로그 + 로그)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = () => ({ data: null, error: { code: "57014" } });
    const catalog = await getOrgBuildingCatalog(ORG);
    expect(catalog.all).toHaveLength(0);
    // 같은 목록으로 한 번 더 해 볼 뿐(로더의 잠깐 오류 대비 2회) — 옛 목록으로는 한 번도 안 간다.
    expect(selects).toEqual([BUILDING_COLUMNS_ALL, BUILDING_COLUMNS_ALL]);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

const root = path.resolve(__dirname, "../../..");
const migration = readFileSync(path.join(root, "supabase/migrations/202701230101_buildings_checkin_columns.sql"), "utf8");
/** 주석을 뺀 실행 SQL. */
const migrationSql = migration
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");

describe("마이그레이션 글 — 202701230101", () => {
  it("한 거래 · 잠금 시간 제한", () => {
    expect(migrationSql.trim().startsWith("begin;")).toBe(true);
    expect(migrationSql.trim().endsWith("commit;")).toBe(true);
    expect(migrationSql).toContain("set local lock_timeout = '5s';");
  });

  it("칸마다 not null + 기본값(있는 줄이 깨지지 않는다)", () => {
    const expected: Record<(typeof NEW_COLUMNS)[number], RegExp> = {
      guest_link_id: /add column if not exists guest_link_id text not null default substr\(replace\(gen_random_uuid\(\)::text, '-', ''\), 1, 10\)/,
      whole_unit: /add column if not exists whole_unit boolean not null default false/,
      room_label_aliases: /add column if not exists room_label_aliases jsonb not null default '\{\}'::jsonb/,
      extra_names: /add column if not exists extra_names jsonb not null default '\{\}'::jsonb/,
    };
    for (const column of NEW_COLUMNS) expect(migrationSql).toMatch(expected[column]);
    for (const line of migrationSql.split("\n").filter((l) => l.includes("add column"))) {
      expect(line).toContain("not null default");
    }
  });

  it("링크 id — 모든 회사를 통틀어 유일(회사 칸 없는 인덱스) · 소문자 형식 check", () => {
    expect(migrationSql).toContain("create unique index if not exists buildings_guest_link_id_key on public.buildings (guest_link_id);");
    expect(migrationSql).toContain("check (guest_link_id ~ '^[a-z0-9][a-z0-9_-]{2,39}$')");
    // 앱의 정규식과 같은 글.
    expect(`^${GUEST_LINK_ID_PATTERN.source.replace(/^\^|\$$/g, "")}$`).toBe("^[a-z0-9][a-z0-9_-]{2,39}$");
    // 기본값이 만드는 id 는 형식 check 를 지나고, 시드가 「손대지 않은 줄」로 알아보는 모양이다.
    expect("0a1b2c3d4e").toMatch(GUEST_LINK_ID_PATTERN);
    expect("0a1b2c3d4e").toMatch(new RegExp(RANDOM_GUEST_LINK_ID_SQL_PATTERN));
  });

  it("jsonb 두 칸 — 객체 · 개수 · 값 모양 check", () => {
    expect(migrationSql).toContain("jsonb_typeof(room_label_aliases) = 'object'");
    expect(migrationSql).toContain("jsonb_array_length(jsonb_path_query_array(room_label_aliases, '$.keyvalue()')) <= 200");
    expect(migrationSql).toContain("jsonb_typeof(extra_names) = 'object'");
    expect(migrationSql).toContain("jsonb_array_length(jsonb_path_query_array(extra_names, '$.keyvalue()')) <= 20");
    // ko · ja · en 과 그 지역 갈래(en-US …)는 전용 칸이 있어 못 넣는다.
    expect(migrationSql).toContain('@.key like_regex "^(ko|ja|en)(-|$)"');
    // 객체가 아닐 때 jsonpath 함수를 부르지 않게 case 로 감싼다(AND 평가 순서에 기대지 않는다).
    for (const column of ["room_label_aliases", "extra_names"]) {
      expect(migrationSql).toMatch(new RegExp(`case\\s+when jsonb_typeof\\(${column}\\) = 'object' then[\\s\\S]*?else false\\s+end`));
    }
    // 키 · 값 앞뒤 공백 거절(읽는 쪽 다듬기와 같은 결과).
    expect(migrationSql.match(/\^\[\^\[:space:\]\]\(\.\{0,\d+\}\[\^\[:space:\]\]\)\?\$/g) ?? []).toHaveLength(3);
    for (const name of ["buildings_guest_link_id_format", "buildings_room_label_aliases_shape", "buildings_extra_names_shape"]) {
      expect(migrationSql).toContain(`drop constraint if exists ${name};`);
      expect(migrationSql).toContain(`add constraint ${name}`);
    }
  });

  it("스키마만 — 회사 값 · 권한 변경 · 데이터 쓰기가 없다", () => {
    expect(migrationSql).not.toMatch(/\b(insert into|update public|delete from)\b/i);
    expect(migrationSql).not.toMatch(/\b(grant|revoke)\b/i);
    expect(migrationSql).not.toMatch(/create policy|drop policy|disable row level security|security definer/i);
    expect(migrationSql).not.toMatch(/organizations/i);
    expect(migrationSql).not.toMatch(/\bslug\b|[0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(migrationSql).not.toMatch(/[가-힣\u3040-\u30ff\u4e00-\u9fff]/);
    // 고객 1번 건물 키 · 방 예외 값이 없다(주석 포함).
    expect(migration).not.toMatch(/arakicho|kabukicho|takadanobaba|okubo|stay_ari|sano|401/i);
  });

  it("옛 마이그레이션 파일은 그대로(새 칸 이름이 없다)", () => {
    for (const file of ["202612080001_buildings.sql", "202701210101_buildings_generalization_columns.sql"]) {
      const original = readFileSync(path.join(root, "supabase/migrations", file), "utf8");
      for (const column of NEW_COLUMNS) expect(original).not.toContain(column);
    }
  });
});

describe("고객 1번 시드 — 체크인 칸", () => {
  const rows = buildLegacyBuildingCheckinSeedRows();
  const byKey = new Map(rows.map((r) => [r.building_key, r] as const));

  it("건물 9개 — 링크 id 는 지금 건물 키(인쇄한 QR `/p/<건물 키>` 가 그대로 열린다)", () => {
    expect(rows.map((r) => r.building_key).sort()).toEqual(buildLegacyBuildingSeedRows().map((r) => r.building_key).sort());
    expect(rows).toHaveLength(9);
    for (const r of rows) expect(r.guest_link_id).toBe(r.building_key);
  });

  it("독채 — 체크인 앱 rooms.ts 의 접두어 분기와 같은 세 곳", () => {
    expect(rows.filter((r) => r.whole_unit).map((r) => r.building_key).sort()).toEqual(["okubo_a", "okubo_b", "okubo_c"]);
  });

  it("방 이름 예외 — 한 건물의 한 방(rooms.ts /^401[_-]2$/i 의 두 표기)", () => {
    expect(byKey.get("takadanobaba")!.room_label_aliases).toEqual({ "401_2": "4", "401-2": "4" });
    for (const r of rows.filter((x) => x.building_key !== "takadanobaba")) expect(r.room_label_aliases).toEqual({});
  });

  it("중국어(간체) 이름 — 체크인 앱 사전 zh-Hans 의 buildings 묶음 그대로", () => {
    expect(Object.fromEntries(rows.map((r) => [r.building_key, r.extra_names]))).toEqual({
      arakicho_a: { "zh-Hans": "荒木町A" },
      arakicho_b: { "zh-Hans": "荒木町B" },
      kabukicho: { "zh-Hans": "歌舞伎町" },
      takadanobaba: { "zh-Hans": "高田马场" },
      okubo_a: { "zh-Hans": "大久保A" },
      okubo_b: { "zh-Hans": "大久保B" },
      okubo_c: { "zh-Hans": "大久保C" },
      stay_ari: { "zh-Hans": "STAY ARI Apartment Hotel" },
      sano: { "zh-Hans": "佐野" },
    });
  });

  it("이름 별칭 — 체크인 앱 building-key.ts RULES 후보 + 메인 매처 이름, 겹침 없이", () => {
    expect(Object.fromEntries(rows.map((r) => [r.building_key, r.name_aliases]))).toEqual({
      arakicho_a: ["아라키초a", "arakichoa", "荒木町a"],
      arakicho_b: ["아라키초b", "arakichob", "荒木町b"],
      kabukicho: ["가부키초", "kabukicho", "歌舞伎町"],
      takadanobaba: ["다카다노바바", "타카다노바바", "takadanobaba", "高田馬場"],
      okubo_a: ["오쿠보a", "okuboa", "okuboab棟", "okuboab동", "大久保a"],
      okubo_b: ["오쿠보b", "okubob", "okuboba棟", "okuboba동", "大久保b"],
      okubo_c: ["오쿠보c", "okuboc", "okubockr", "大久保c"],
      sano: ["사노", "sano", "佐野"],
      stay_ari: ["stayariapartmenthotel"],
    });
    for (const r of rows) expect(new Set(r.name_aliases).size).toBe(r.name_aliases.length);
  });

  it("이름 별칭 합치기 — 체크인 후보 먼저, 매처에만 있는 글자를 뒤에, 겹치는 글자는 한 번", () => {
    // 고객 1번 값은 두 목록이 거의 같아 위 시험만으로는 합치기가 보이지 않는다 — 서로 다른 가짜 목록으로 본다.
    expect(mergeNameAliasCandidates(["maplea", "楓a"], ["maple-a", "maplea", "메이플a"])).toEqual(["maplea", "楓a", "maple-a", "메이플a"]);
    expect(mergeNameAliasCandidates(["maplea"], [])).toEqual(["maplea"]);
    expect(mergeNameAliasCandidates([], ["birch"])).toEqual(["birch"]);
  });

  it("시드 값이 DB 제약에 맞는다", () => {
    expect(new Set(rows.map((r) => r.guest_link_id)).size).toBe(rows.length);
    for (const r of rows) {
      expect(r.guest_link_id).toMatch(GUEST_LINK_ID_PATTERN);
      // 무작위 id 모양이면 시드가 「손대지 않은 줄」과 구별하지 못한다.
      expect(r.guest_link_id).not.toMatch(new RegExp(RANDOM_GUEST_LINK_ID_SQL_PATTERN));
      expect(Object.keys(r.room_label_aliases).length).toBeLessThanOrEqual(200);
      for (const [key, value] of Object.entries(r.room_label_aliases)) {
        expect(key).toMatch(/^.{1,80}$/);
        expect(value).toMatch(/^.{1,40}$/);
      }
      for (const [tag, name] of Object.entries(r.extra_names)) {
        expect(tag).toMatch(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/);
        expect(tag).not.toMatch(/^(ko|ja|en)(-|$)/);
        expect(name.trim().length).toBeGreaterThan(0);
        expect(name.length).toBeLessThanOrEqual(120);
      }
      expect(r.name_aliases.length).toBeGreaterThan(0);
      expect(r.name_aliases.length).toBeLessThanOrEqual(50);
      for (const alias of r.name_aliases) expect(alias.trim()).toBe(alias);
      expect(r.name_aliases).not.toContain("");
    }
  });

  it("UPDATE SQL — 조직 조건 + 건물 키로만, 조직이 정확히 한 곳이 아니면 멈춘다", () => {
    const sql = renderBuildingsCheckinSeedSql({ slug: "example-co" }, rows);
    expect(sql).toContain("from public.organizations where slug = 'example-co'");
    expect(sql).toMatch(/if v_orgs <> 1 then\s+raise exception/);
    expect(sql).toContain("do $seed$");
    const updates = sql.match(/update public\.buildings[\s\S]*?;/g) ?? [];
    expect(updates).toHaveLength(rows.length);
    for (const update of updates) {
      expect(update).toContain("where organization_id = v_org");
      expect(update).toMatch(/and building_key = '[a-z0-9_]+'/);
      // 손대지 않은 줄만: 마이그레이션이 넣은 무작위 id + 나머지 칸이 기본값.
      expect(update).toContain(`guest_link_id ~ '${RANDOM_GUEST_LINK_ID_SQL_PATTERN}'`);
      expect(update).toContain("whole_unit = false");
      expect(update).toContain("room_label_aliases = '{}'::jsonb");
      expect(update).toContain("extra_names = '{}'::jsonb");
      expect(update).toContain("name_aliases = '{}'::text[]");
      // S2 칸 · 순서 · 이름은 건드리지 않는다.
      expect(update).not.toMatch(/sort_order|checkin_enabled|room_code|payroll_summary_code|canonical_name|name_(ko|ja|en)\b/);
    }
    expect(sql).toContain("set guest_link_id = 'takadanobaba'");
    expect(sql).toContain(`room_label_aliases = '{"401_2":"4","401-2":"4"}'::jsonb`);
    expect(sql).toContain(`extra_names = '{"zh-Hans":"高田马场"}'::jsonb`);
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    // 건너뛴 건물(줄 없음 · 이미 고침)은 키를 NOTICE 로 알린다.
    expect(sql.match(/if v_rows = 0 then\s+raise notice '[^']*skipped %[^']*', '[a-z0-9_]+';/g) ?? []).toHaveLength(rows.length);
    expect(sql).not.toMatch(/password|keybox|access_code|door|wifi|passcode/i);
  });

  it("UPDATE SQL — 끝 상태가 기대와 다르면 전체를 되돌린다(SQL Editor 는 NOTICE 를 보여 주지 않는다)", () => {
    const sql = renderBuildingsCheckinSeedSql({ slug: "example-co" }, rows);
    const lastUpdate = sql.lastIndexOf("update public.buildings");
    const verify = sql.indexOf("final state differs");
    expect(verify).toBeGreaterThan(lastUpdate);
    expect(verify).toBeLessThan(sql.indexOf("$seed$;"));
    expect(sql).toMatch(/if v_wrong is not null then\s+raise exception/);
    // 줄이 없거나(left join) 다섯 값 가운데 하나라도 다르면 틀린 것이다.
    const check = sql.slice(sql.lastIndexOf("select string_agg", verify), verify);
    expect(check).toContain("left join public.buildings b");
    expect(check).toContain("b.id is null");
    for (const column of ["guest_link_id", "whole_unit", "room_label_aliases", "extra_names", "name_aliases"]) {
      expect(check).toContain(`b.${column} is distinct from w.${column}`);
    }
    // commit 뒤에 결과를 눈으로 보는 select 가 실제 문장으로 나온다(주석이 아니다).
    const afterCommit = sql.slice(sql.indexOf("\ncommit;"));
    expect(afterCommit).toMatch(/\nselect b\.building_key, b\.guest_link_id, b\.whole_unit[\s\S]*from public\.buildings b[\s\S]*where o\.slug = 'example-co'[\s\S]*order by b\.building_key;/);
  });

  it("UPDATE SQL — 다른 건물이 이미 쓰는 링크 id 가 있으면 쓰기 전에 멈춘다(유일 충돌)", () => {
    const sql = renderBuildingsCheckinSeedSql({ slug: "example-co" }, rows);
    const guard = sql.indexOf("already used by another building");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(sql.indexOf("update public.buildings"));
    // 자기 줄(같은 조직 · 같은 건물 키)이 이미 그 id 를 쓰는 것은 충돌이 아니다(다시 돌리기).
    expect(sql).toMatch(/not \(b\.organization_id = v_org and b\.building_key = w\.building_key\)/);
    expect(sql).toMatch(/if v_taken is not null then\s+raise exception/);
  });

  it("라벨 — 주석 · raise 글을 깨는 글자는 빼고, 본문 구분자는 거절한다", () => {
    const sql = renderBuildingsCheckinSeedSql({ name: "Maple\nStay 100% $x 'Co'" }, rows);
    expect(sql).toContain("-- 대상 조직: name MapleStay 100 x ''Co'' ");
    expect(sql).toContain("from public.organizations where name = 'Maple\nStay 100% $x ''Co'''");
    expect(() => renderBuildingsCheckinSeedSql({ name: "a $seed$ b" }, rows)).toThrow();
    expect(() => renderBuildingsCheckinSeedSql({ slug: "example-co" }, [{ ...rows[0], guest_link_id: "Bad Id" }])).toThrow();
    expect(() => renderBuildingsCheckinSeedSql({ slug: "example-co" }, [{ ...rows[0], guest_link_id: "0a1b2c3d4e" }])).toThrow();
    expect(() => renderBuildingsCheckinSeedSql({ slug: "example-co" }, [rows[0], { ...rows[1], guest_link_id: rows[0].guest_link_id }])).toThrow();
  });

  it("처음 넣는 시드(insert)와 S2 시드는 체크인 칸을 건드리지 않는다 — 링크 id 는 무작위로 남고 이 시드가 채운다", () => {
    const sql = renderBuildingsSeedSql({ slug: "example-co" }, buildLegacyBuildingSeedRows(), ["Maple House"]);
    for (const column of NEW_COLUMNS) expect(sql).not.toContain(column);
    // 별칭도 이 시드 몫이다(전체 시드가 먼저 채우면 「손대지 않은 줄」이 아니게 된다).
    for (const r of buildLegacyBuildingSeedRows()) expect(r.name_aliases).toEqual([]);
  });
});
