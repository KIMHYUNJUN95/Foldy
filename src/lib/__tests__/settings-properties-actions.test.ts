import { beforeEach, describe, expect, it, vi } from "vitest";

// 설정 › 숙소 정보(0-D ④) 서버 액션 — 권한 · 회사 분리 · 키 · 자동 연결(미리 보기 = 실행).
// 가짜 DB 는 메모리 표 + 진짜 orgScoped(organization_id 조건이 실제로 걸리는지까지 본다).

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = { buildings: [], properties: [] };
type DbError = { code: string; message?: string };
type Result = { data: unknown; error: DbError | null };
/**
 * 실행 직전 끼어들기 — 다른 사람의 동시 쓰기(경쟁)나 DB 오류를 흉내 낸다. 오류를 돌려주면 그 쿼리는 실패한다.
 * `beforeEach` 에서 비운다.
 */
let hook: ((table: string, op: "select" | "update" | "insert", values: Row | null) => DbError | void) | null = null;

class FakeQuery implements PromiseLike<Result> {
  private op: "select" | "update" | "insert" = "select";
  private values: Row | null = null;
  private filters: ((row: Row) => boolean)[] = [];
  private mode: "many" | "maybe" | "single" = "many";
  private limitN: number | null = null;
  constructor(private table: string) {}
  select() {
    return this;
  }
  update(values: Row) {
    this.op = "update";
    this.values = values;
    return this;
  }
  insert(values: Row) {
    this.op = "insert";
    this.values = values;
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push((row) => row[column] !== value);
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  private sorts: { column: string; ascending: boolean }[] = [];
  order(column: string, options?: { ascending?: boolean }) {
    this.sorts.push({ column, ascending: options?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  private run(): Result {
    const injected = hook?.(this.table, this.op, this.values);
    if (injected) return { data: null, error: injected };
    const rows = tables[this.table] ?? (tables[this.table] = []);
    let out: Row[];
    if (this.op === "insert") {
      const row = { id: crypto.randomUUID(), ...this.values };
      rows.push(row);
      out = [row];
    } else {
      out = rows.filter((row) => this.filters.every((f) => f(row)));
      if (this.op === "update") for (const row of out) Object.assign(row, this.values);
    }
    for (const sort of [...this.sorts].reverse()) {
      out = [...out].sort((a, b) => {
        const x = a[sort.column] as number | string;
        const y = b[sort.column] as number | string;
        return (x < y ? -1 : x > y ? 1 : 0) * (sort.ascending ? 1 : -1);
      });
    }
    if (this.limitN !== null) out = out.slice(0, this.limitN);
    const data = this.mode === "many" ? out.map((r) => ({ ...r })) : out[0] ? { ...out[0] } : null;
    return { data, error: null };
  }
  then<A, B>(onOk?: ((v: Result) => A | PromiseLike<A>) | null, onErr?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(onOk, onErr);
  }
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ from: (t: string) => new FakeQuery(t) }) }));
const logActivity = vi.hoisted(() => vi.fn<(entry: Record<string, unknown>) => Promise<undefined>>(async () => undefined));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: logActivity }));
vi.mock("@/lib/buildings/catalog", () => ({ revalidateBuildingCatalog: vi.fn() }));

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
let capabilities: string[] = ["property_info.edit"];
let organizationId: string | null = ORG_A;
let orgTier: "admin" | "manager" | "staff" | null = "admin";
let platformOperator = false;

vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: vi.fn(async () => ({
    ok: true,
    session: {
      user: { id: "11111111-1111-4111-8111-111111111111", name: "Tester", orgTier, platformOperator },
      organization: { id: organizationId },
      capabilities,
    },
  })),
}));
vi.mock("@/lib/session", () => ({ hasOrganizationContext: (s: { organization: { id: string | null } }) => Boolean(s.organization.id) }));

const actions = await import("@/app/admin/settings/properties/actions");

