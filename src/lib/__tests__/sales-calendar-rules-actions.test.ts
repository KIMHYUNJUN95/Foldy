import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 설정 › 판매 캘린더 저장 액션(2026-12-07) — 권한(`ops_calendar.write`) · 입력 검증 · 이 회사 것만(organization_id 거름) ·
 * 한 줄도 안 바뀌면 not_found. 저장소는 메모리 흉내.
 */

vi.mock("server-only", () => ({}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_ORG = "bbbbbbbb-0000-4000-8000-000000000002";
const PROP = "c0ffee00-0000-4000-8000-000000000001";
const ROOM = "c0ffee00-0000-4000-8000-000000000002";
const ROOM2 = "c0ffee00-0000-4000-8000-000000000003";

const state = vi.hoisted(() => ({
  auth: null as unknown,
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  updates: [] as Array<{ table: string; patch: Record<string, unknown>; filters: Record<string, unknown> }>,
  failWrite: false,
  revalidated: [] as string[],
}));

function session(caps: string[], orgId = ORG) {
  return { ok: true, session: { capabilities: caps, organization: { id: orgId }, user: { id: "u1", role: "owner" } } };
}

vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => state.auth }));
vi.mock("@/lib/session", () => ({
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => state.revalidated.push(path) }));
type Filter = (row: Record<string, unknown>) => boolean;
function chainFor(table: string, patch: Record<string, unknown> | null) {
  const filters: Filter[] = [];
  const shown: Record<string, unknown> = {};
  const chain = {
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      shown[column] = value;
      return chain;
    },
    neq(column: string, value: unknown) {
      filters.push((row) => row[column] !== value);
      shown[`!${column}`] = value;
      return chain;
    },
    in(column: string, values: unknown[]) {
      filters.push((row) => values.includes(row[column]));
      shown[`in:${column}`] = values;
      return chain;
    },
    then(resolve: (value: unknown) => unknown) {
      // 읽기(select → eq/in 뒤 await)
      const hit = (state.rows[table] ?? []).filter((row) => filters.every((f) => f(row)));
      return Promise.resolve({ data: hit.map((row) => ({ id: row.id })), error: null }).then(resolve);
    },
    async select() {
      if (!patch) return chain;
      state.updates.push({ filters: shown, patch, table });
      if (state.failWrite) return { data: null, error: { code: "XX000" } };
      const hit = (state.rows[table] ?? []).filter((row) => filters.every((f) => f(row)));
      for (const row of hit) Object.assign(row, patch);
      return { data: hit.map((row) => ({ id: row.id })), error: null };
    },
  };
  return chain;
}

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from(table: string) {
      return {
        select: () => chainFor(table, null),
        update: (patch: Record<string, unknown>) => chainFor(table, patch),
      };
    },
  }),
}));

import { setPropertyRule, setRoomsLarge } from "@/app/admin/settings/sales-calendar/actions";

const WRITE = ["admin_web.access", "ops_admin.access", "ops_calendar.write"];

beforeEach(() => {
  state.auth = session(WRITE);
  state.rows = {
    properties: [{ exclude_from_sales_total: false, exclude_from_urgent_vacant: false, id: PROP, organization_id: ORG, status: "active" }],
    rooms: [
      { id: ROOM, is_large: false, organization_id: ORG },
      { id: ROOM2, is_large: false, organization_id: ORG },
    ],
  };
  state.updates = [];
  state.failWrite = false;
  state.revalidated = [];
});

