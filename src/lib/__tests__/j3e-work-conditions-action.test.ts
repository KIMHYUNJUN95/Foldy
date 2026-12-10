// 0-J J3e — 근무 조건 · 소속 지점 저장 액션(`work_conditions.manage`) · 사람별 시각 「회사 값 따르기」(`cleaning.assign`).
// 권한은 서버가 본다(화면이 칸을 숨겨도). 다른 회사 지점 · 60분 이상 분은 invalid.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "org-1";
const SITE = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_SITE = "22222222-2222-4222-8222-222222222222";
const INACTIVE_SITE = "33333333-3333-4333-8333-333333333333";
const MEMBER = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown>;
const state: {
  capabilities: string[];
  tables: Record<string, Row[]>;
  writes: Array<{ op: string; table: string; payload?: unknown; filters?: Record<string, unknown> }>;
  logs: unknown[];
} = { capabilities: [], logs: [], tables: {}, writes: [] };

function reset() {
  state.capabilities = [];
  state.logs = [];
  state.writes = [];
  state.tables = {
    attendance_sites: [
      { id: SITE, is_active: true, organization_id: ORG },
      { id: OTHER_ORG_SITE, is_active: true, organization_id: "org-2" },
      { id: INACTIVE_SITE, is_active: false, organization_id: ORG },
    ],
    memberships: [{ home_site_id: null, organization_id: ORG, user_id: MEMBER }],
    work_conditions: [],
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/cleaning-assign/setting-log-server", () => ({ writeSettingLog: async (_org: string, _actor: string, change: unknown) => void state.logs.push(change) }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    capabilities: state.capabilities,
    organization: { id: ORG },
    user: { id: "user-1", name: "Kim", preferredLanguage: "ko", role: "staff" },
  }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let op: "select" | "update" | "delete" = "select";
      let payload: unknown;
      const matches = () => (state.tables[table] ?? []).filter((row) => Object.entries(filters).every(([key, value]) => (row[key] ?? null) === value));
      const finish = () => {
        if (op === "update") {
          state.writes.push({ filters: { ...filters }, op, payload, table });
          for (const row of matches()) Object.assign(row, payload as Row);
          return { data: null, error: null };
        }
        if (op === "delete") {
          const gone = matches();
          state.writes.push({ filters: { ...filters }, op, table });
          state.tables[table] = (state.tables[table] ?? []).filter((row) => !gone.includes(row));
          return { data: gone, error: null };
        }
        return { data: matches(), error: null };
      };
      const chain = {
        delete: () => ((op = "delete"), chain),
        eq: (column: string, value: unknown) => ((filters[column] = value), chain),
        insert: async (row: Row) => {
          state.writes.push({ op: "insert", payload: row, table });
          (state.tables[table] ??= []).push({ id: `new-${state.writes.length}`, ...row });
          return { error: null };
        },
        is: (column: string) => ((filters[column] = null), chain),
        upsert: async (row: Row) => (state.writes.push({ op: "upsert", payload: row, table }), { error: null }),
        maybeSingle: async () => ({ data: matches()[0] ?? null, error: null }),
        select: () => chain,
        then: (resolve: (value: unknown) => void) => resolve(finish()),
        update: (row: unknown) => ((op = "update"), (payload = row), chain),
      };
      return chain;
    },
  }),
}));

vi.mock("@/actions/cleaning-assign-guards", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/actions/cleaning-assign-guards")>()),
  isFieldMember: async (_org: string, userId: string) => userId === MEMBER,
}));

const actions = () => import("@/app/admin/cleaning-assign/work-condition-actions");

describe("근무 조건 · 소속 지점 액션 — 권한", () => {
  beforeEach(reset);

  it("work_conditions.manage 가 없으면 세 액션 모두 forbidden · 아무것도 안 쓴다(cleaning.assign 만으로는 안 됨)", async () => {
    state.capabilities = ["cleaning.assign"];
    const { deleteSiteWorkConditions, saveMemberHomeSite, saveWorkCondition } = await actions();
    expect(await saveWorkCondition({ siteId: null, teamKind: "field", time: "09:45" })).toEqual({ ok: false, reason: "forbidden" });
    expect(await saveWorkCondition({ siteId: SITE, teamKind: "office", time: null })).toEqual({ ok: false, reason: "forbidden" });
    expect(await deleteSiteWorkConditions({ siteId: SITE })).toEqual({ ok: false, reason: "forbidden" });
    expect(await saveMemberHomeSite({ siteId: SITE, userId: MEMBER })).toEqual({ ok: false, reason: "forbidden" });
    expect(state.writes).toEqual([]);
    expect(state.logs).toEqual([]);
  });
});

