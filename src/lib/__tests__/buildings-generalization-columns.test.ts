import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  BUILDING_COLUMNS,
  BUILDING_COLUMNS_BASE,
  CLIENT_OMITTED_BUILDING_FIELDS,
  buildingRowToRecord,
  indexBuildingCatalog,
  toClientBuildingCatalog,
  type BuildingRow,
} from "@/lib/buildings/catalog-model";

import {
  buildLegacyBuildingSeedRows,
  renderBuildingsGeneralizationSeedSql,
  renderBuildingsSeedSql,
} from "../../../scripts/dev/buildings-seed-data";

// 0-D ⑤ S2 — 건물 칸 더하기(operational_excluded · checkin_enabled · room_code_* · payroll_summary_code · name_aliases).
// 예시 건물은 가짜(어느 회사 것도 아님). 고객 1번 값은 개발용 시드(scripts/dev)에서만 읽는다.

const NEW_COLUMNS = [
  "operational_excluded",
  "checkin_enabled",
  "room_code_style",
  "room_code_prefix",
  "payroll_summary_code",
  "name_aliases",
] as const;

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

describe("카탈로그 모델 — 새 칸 읽기", () => {
  it("DB 값을 그대로 옮긴다", () => {
    const record = buildingRowToRecord(
      row({
        operational_excluded: true,
        checkin_enabled: true,
        room_code_style: "first_digit",
        room_code_prefix: "MP",
        payroll_summary_code: "M2",
        name_aliases: ["Maple", " 단풍집 ", ""],
      }),
    );
    expect(record.operationalExcluded).toBe(true);
    expect(record.checkinEnabled).toBe(true);
    expect(record.roomCodeStyle).toBe("first_digit");
    expect(record.roomCodePrefix).toBe("MP");
    expect(record.payrollSummaryCode).toBe("M2");
    expect(record.nameAliases).toEqual(["Maple", "단풍집"]);
  });

  it("새 회사 기본값 — 규칙 없음", () => {
    const record = buildingRowToRecord(row());
    expect(record).toMatchObject({
      operationalExcluded: false,
      checkinEnabled: false,
      roomCodeStyle: "raw",
      roomCodePrefix: null,
      payrollSummaryCode: null,
      nameAliases: [],
    });
  });

  it("칸이 아직 없는 줄(마이그레이션 전 · 옛 캐시)도 기본값으로 읽는다", () => {
    const legacy = { ...row() } as Record<string, unknown>;
    for (const column of NEW_COLUMNS) delete legacy[column];
    const record = buildingRowToRecord(legacy as unknown as BuildingRow);
    expect(record).toMatchObject({
      operationalExcluded: false,
      checkinEnabled: false,
      roomCodeStyle: "raw",
      roomCodePrefix: null,
      payrollSummaryCode: null,
      nameAliases: [],
    });
  });

  it("모르는 방식 · 빈 글자는 기본값으로", () => {
    const record = buildingRowToRecord(row({ room_code_style: "sideways", room_code_prefix: "  ", payroll_summary_code: "" }));
    expect(record.roomCodeStyle).toBe("raw");
    expect(record.roomCodePrefix).toBeNull();
    expect(record.payrollSummaryCode).toBeNull();
  });

  it("클라이언트로는 운영 규칙 칸을 넘기지 않는다 — 다시 색인하면 기본값", () => {
    const catalog = indexBuildingCatalog([
      buildingRowToRecord(
        row({ operational_excluded: true, checkin_enabled: true, room_code_style: "digits", room_code_prefix: "MP", payroll_summary_code: "M2", name_aliases: ["Maple"] }),
      ),
    ]);
    const client = JSON.parse(JSON.stringify(toClientBuildingCatalog(catalog))) as ReturnType<typeof toClientBuildingCatalog>;
    for (const field of CLIENT_OMITTED_BUILDING_FIELDS) expect(client.buildings[0]).not.toHaveProperty(field);
    expect(JSON.stringify(client)).not.toMatch(/"M2"|"MP"|Aliases/);
    expect(client.buildings[0].checkinEnabled).toBe(true);

    const again = indexBuildingCatalog(client.buildings);
    expect(again.all[0]).toMatchObject({
      operationalExcluded: false,
      roomCodeStyle: "raw",
      roomCodePrefix: null,
      payrollSummaryCode: null,
      nameAliases: [],
      checkinEnabled: true,
    });
    // 서버 기록은 색인해도 같은 객체다(값을 잃지 않는다).
    expect(catalog.all[0].payrollSummaryCode).toBe("M2");
  });

  it("읽는 칸 목록에 새 칸이 다 있고, 옛 목록에는 없다", () => {
    for (const column of NEW_COLUMNS) {
      expect(BUILDING_COLUMNS).toContain(column);
      expect(BUILDING_COLUMNS_BASE).not.toContain(column);
    }
  });
});

