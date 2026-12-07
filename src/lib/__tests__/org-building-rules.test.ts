import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({}) }));

import { buildLargeRoomRows, readOrgBuildingRules } from "@/lib/org-building-rules";
import type { RoomCatalogRow } from "@/lib/rooms";

/**
 * 회사마다 건물 · 방 규칙 읽기(2026-12-07). 건물 이름은 격자 행 키와 같은 정규 이름으로, 읽기 실패는 규칙 없음.
 */
type Result = { data: unknown[] | null; error: { message: string } | null };

function fakeClient(properties: Result, rooms: Result) {
  const seen: Array<{ table: string; filters: string[] }> = [];
  const client = {
    from(table: string) {
      const filters: string[] = [];
      seen.push({ filters, table });
      const result = table === "properties" ? properties : rooms;
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters.push(`${column}=${String(value)}`);
          return chain;
        },
        neq: (column: string, value: unknown) => {
          filters.push(`${column}!=${String(value)}`);
          return chain;
        },
        or: (expr: string) => {
          filters.push(`or:${expr}`);
          return chain;
        },
        then: (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return chain;
    },
  };
  return { client: client as never, seen };
}

describe("readOrgBuildingRules", () => {
  it("새 회사(표시 없음)는 규칙이 비어 있다", async () => {
    const { client, seen } = fakeClient({ data: [], error: null }, { data: [], error: null });
    const rules = await readOrgBuildingRules(client, "org-new");
    expect(rules.urgentVacantExcluded).toEqual([]);
    expect(rules.salesTotalExcluded).toEqual([]);
    expect(rules.largeRoomIds.size).toBe(0);
    // 두 읽기 모두 이 회사로 거른다.
    for (const query of seen) expect(query.filters).toContain("organization_id=org-new");
    // 보관한 건물의 표시는 읽지 않는다.
    expect(seen.find((q) => q.table === "properties")?.filters).toContain("status!=archived");
  });

  it("우리 회사 값 — 원본 이름(Sano · Okubo B)을 정규 이름으로, 큰방 id 모음", async () => {
    const { client } = fakeClient(
      {
        data: [
          { exclude_from_sales_total: true, exclude_from_urgent_vacant: true, name: " Sano " },
          { exclude_from_sales_total: true, exclude_from_urgent_vacant: false, name: "오쿠보B" },
        ],
        error: null,
      },
      { data: [{ id: "r101" }, { id: "r302" }], error: null },
    );
    const rules = await readOrgBuildingRules(client, "org-1");
    expect(rules.urgentVacantExcluded).toEqual(["사노"]);
    expect(rules.salesTotalExcluded).toEqual(["사노", "오쿠보B"]);
    expect([...rules.largeRoomIds]).toEqual(["r101", "r302"]);
  });

  it("읽기에 실패하면(마이그레이션 전 등) 규칙 없음으로 계속한다", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeClient({ data: null, error: { message: "column does not exist" } }, { data: null, error: { message: "x" } });
    const rules = await readOrgBuildingRules(client, "org-1");
    expect(rules.urgentVacantExcluded).toEqual([]);
    expect(rules.salesTotalExcluded).toEqual([]);
    expect(rules.largeRoomIds.size).toBe(0);
    spy.mockRestore();
  });
});

describe("buildLargeRoomRows — 설정 「큰방」 줄 = 판매 캘린더 행", () => {
  const SA = "STAY ARI Apartment Hotel";
  const unit = (id: string, room_label: string, extra: Partial<RoomCatalogRow> = {}): RoomCatalogRow => ({
    external_minimum_stay: 1,
    external_provider: "beds24",
    external_room_id: `x-${id}`,
    id,
    properties: { name: SA },
    property_id: "p-sa",
    room_label,
    status: "active",
    ...extra,
  });

  it("운영 중 유닛만 줄이 되고(운영 종료 · 최소숙박 50 이상 제외), 줄 하나에 그 행 유닛 전부가 붙는다", () => {
    const rows = [
      unit("a", "O101"),
      unit("b", "O103"),
      unit("c", "O201", { status: "inactive" }),
      unit("d", "O202", { external_minimum_stay: 60 }),
    ];
    const byProperty = buildLargeRoomRows(rows, new Set(["a"]));
    const list = byProperty.get("p-sa") ?? [];
    expect(list.map((r) => r.roomIds)).toEqual([["a"], ["b"]]);
    expect(list.map((r) => r.isLarge)).toEqual([true, false]);
  });

  it("같은 캘린더 행으로 모이는 유닛(O101 · 운영 종료 101)은 한 줄 — 켜면 둘 다 바뀐다", () => {
    const list = buildLargeRoomRows([unit("a", "O101"), unit("z", "101", { status: "inactive" })], new Set(["z"])).get("p-sa") ?? [];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ isLarge: true, key: "STAY ARI Apartment Hotel::101", label: "101", roomIds: ["a", "z"] });
  });

  it("새 회사(큰방 표시 없음)는 모든 줄이 꺼져 있다", () => {
    const list = buildLargeRoomRows([unit("a", "O101"), unit("b", "O102")], new Set()).get("p-sa") ?? [];
    expect(list.every((r) => !r.isLarge)).toBe(true);
    expect(list).toHaveLength(2);
  });
});