describe("saveWorkCondition", () => {
  beforeEach(() => {
    reset();
    state.capabilities = ["work_conditions.manage"];
  });

  it("잘못된 팀 종류 · 시각(분 60 이상 포함)은 invalid", async () => {
    const { saveWorkCondition } = await actions();
    expect(await saveWorkCondition({ siteId: null, teamKind: "boss" as never, time: "09:45" })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveWorkCondition({ siteId: null, teamKind: "office", time: "25:00" })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveWorkCondition({ siteId: null, teamKind: "field", time: "09:60" })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveWorkCondition({ siteId: null, teamKind: "field", time: "09:99" })).toEqual({ ok: false, reason: "invalid" });
    expect(state.writes).toEqual([]);
  });

  it("다른 회사 지점 · 없는 지점 · 사용 안 하는 지점에 새 값은 invalid", async () => {
    const { saveWorkCondition } = await actions();
    expect(await saveWorkCondition({ siteId: OTHER_ORG_SITE, teamKind: "field", time: "09:00" })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveWorkCondition({ siteId: "55555555-5555-4555-8555-555555555555", teamKind: "field", time: "09:00" })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveWorkCondition({ siteId: INACTIVE_SITE, teamKind: "field", time: "09:00" })).toEqual({ ok: false, reason: "invalid" });
    expect(state.writes).toEqual([]);
  });

  it("회사 기본 줄이 없으면 넣고 설정 기록을 남긴다", async () => {
    const { saveWorkCondition } = await actions();
    expect(await saveWorkCondition({ siteId: null, teamKind: "office", time: "08:30" })).toEqual({ ok: true });
    expect(state.writes).toEqual([
      { op: "insert", payload: expect.objectContaining({ first_start_time: "08:30:00", organization_id: ORG, site_id: null, team_kind: "office", updated_by: "user-1" }), table: "work_conditions" },
    ]);
    expect(state.logs).toEqual([{ after: "08:30:00", area: "work_conditions", before: null, siteId: null, teamKind: "office" }]);
  });

  it("지점 줄이 있으면 그 줄을 고친다", async () => {
    state.tables.work_conditions.push({ first_start_time: "09:45:00", id: "wc-1", organization_id: ORG, site_id: SITE, team_kind: "field" });
    const { saveWorkCondition } = await actions();
    expect(await saveWorkCondition({ siteId: SITE, teamKind: "field", time: "10:00" })).toEqual({ ok: true });
    expect(state.writes).toEqual([{ filters: { id: "wc-1", organization_id: ORG }, op: "update", payload: expect.objectContaining({ first_start_time: "10:00:00" }), table: "work_conditions" }]);
    expect(state.logs).toEqual([{ after: "10:00:00", area: "work_conditions", before: "09:45:00", siteId: SITE, teamKind: "field" }]);
  });

  it("시각 null = 그 칸 지우기(줄 삭제), 없으면 아무것도 안 한다", async () => {
    state.tables.work_conditions.push({ first_start_time: "09:45:00", id: "wc-1", organization_id: ORG, site_id: null, team_kind: "field" });
    const { saveWorkCondition } = await actions();
    expect(await saveWorkCondition({ siteId: null, teamKind: "field", time: null })).toEqual({ ok: true });
    expect(state.tables.work_conditions).toEqual([]);
    expect(state.logs).toEqual([{ after: null, area: "work_conditions", before: "09:45:00", siteId: null, teamKind: "field" }]);
    state.writes = [];
    expect(await saveWorkCondition({ siteId: null, teamKind: "field", time: null })).toEqual({ ok: true });
    expect(state.writes).toEqual([]);
  });
});