const root = path.resolve(__dirname, "../../..");
const migration = readFileSync(path.join(root, "supabase/migrations/202701210101_buildings_generalization_columns.sql"), "utf8");
/** 주석을 뺀 실행 SQL. */
const migrationSql = migration
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");

describe("마이그레이션 글 — 202701210101", () => {
  it("칸마다 기본값이 있거나 null 을 허용한다(있는 줄이 깨지지 않는다)", () => {
    const expected: Record<(typeof NEW_COLUMNS)[number], RegExp> = {
      operational_excluded: /add column if not exists operational_excluded boolean not null default false/,
      checkin_enabled: /add column if not exists checkin_enabled boolean not null default false/,
      room_code_style: /add column if not exists room_code_style text not null default 'raw'/,
      room_code_prefix: /add column if not exists room_code_prefix text[,;\n]/,
      payroll_summary_code: /add column if not exists payroll_summary_code text[,;\n]/,
      name_aliases: /add column if not exists name_aliases text\[\] not null default '\{\}'::text\[\]/,
    };
    for (const column of NEW_COLUMNS) expect(migrationSql).toMatch(expected[column]);
    // not null 인데 기본값이 없는 칸이 없다.
    for (const line of migrationSql.split("\n").filter((l) => l.includes("add column"))) {
      if (line.includes("not null")) expect(line).toContain("default");
    }
  });

  it("스키마만 — 회사 값 · 권한 변경 · 데이터 쓰기가 없다", () => {
    expect(migrationSql).not.toMatch(/\b(insert into|update public|delete from)\b/i);
    expect(migrationSql).not.toMatch(/\b(grant|revoke)\b/i);
    expect(migrationSql).not.toMatch(/create policy|drop policy|disable row level security/i);
    expect(migrationSql).not.toMatch(/organizations/i);
    expect(migrationSql).not.toMatch(/\bslug\b|[0-9a-f]{8}-[0-9a-f]{4}-/i);
    // DB 에 한국어 글을 넣지 않는다(Q9) — 주석 밖 SQL 에 한글 없음.
    expect(migrationSql).not.toMatch(/[가-힣]/);
  });

  it("방식 · 접두어 · 급여 코드 · 별칭에 check 제약", () => {
    expect(migrationSql).toContain("check (room_code_style in ('raw', 'digits', 'first_digit'))");
    expect(migrationSql).toContain("room_code_prefix ~ '^[A-Za-z0-9]{1,8}$'");
    expect(migrationSql).toContain("payroll_summary_code ~ '^[A-Za-z0-9]{1,8}$'");
    expect(migrationSql).toContain("cardinality(name_aliases) <= 50");
  });

  it("옛 마이그레이션 파일은 그대로(새 칸 이름이 없다)", () => {
    const original = readFileSync(path.join(root, "supabase/migrations/202612080001_buildings.sql"), "utf8");
    for (const column of NEW_COLUMNS) expect(original).not.toContain(column);
  });
});