function buildingRow(id: string, org: string, key: string, en: string, status = "active", sort = 10): Row {
  return {
    id,
    organization_id: org,
    building_key: key,
    canonical_name: en,
    name_ko: null,
    name_ja: null,
    name_en: en,
    sort_order: sort,
    kind: "hotel",
    status,
    address_ko: null,
    address_ja: null,
    address_en: null,
    map_url: null,
    lat: null,
    lng: null,
    map_style: null,
    timezone: "Asia/Tokyo",
    country_code: "JP",
    guest_keybox_visible: false,
    property_client_id: null,
    created_at: "2026-12-07T00:00:00Z",
    updated_at: "2026-12-07T00:00:00Z",
  };
}

const A1 = "aaaaaaaa-0000-4000-8000-000000000001";
const A2 = "aaaaaaaa-0000-4000-8000-000000000002";
const B1 = "bbbbbbbb-0000-4000-8000-000000000001";
const PA = "cccccccc-0000-4000-8000-00000000000a";
const PA2 = "cccccccc-0000-4000-8000-00000000000c";
const PB = "cccccccc-0000-4000-8000-00000000000b";
/** 화면이 본 순서 — 지금 DB 의 활성 건물 sort_order 그대로. */
const seenNow = () =>
  tables.buildings
    .filter((r) => r.organization_id === ORG_A && r.status === "active")
    .map((r) => ({ id: r.id as string, sortOrder: r.sort_order as number }));
const form = { names: { ko: "", ja: "", en: "Maple House" }, kind: "hotel", mapUrl: "", lat: "", lng: "", addresses: { ko: "", ja: "", en: "" } };

beforeEach(() => {
  hook = null;
  capabilities = ["property_info.edit"];
  organizationId = ORG_A;
  orgTier = "admin";
  platformOperator = false;
  tables.buildings = [buildingRow(A1, ORG_A, "maple", "Maple House", "active", 10), buildingRow(A2, ORG_A, "cedar", "Cedar Hotel", "active", 20), buildingRow(B1, ORG_B, "other", "Other Co Inn")];
  tables.properties = [
    { id: PA, organization_id: ORG_A, name: "Maple House", building_id: null, status: "active" },
    { id: PA2, organization_id: ORG_A, name: "Nothing Alike", building_id: null, status: "active" },
    { id: PB, organization_id: ORG_B, name: "Other Co Inn", building_id: null, status: "active" },
  ];
});