describe("sales calendar rule actions", () => {
  it("판매 캘린더 쓰기 권한이 없으면 forbidden — 저장소를 건드리지 않는다", async () => {
    state.auth = session(["admin_web.access", "ops_admin.access"]);
    expect(await setPropertyRule({ propertyId: PROP, rule: "urgent_vacant", value: true })).toEqual({ error: "forbidden", ok: false });
    expect(await setRoomsLarge({ roomIds: [ROOM], value: true })).toEqual({ error: "forbidden", ok: false });
    state.auth = { ok: false, status: 401 };
    expect(await setRoomsLarge({ roomIds: [ROOM], value: true })).toEqual({ error: "forbidden", ok: false });
    state.auth = session(WRITE, "platform");
    expect(await setRoomsLarge({ roomIds: [ROOM], value: true })).toEqual({ error: "forbidden", ok: false });
    expect(state.updates).toEqual([]);
  });

  it("이상한 입력은 invalid", async () => {
    expect(await setPropertyRule({ propertyId: "nope", rule: "urgent_vacant", value: true })).toEqual({ error: "invalid", ok: false });
    expect(
      await setPropertyRule({ propertyId: PROP, rule: "other" as "urgent_vacant", value: true }),
    ).toEqual({ error: "invalid", ok: false });
    expect(await setRoomsLarge({ roomIds: [ROOM], value: "yes" as unknown as boolean })).toEqual({ error: "invalid", ok: false });
    expect(await setRoomsLarge({ roomIds: [], value: true })).toEqual({ error: "invalid", ok: false });
    expect(await setRoomsLarge({ roomIds: [ROOM, "nope"], value: true })).toEqual({ error: "invalid", ok: false });
    expect(await setRoomsLarge({ roomIds: "x" as unknown as string[], value: true })).toEqual({ error: "invalid", ok: false });
    expect(state.updates).toEqual([]);
  });

  it("건물 규칙 둘을 따로 저장한다 — 이 회사 것만 거른다", async () => {
    expect(await setPropertyRule({ propertyId: PROP, rule: "urgent_vacant", value: true })).toEqual({ ok: true });
    expect(await setPropertyRule({ propertyId: PROP, rule: "sales_total", value: true })).toEqual({ ok: true });
    expect(state.rows.properties[0]).toMatchObject({ exclude_from_sales_total: true, exclude_from_urgent_vacant: true });
    expect(state.updates.map((u) => u.patch)).toEqual([{ exclude_from_urgent_vacant: true }, { exclude_from_sales_total: true }]);
    for (const update of state.updates) expect(update.filters).toEqual({ "!status": "archived", id: PROP, organization_id: ORG });
    expect(state.revalidated).toContain("/admin/settings/sales-calendar");
  });

  it("큰방을 켜고 끈다", async () => {
    expect(await setRoomsLarge({ roomIds: [ROOM], value: true })).toEqual({ ok: true });
    expect(state.rows.rooms[0].is_large).toBe(true);
    expect(await setRoomsLarge({ roomIds: [ROOM], value: false })).toEqual({ ok: true });
    expect(state.rows.rooms[0].is_large).toBe(false);
    expect(state.updates.every((u) => u.filters.organization_id === ORG)).toBe(true);
  });

  it("큰방은 캘린더 한 행의 유닛 전부를 같이 바꾼다", async () => {
    expect(await setRoomsLarge({ roomIds: [ROOM, ROOM2, ROOM], value: true })).toEqual({ ok: true });
    expect(state.rows.rooms.map((r) => r.is_large)).toEqual([true, true]);
    expect(state.updates[0].filters).toEqual({ "in:id": [ROOM, ROOM2], organization_id: ORG });
  });

  it("유닛 중 하나라도 다른 회사 것이면 아무것도 안 바꾸고 not_found", async () => {
    state.rows.rooms[1].organization_id = OTHER_ORG;
    expect(await setRoomsLarge({ roomIds: [ROOM, ROOM2], value: true })).toEqual({ error: "not_found", ok: false });
    expect(state.rows.rooms.map((r) => r.is_large)).toEqual([false, false]);
    expect(state.updates).toEqual([]);
  });

  it("보관한 건물은 not_found", async () => {
    state.rows.properties[0].status = "archived";
    expect(await setPropertyRule({ propertyId: PROP, rule: "urgent_vacant", value: true })).toEqual({ error: "not_found", ok: false });
    expect(state.rows.properties[0].exclude_from_urgent_vacant).toBe(false);
  });

  it("다른 회사의 건물 · 방은 not_found(아무것도 안 바뀜)", async () => {
    state.rows.properties[0].organization_id = OTHER_ORG;
    state.rows.rooms[0].organization_id = OTHER_ORG;
    expect(await setPropertyRule({ propertyId: PROP, rule: "sales_total", value: true })).toEqual({ error: "not_found", ok: false });
    expect(await setRoomsLarge({ roomIds: [ROOM], value: true })).toEqual({ error: "not_found", ok: false });
    expect(state.rows.properties[0].exclude_from_sales_total).toBe(false);
    expect(state.rows.rooms[0].is_large).toBe(false);
    expect(state.revalidated).toEqual([]);
  });

  it("저장 실패는 save_failed", async () => {
    state.failWrite = true;
    expect(await setRoomsLarge({ roomIds: [ROOM], value: true })).toEqual({ error: "save_failed", ok: false });
  });
});