describe("deleteSiteWorkConditions", () => {
  beforeEach(() => {
    reset();
    state.capabilities = ["work_conditions.manage"];
  });

  it("그 지점 줄만 지우고 기록을 남긴다(회사 줄 · 다른 회사 줄은 그대로)", async () => {
    state.tables.work_conditions.push(
      { first_start_time: "09:30:00", id: "a", organization_id: ORG, site_id: SITE, team_kind: "field" },
      { first_start_time: "09:00:00", id: "b", organization_id: ORG, site_id: null, team_kind: "field" },
      { first_start_time: "09:30:00", id: "c", organization_id: "org-2", site_id: SITE, team_kind: "field" },
    );
    const { deleteSiteWorkConditions } = await actions();
    expect(await deleteSiteWorkConditions({ siteId: SITE })).toEqual({ ok: true });
    expect(state.tables.work_conditions.map((row) => row.id)).toEqual(["b", "c"]);
    expect(state.logs).toHaveLength(1);
  });
});

describe("saveMemberHomeSite", () => {
  beforeEach(() => {
    reset();
    state.capabilities = ["work_conditions.manage"];
  });

  it("같은 회사 활성 지점이면 저장 · 기록", async () => {
    const { saveMemberHomeSite } = await actions();
    expect(await saveMemberHomeSite({ siteId: SITE, userId: MEMBER })).toEqual({ ok: true });
    expect(state.tables.memberships[0].home_site_id).toBe(SITE);
    expect(state.logs).toEqual([{ after: SITE, area: "home_site", before: null, userId: MEMBER }]);
  });

  it("다른 회사 지점 · 사용 안 하는 지점 · 없는 사람은 invalid", async () => {
    const { saveMemberHomeSite } = await actions();
    expect(await saveMemberHomeSite({ siteId: OTHER_ORG_SITE, userId: MEMBER })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveMemberHomeSite({ siteId: INACTIVE_SITE, userId: MEMBER })).toEqual({ ok: false, reason: "invalid" });
    expect(await saveMemberHomeSite({ siteId: SITE, userId: "66666666-6666-4666-8666-666666666666" })).toEqual({ ok: false, reason: "invalid" });
    expect(state.writes).toEqual([]);
  });

  it("null = 지점 없음, 같은 값이면 쓰지 않는다", async () => {
    state.tables.memberships[0].home_site_id = SITE;
    const { saveMemberHomeSite } = await actions();
    expect(await saveMemberHomeSite({ siteId: SITE, userId: MEMBER })).toEqual({ ok: true });
    expect(state.writes).toEqual([]);
    expect(await saveMemberHomeSite({ siteId: null, userId: MEMBER })).toEqual({ ok: true });
    expect(state.tables.memberships[0].home_site_id).toBeNull();
  });
});

describe("saveStaffProfile — 「회사 값 따르기」", () => {
  beforeEach(reset);

  it("defaultStartTime null 이면 사람별 시각을 null 로 저장(지점 → 회사 → 9:00 을 따른다)", async () => {
    state.capabilities = ["cleaning.assign"];
    const { saveStaffProfile } = await import("@/app/admin/cleaning-assign/actions");
    expect(await saveStaffProfile({ patch: { defaultStartTime: null }, userId: MEMBER })).toEqual({ ok: true });
    expect(state.writes).toEqual([
      { op: "upsert", payload: expect.objectContaining({ default_start_time: null, organization_id: ORG, owner_id: "user-1", user_id: MEMBER }), table: "cleaning_staff_profiles" },
    ]);
  });

  it("분 60 이상은 invalid, 배정 권한 없으면 forbidden", async () => {
    state.capabilities = ["cleaning.assign"];
    const { saveStaffProfile } = await import("@/app/admin/cleaning-assign/actions");
    expect(await saveStaffProfile({ patch: { defaultStartTime: "09:60" }, userId: MEMBER })).toEqual({ ok: false, reason: "invalid" });
    state.capabilities = ["work_conditions.manage"];
    expect(await saveStaffProfile({ patch: { defaultStartTime: null }, userId: MEMBER })).toEqual({ ok: false, reason: "forbidden" });
    expect(state.writes).toEqual([]);
  });
});