describe("권한", () => {
  it("property_info.edit 가 없으면 모든 쓰기가 forbidden, DB 는 그대로", async () => {
    capabilities = [];
    const before = JSON.stringify(tables);
    expect(await actions.saveBuildingAction({ id: A1, form })).toEqual({ ok: false, error: "forbidden" });
    expect(await actions.createBuildingAction({ key: "new_one", form })).toEqual({ ok: false, error: "forbidden" });
    expect(await actions.reorderBuildingsAction({ ids: [A2, A1], seen: seenNow() })).toEqual({ ok: false, error: "forbidden" });
    expect(await actions.setBuildingArchivedAction({ id: A1, archived: true })).toEqual({ ok: false, error: "forbidden" });
    expect(await actions.linkPropertyAction({ propertyId: PA, buildingId: A1 })).toEqual({ ok: false, error: "forbidden" });
    expect(await actions.applyAutoLinkAction({ pairs: [{ propertyId: PA, buildingId: A1 }] })).toEqual({ ok: false, error: "forbidden" });
    expect(JSON.stringify(tables)).toBe(before);
  });
  it("회사 없는 세션(운영자 가상 조직 포함)도 forbidden", async () => {
    organizationId = null;
    expect(await actions.saveBuildingAction({ id: A1, form })).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("다른 회사 id", () => {
  it("다른 회사 건물 고치기 · 보관 → not_found, 그 줄은 그대로", async () => {
    expect(await actions.saveBuildingAction({ id: B1, form })).toEqual({ ok: false, error: "not_found" });
    expect(await actions.setBuildingArchivedAction({ id: B1, archived: true })).toEqual({ ok: false, error: "not_found" });
    const b1 = tables.buildings.find((r) => r.id === B1)!;
    expect(b1.name_en).toBe("Other Co Inn");
    expect(b1.status).toBe("active");
  });
  it("다른 회사 숙소 · 건물 붙이기 → not_found", async () => {
    expect(await actions.linkPropertyAction({ propertyId: PB, buildingId: A1 })).toEqual({ ok: false, error: "not_found" });
    expect(await actions.linkPropertyAction({ propertyId: PA, buildingId: B1 })).toEqual({ ok: false, error: "not_found" });
    expect(tables.properties.find((r) => r.id === PB)!.building_id).toBeNull();
  });
  it("순서에 다른 회사 건물을 섞으면 거절", async () => {
    expect((await actions.reorderBuildingsAction({ ids: [A2, A1, B1], seen: seenNow() })).ok).toBe(false);
  });
  it("「건물로 만들기」에 다른 회사 숙소 → not_found, 건물도 안 생긴다", async () => {
    const count = tables.buildings.length;
    expect(await actions.createBuildingAction({ key: "steal", form, fromPropertyId: PB })).toEqual({ ok: false, error: "not_found" });
    expect(tables.buildings.length).toBe(count);
  });
});

describe("만들기 · 고치기", () => {
  it("나쁜 키는 invalid_key", async () => {
    for (const key of ["Maple", "maple-house", "", "a".repeat(41), "한글"]) {
      expect(await actions.createBuildingAction({ key, form })).toEqual({ ok: false, error: "invalid_key" });
    }
  });
  it("새 건물은 이 회사로, 맨 아래 순서, 숙소를 바로 붙인다", async () => {
    const result = await actions.createBuildingAction({ key: "birch", form: { ...form, names: { ...form.names, en: "Birch" } }, fromPropertyId: PA2 });
    expect(result).toEqual({ ok: true, key: "birch" });
    const created = tables.buildings.find((r) => r.building_key === "birch")!;
    expect(created.organization_id).toBe(ORG_A);
    expect(created.sort_order).toBe(30);
    expect(tables.properties.find((r) => r.id === PA2)!.building_id).toBe(created.id);
  });
  it("고치기는 키 · 기준 이름을 바꾸지 않는다", async () => {
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, names: { ko: "메이플", ja: "", en: "Maple 2" } } })).toEqual({ ok: true });
    const a1 = tables.buildings.find((r) => r.id === A1)!;
    expect(a1.name_en).toBe("Maple 2");
    expect(a1.building_key).toBe("maple");
    expect(a1.canonical_name).toBe("Maple House");
  });
  it("순서 바꾸기 — 10, 20 … 으로 다시 매긴다", async () => {
    expect(await actions.reorderBuildingsAction({ ids: [A2, A1], seen: seenNow() })).toEqual({ ok: true });
    expect(tables.buildings.find((r) => r.id === A2)!.sort_order).toBe(10);
    expect(tables.buildings.find((r) => r.id === A1)!.sort_order).toBe(20);
  });
});