describe("고객 1번 시드 — 새 칸", () => {
  const rows = buildLegacyBuildingSeedRows();
  const byKey = new Map(rows.map((r) => [r.building_key, r] as const));

  it("코드에 박혀 있던 값 그대로", () => {
    const pick = (key: string) => {
      const r = byKey.get(key)!;
      return [r.room_code_style, r.room_code_prefix, r.payroll_summary_code, r.operational_excluded, r.checkin_enabled];
    };
    expect(pick("arakicho_a")).toEqual(["digits", "AA", "AA", false, true]);
    expect(pick("arakicho_b")).toEqual(["digits", "AB", "AB", false, true]);
    // 방 코드 접두어(K · T)와 급여 코드(KK · T2)는 지금 코드에서도 다르다 — 그대로 둔다.
    expect(pick("kabukicho")).toEqual(["digits", "K", "KK", false, true]);
    expect(pick("takadanobaba")).toEqual(["first_digit", "T", "T2", false, true]);
    expect(pick("stay_ari")).toEqual(["digits", null, null, false, true]);
    for (const key of ["okubo_a", "okubo_b", "okubo_c"]) expect(pick(key)).toEqual(["raw", null, null, false, true]);
    expect(pick("sano")).toEqual(["raw", null, null, true, false]);
    expect(rows).toHaveLength(9);
  });

  it("시드 값이 DB 제약에 맞는다", () => {
    for (const r of rows) {
      expect(["raw", "digits", "first_digit"]).toContain(r.room_code_style);
      if (r.room_code_prefix !== null) expect(r.room_code_prefix).toMatch(/^[A-Za-z0-9]{1,8}$/);
      if (r.payroll_summary_code !== null) expect(r.payroll_summary_code).toMatch(/^[A-Za-z0-9]{1,8}$/);
      expect(r.name_aliases).toEqual([]);
    }
  });

  it("새 칸 UPDATE SQL — 조직 조건 + 건물 키로만, 조직이 정확히 한 곳이 아니면 멈춘다", () => {
    const sql = renderBuildingsGeneralizationSeedSql({ slug: "example-co" }, rows);
    expect(sql).toContain("from public.organizations where slug = 'example-co'");
    expect(sql).toMatch(/if v_orgs <> 1 then\s+raise exception/);
    const updates = sql.match(/update public\.buildings[\s\S]*?;/g) ?? [];
    expect(updates).toHaveLength(rows.length);
    for (const update of updates) {
      expect(update).toContain("where organization_id = v_org");
      expect(update).toMatch(/and building_key = '[a-z0-9_]+'/);
      // 설정에서 이미 고친 줄은 덮지 않는다(기본값 그대로일 때만).
      expect(update).toContain("room_code_style = 'raw'");
      expect(update).toContain("payroll_summary_code is null");
    }
    // 조직 id(uuid)를 박지 않는다 · 순서는 기본으로 건드리지 않는다.
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(sql).not.toContain("sort_order");
    // 건너뛴 건물(줄 없음 · 이미 고침)은 키를 NOTICE 로 알린다.
    expect(sql.match(/if v_rows = 0 then\s+raise notice '[^']*skipped %[^']*', '[a-z0-9_]+';/g) ?? []).toHaveLength(rows.length);
    expect(sql).not.toContain("경고(--with-automation-order)");
    expect(sql).not.toMatch(/password|keybox|access_code/i);
  });

  it("자동 알림 순서를 sort_order 로 옮기는 건 고를 때만", () => {
    const sql = renderBuildingsGeneralizationSeedSql({ slug: "example-co" }, rows, { automationOrder: true });
    expect(sql.split("\n")[0]).toContain("경고(--with-automation-order)");
    const order = [...sql.matchAll(/set sort_order = (\d+)\s+where organization_id = v_org and building_key = '([a-z0-9_]+)'/g)].map((m) => [m[2], Number(m[1])]);
    expect(order).toEqual([
      ["arakicho_a", 10],
      ["arakicho_b", 20],
      ["kabukicho", 30],
      ["takadanobaba", 40],
      ["okubo_a", 50],
      ["okubo_b", 60],
      ["okubo_c", 70],
      ["stay_ari", 80],
      ["sano", 90],
    ]);
  });

  it("처음 넣는 시드(insert)도 새 칸을 같이 넣는다", () => {
    const sql = renderBuildingsSeedSql({ slug: "example-co" }, rows, ["Maple House"]);
    for (const column of NEW_COLUMNS) expect(sql).toContain(column);
  });
});

describe("시드 라벨 — 주석 · raise 글을 깨는 글자", () => {
  it("줄바꿈 · $ · % 는 라벨에서 빼고, 조직 조건은 따옴표 처리한다", () => {
    const sql = renderBuildingsGeneralizationSeedSql({ name: "Maple\nStay 100% $x 'Co'" }, buildLegacyBuildingSeedRows());
    expect(sql).toContain("-- 대상 조직: name MapleStay 100 x ''Co'' ");
    expect(sql).not.toMatch(/matched % rows[^\n]*%[^\n]*%/);
    expect(sql).toContain("do $seed$");
  });

  it("본문 구분자를 담은 이름은 거절한다", () => {
    expect(() => renderBuildingsGeneralizationSeedSql({ name: "a $seed$ b" }, buildLegacyBuildingSeedRows())).toThrow();
  });
});