describe("순서 — 동시에 고칠 때", () => {
  const sortOf = (id: string) => tables.buildings.find((r) => r.id === id)!.sort_order;
  it("화면이 본 순서가 지금 DB 와 다르면 stale, 아무것도 안 바꾼다", async () => {
    const seen = [
      { id: A1, sortOrder: 20 },
      { id: A2, sortOrder: 10 },
    ];
    expect(await actions.reorderBuildingsAction({ ids: [A2, A1], seen })).toEqual({ ok: false, error: "stale" });
    expect([sortOf(A1), sortOf(A2)]).toEqual([10, 20]);
  });
  it("본 순서에 건물이 빠졌거나 남으면(그사이 추가 · 보관) stale", async () => {
    expect(await actions.reorderBuildingsAction({ ids: [A2, A1], seen: [{ id: A1, sortOrder: 10 }] })).toEqual({ ok: false, error: "stale" });
  });
  it("읽은 뒤 쓰기 전에 누가 먼저 바꿨으면(조건부 쓰기에서 0줄) stale, 같은 번호는 다시 매긴다", async () => {
    let raced = false;
    hook = (table, op) => {
      if (table !== "buildings" || op !== "update" || raced) return;
      raced = true;
      // 다른 사람이 A1 을 A2 와 같은 자리로 옮겼다
      tables.buildings.find((r) => r.id === A1)!.sort_order = 20;
    };
    expect(await actions.reorderBuildingsAction({ ids: [A2, A1], seen: seenNow() })).toEqual({ ok: false, error: "stale" });
    const orders = [sortOf(A1), sortOf(A2)];
    expect(new Set(orders).size).toBe(2);
  });
  it("쓰기 오류면 save_failed", async () => {
    hook = (table, op) => (table === "buildings" && op === "update" ? { code: "XX000" } : undefined);
    expect(await actions.reorderBuildingsAction({ ids: [A2, A1], seen: seenNow() })).toEqual({ ok: false, error: "save_failed" });
  });
  it("새 건물과 동시에 다른 건물이 같은 번호(max+10)를 받으면 만든 뒤 다시 매긴다", async () => {
    hook = (table, op) => {
      if (table !== "buildings" || op !== "insert") return;
      hook = null;
      tables.buildings.push(buildingRow("aaaaaaaa-0000-4000-8000-000000000003", ORG_A, "rival", "Rival", "active", 30));
    };
    expect(await actions.createBuildingAction({ key: "birch", form: { ...form, names: { ...form.names, en: "Birch" } } })).toEqual({ ok: true, key: "birch" });
    const active = tables.buildings.filter((r) => r.organization_id === ORG_A && r.status === "active").map((r) => r.sort_order);
    expect(new Set(active).size).toBe(active.length);
  });
  it("보관 풀기도 같은 번호가 생기면 다시 매긴다", async () => {
    tables.buildings.push(buildingRow("aaaaaaaa-0000-4000-8000-000000000004", ORG_A, "old", "Old Inn", "archived", 5));
    hook = (table, op, values) => {
      if (table !== "buildings" || op !== "update" || values?.status !== "active") return;
      hook = null;
      tables.buildings.push(buildingRow("aaaaaaaa-0000-4000-8000-000000000005", ORG_A, "rival2", "Rival 2", "active", 30));
    };
    expect(await actions.setBuildingArchivedAction({ id: "aaaaaaaa-0000-4000-8000-000000000004", archived: false })).toEqual({ ok: true });
    const active = tables.buildings.filter((r) => r.organization_id === ORG_A && r.status === "active").map((r) => r.sort_order);
    expect(new Set(active).size).toBe(active.length);
  });
});

describe("만들기 — 숙소 붙이기만 실패", () => {
  it("건물은 만들고 linkFailed 를 따로 알린다", async () => {
    hook = (table, op) => (table === "properties" && op === "update" ? { code: "XX000" } : undefined);
    const result = await actions.createBuildingAction({ key: "birch", form: { ...form, names: { ...form.names, en: "Birch" } }, fromPropertyId: PA2 });
    expect(result).toEqual({ ok: true, key: "birch", linkFailed: true });
    expect(tables.buildings.some((r) => r.building_key === "birch")).toBe(true);
    expect(tables.properties.find((r) => r.id === PA2)!.building_id).toBeNull();
  });
});

describe("이름 · 키 겹침 — 제약 이름으로 가린다", () => {
  it("기준 이름 제약이면 duplicate_name, 키 제약이면 duplicate_key", async () => {
    hook = (table, op) => (table === "buildings" && op === "insert" ? { code: "23505", message: 'duplicate key value violates unique constraint "buildings_org_canonical_unique"' } : undefined);
    expect(await actions.createBuildingAction({ key: "birch", form })).toEqual({ ok: false, error: "duplicate_name" });
    hook = (table, op) => (table === "buildings" && op === "insert" ? { code: "23505", message: 'duplicate key value violates unique constraint "buildings_org_key_unique"' } : undefined);
    expect(await actions.createBuildingAction({ key: "birch", form })).toEqual({ ok: false, error: "duplicate_key" });
  });
});

describe("자동 연결 — 미리 보기와 실행이 같다", () => {
  it("화면이 본 짝 그대로면 그 짝만 붙인다", async () => {
    const { planAutoLink, autoLinkPairs } = await import("@/app/admin/settings/properties/properties-model");
    const { buildingRowToRecord } = await import("@/lib/buildings/catalog-model");
    const preview = autoLinkPairs(
      planAutoLink(
        tables.properties.filter((p) => p.organization_id === ORG_A && !p.building_id).map((p) => ({ id: p.id as string, name: p.name as string })),
        tables.buildings.filter((b) => b.organization_id === ORG_A).map((b) => buildingRowToRecord(b as never)),
      ),
    );
    expect(preview).toEqual([{ propertyId: PA, buildingId: A1 }]);
    expect(await actions.applyAutoLinkAction({ pairs: preview })).toEqual({ ok: true, linked: 1 });
    expect(tables.properties.find((r) => r.id === PA)!.building_id).toBe(A1);
    expect(tables.properties.find((r) => r.id === PA2)!.building_id).toBeNull();
    expect(tables.properties.find((r) => r.id === PB)!.building_id).toBeNull();
  });
  it("그사이 바뀌었으면(다른 짝) stale, 아무것도 안 붙인다", async () => {
    expect(await actions.applyAutoLinkAction({ pairs: [{ propertyId: PA, buildingId: A2 }] })).toEqual({ ok: false, error: "stale" });
    expect(tables.properties.find((r) => r.id === PA)!.building_id).toBeNull();
  });
  it("같은 숙소를 두 번 넣은 짝은 invalid", async () => {
    expect(
      await actions.applyAutoLinkAction({ pairs: [{ propertyId: PA, buildingId: A1 }, { propertyId: PA, buildingId: A1 }] }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(tables.properties.find((r) => r.id === PA)!.building_id).toBeNull();
  });
  it("linked 는 실제로 바뀐 줄 수 — 그사이 누가 먼저 붙였으면 그 줄은 세지 않는다", async () => {
    hook = (table, op) => {
      if (table !== "properties" || op !== "update") return;
      hook = null;
      tables.properties.find((r) => r.id === PA)!.building_id = A2;
    };
    expect(await actions.applyAutoLinkAction({ pairs: [{ propertyId: PA, buildingId: A1 }] })).toEqual({ ok: true, linked: 0 });
    expect(tables.properties.find((r) => r.id === PA)!.building_id).toBe(A2);
  });
  it("다른 회사 숙소를 짝에 넣어도 stale", async () => {
    expect(
      await actions.applyAutoLinkAction({ pairs: [{ propertyId: PA, buildingId: A1 }, { propertyId: PB, buildingId: A1 }] }),
    ).toEqual({ ok: false, error: "stale" });
    expect(tables.properties.find((r) => r.id === PB)!.building_id).toBeNull();
  });
});

// 0-D ⑤ S2 — 운영 설정 칸(현장 운영 제외 · 셀프 체크인 · 방 코드 · 급여 코드).
describe("운영 설정 칸 저장", () => {
  const operations = { operationalExcluded: true, checkinEnabled: true, roomCodeStyle: "first_digit", roomCodePrefix: " MP ", payrollSummaryCode: "M2" };
  const opsColumns = ["operational_excluded", "checkin_enabled", "room_code_style", "room_code_prefix", "payroll_summary_code"] as const;
  const opsOf = (id: string) => {
    const found = tables.buildings.find((r) => r.id === id)!;
    return Object.fromEntries(opsColumns.map((c) => [c, found[c]]));
  };

  it("다듬어서 저장한다", async () => {
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations } })).toEqual({ ok: true });
    expect(opsOf(A1)).toEqual({
      operational_excluded: true,
      checkin_enabled: true,
      room_code_style: "first_digit",
      room_code_prefix: "MP",
      payroll_summary_code: "M2",
    });
  });
  it("방식이 「방 이름 그대로」면 접두어를 비운다 · 빈 급여 코드는 null", async () => {
    await actions.saveBuildingAction({ id: A1, form: { ...form, operations } });
    const next = { ...operations, roomCodeStyle: "raw", roomCodePrefix: "MP", payrollSummaryCode: " " };
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations: next } })).toEqual({ ok: true });
    expect(opsOf(A1)).toMatchObject({ room_code_style: "raw", room_code_prefix: null, payroll_summary_code: null });
  });
  it("운영 칸이 없는 요청(옛 화면)은 그 칸을 건드리지 않는다", async () => {
    await actions.saveBuildingAction({ id: A1, form: { ...form, operations } });
    const before = opsOf(A1);
    expect(await actions.saveBuildingAction({ id: A1, form })).toEqual({ ok: true });
    expect(opsOf(A1)).toEqual(before);
  });
  it("나쁜 접두어 · 급여 코드 · 방식 · 켜고 끄기 값은 거절하고 DB 는 그대로", async () => {
    const before = JSON.stringify(tables);
    for (const roomCodePrefix of ["가나", "A-1", "A B", "ABCDEFGHI", "'; drop"]) {
      expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations: { ...operations, roomCodePrefix } } })).toEqual({ ok: false, error: "room_code_prefix" });
    }
    for (const payrollSummaryCode of ["급여", "K_K", "ABCDEFGHI"]) {
      expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations: { ...operations, payrollSummaryCode } } })).toEqual({ ok: false, error: "payroll_code" });
    }
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations: { ...operations, roomCodeStyle: "sideways" } } })).toEqual({ ok: false, error: "operations" });
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations: { ...operations, checkinEnabled: "yes" } } })).toEqual({ ok: false, error: "operations" });
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations: "x" } })).toEqual({ ok: false, error: "operations" });
    expect(JSON.stringify(tables)).toBe(before);
  });
  it("권한이 없으면 forbidden, 다른 회사 건물이면 not_found — 값은 그대로", async () => {
    const before = JSON.stringify(tables);
    expect(await actions.saveBuildingAction({ id: B1, form: { ...form, operations } })).toEqual({ ok: false, error: "not_found" });
    capabilities = [];
    expect(await actions.saveBuildingAction({ id: A1, form: { ...form, operations } })).toEqual({ ok: false, error: "forbidden" });
    expect(JSON.stringify(tables)).toBe(before);
  });
  it("새 건물에도 운영 칸을 넣을 수 있다(이 회사로만)", async () => {
    const result = await actions.createBuildingAction({ key: "birch", form: { ...form, names: { ...form.names, en: "Birch" }, operations } });
    expect(result).toEqual({ ok: true, key: "birch" });
    const created = tables.buildings.find((r) => r.building_key === "birch")!;
    expect(created.organization_id).toBe(ORG_A);
    expect(created.room_code_prefix).toBe("MP");
  });
});

describe("손님 체크인 링크 다시 만들기(0-D ⑤ S3-3)", () => {
  const LINK_RE = /^[0-9a-f]{10}$/;
  const linkOf = (id: string) => tables.buildings.find((r) => r.id === id)!.guest_link_id as string;
  beforeEach(() => {
    logActivity.mockClear();
    for (const row of tables.buildings) row.guest_link_id = `${row.building_key as string}-link`;
  });

  it("어드민이 다시 만들면 무작위 16진수 10자로 바뀌고 새 id 를 돌려준다 · 다른 건물은 그대로", async () => {
    const result = await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.guestLinkId).toMatch(LINK_RE);
    expect(linkOf(A1)).toBe(result.guestLinkId);
    expect(linkOf(A2)).toBe("cedar-link");
    expect(linkOf(B1)).toBe("other-link");
    expect(logActivity).toHaveBeenCalledTimes(1);
    expect(logActivity.mock.calls[0][0]).toMatchObject({ organizationId: ORG_A, action: "settings.building_guest_link_regenerate", targetId: A1 });
  });

  it("직접 고른 id 는 받지 않는다 — 입력에 값이 있어도 무작위로만 만든다", async () => {
    const result = await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link", guestLinkId: "my-hotel" } as never);
    expect(result.ok).toBe(true);
    expect(linkOf(A1)).toMatch(LINK_RE);
  });

  it("어드민 단계가 아니면 forbidden — 건물 고치기 권한이 있는 매니저 · 플랫폼 운영자 · 단계 없는 세션도", async () => {
    const before = JSON.stringify(tables);
    for (const actor of [
      { orgTier: "manager" as const, platformOperator: false },
      { orgTier: "staff" as const, platformOperator: false },
      { orgTier: "admin" as const, platformOperator: true },
      { orgTier: null, platformOperator: false },
    ]) {
      orgTier = actor.orgTier;
      platformOperator = actor.platformOperator;
      expect(await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" }), JSON.stringify(actor)).toEqual({ ok: false, error: "forbidden" });
    }
    orgTier = "admin";
    platformOperator = false;
    capabilities = [];
    expect(await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" })).toEqual({ ok: false, error: "forbidden" });
    organizationId = null;
    capabilities = ["property_info.edit"];
    expect(await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" })).toEqual({ ok: false, error: "forbidden" });
    expect(JSON.stringify(tables)).toBe(before);
    expect(logActivity).not.toHaveBeenCalled();
  });

  it("다른 회사 건물은 not_found — 그 건물의 링크는 그대로", async () => {
    expect(await actions.regenerateGuestLinkAction({ id: B1, expected: "other-link" })).toEqual({ ok: false, error: "not_found" });
    expect(linkOf(B1)).toBe("other-link");
    expect(await actions.regenerateGuestLinkAction({ id: "nope", expected: "x" })).toEqual({ ok: false, error: "invalid" });
    expect(await actions.regenerateGuestLinkAction({ id: A1, expected: 3 } as never)).toEqual({ ok: false, error: "invalid" });
  });

  it("화면이 본 링크가 이미 바뀌었으면 stale — 두 번 누르거나 두 사람이 같이 눌러도 한 번만 바뀐다", async () => {
    const first = await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" });
    expect(first.ok).toBe(true);
    const after = linkOf(A1);
    expect(await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" })).toEqual({ ok: false, error: "stale" });
    expect(linkOf(A1)).toBe(after);
  });

  it("만든 id 가 이미 쓰이거나 버린 id 면(23505) 다른 id 로 다시 한다", async () => {
    const tried: string[] = [];
    hook = (table, op, values) => {
      if (table !== "buildings" || op !== "update") return;
      tried.push(values!.guest_link_id as string);
      if (tried.length < 3) return { code: "23505" };
    };
    const result = await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" });
    expect(result.ok).toBe(true);
    expect(new Set(tried).size).toBe(3);
    expect(linkOf(A1)).toBe(tried[2]);
  });

  it("계속 겹치거나 DB 오류면 save_failed — 링크는 그대로, 기록 없음", async () => {
    hook = (table, op) => (table === "buildings" && op === "update" ? { code: "23505" } : undefined);
    expect(await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" })).toEqual({ ok: false, error: "save_failed" });
    hook = (table, op) => (table === "buildings" && op === "update" ? { code: "XX000" } : undefined);
    expect(await actions.regenerateGuestLinkAction({ id: A1, expected: "maple-link" })).toEqual({ ok: false, error: "save_failed" });
    expect(linkOf(A1)).toBe("maple-link");
    expect(logActivity).not.toHaveBeenCalled();
  });
});
