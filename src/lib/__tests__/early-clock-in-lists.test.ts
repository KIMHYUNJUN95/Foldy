// 이른 출근 막기 — 명단의 늦은 분 · 정정 목록의 이른 분 · 설정 저장 · 막지 않는 길 · 급여(24).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createComplaintsFakeDb } from "./complaints-fake-db";

type Row = Record<string, unknown>;
const ORG = "org-a";
const DAY = "2026-12-17";
const NOW = new Date(`${DAY}T15:00:00+09:00`);
const iso = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+09:00`).toISOString();

let tables: Record<string, Row[]>;
let failTable: string | null;
let failWrite: boolean;
let selects: string[];
let startedInBatch: string[];
let db: ReturnType<typeof createComplaintsFakeDb>;
const state = vi.hoisted(() => ({ capabilities: ["attendance.settings"] as string[], logs: [] as unknown[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => db.client }));
vi.mock("@/lib/admin-session", () => ({ requireAdminSession: async () => ({ capabilities: state.capabilities, organization: { id: "org-a" }, user: { id: "boss" } }) }));
vi.mock("@/lib/session", () => ({ hasOrganizationContext: () => true }));
vi.mock("@/lib/activity-log", () => ({ logActivity: async (entry: unknown) => void state.logs.push(entry) }));

vi.mock("@/lib/buildings/catalog", async (original) => ({ ...(await original<object>()), getOrgBuildingNames: async () => ({}) }));
// 명단의 앞 조회 묶음에 함께 있는 읽기 — 이것이 끝나기 전에 시작된 조회를 적어 둔다.
vi.mock("@/lib/platform-operator-flags", () => ({
  readActiveOperatorIds: async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    startedInBatch = [...selects];
    return new Set<string>();
  },
}));

import { saveEarlyClockInSettings } from "@/app/admin/settings/attendance/actions";
import { loadCorrectionStarts, loadRosterStarts, readRosterSettings } from "@/lib/attendance-first-start-server";
import { getAttendanceRoster } from "@/lib/attendance-roster";

const service = () => db.client as unknown as SupabaseClient<Database>;
const settings = (over: Row = {}): Row => ({ organization_id: ORG, early_clock_in_block_enabled: true, early_clock_in_open_minutes: 1, late_grace_minutes: 0, ...over });
const session = (id: string, userId: string, hhmm: string, over: Row = {}) => ({
  id, organization_id: ORG, user_id: userId, operating_date: DAY, clock_in_at: iso(hhmm), invalidated_at: null, first_start_minutes: null, first_start_source: null, ...over,
});

beforeEach(() => {
  failTable = null;
  failWrite = false;
  selects = [];
  startedInBatch = [];
  state.capabilities = ["attendance.settings"];
  state.logs = [];
  tables = { attendance_org_settings: [settings()], attendance_sessions: [], cleaning_assignments: [], cleaning_shift_applications: [], cleaning_staff_profiles: [], memberships: [], teams: [], work_conditions: [] };
  db = createComplaintsFakeDb({
    failSelect: (table) => (selects.push(table), table === failTable ? { code: "XX000", message: "boom" } : null),
    failWrite: () => (failWrite ? { code: "XX000", message: "boom" } : null),
    tables,
  });
});

describe("명단 — 첫 근무의 늦은 분", () => {
  const load = async (rows: ReturnType<typeof session>[], date = DAY) => {
    tables.attendance_sessions = rows;
    return loadRosterStarts(service(), ORG, date, rows, await readRosterSettings(service(), ORG), NOW);
  };

  it("저장값 우선, 없으면 오늘만 실시간, 첫 근무(무효 제외)에만", async () => {
    const found = await load([
      session("void", "u1", "08:00", { invalidated_at: iso("08:10") }),
      session("first", "u1", "10:05", { first_start_minutes: 600, first_start_source: "assignment" }),
      session("second", "u1", "14:00"),
      session("live", "u2", "09:01"),
    ]);
    expect(Object.fromEntries(found)).toEqual({
      first: { lateMinutes: 5, source: "assignment", startMinutes: 600 },
      live: { lateMinutes: 1, source: "default", startMinutes: 540 },
    });
  });

  it("봐주는 시간까지는 0, 넘으면 기준부터 전체", async () => {
    tables.attendance_org_settings = [settings({ late_grace_minutes: 10 })];
    const found = await load([session("a", "u1", "09:10"), session("b", "u2", "09:11")]);
    expect([found.get("a")?.lateMinutes, found.get("b")?.lateMinutes]).toEqual([0, 11]);
  });

  it("지난날 저장값이 없으면 비운다 · 꺼진 회사와 읽기 실패도 비운다", async () => {
    const past = [session("old", "u1", "10:00", { clock_in_at: iso("10:00", "2026-12-10"), operating_date: "2026-12-10" })];
    expect((await load(past, "2026-12-10")).size).toBe(0);
    tables.attendance_org_settings = [];
    selects = [];
    expect((await load([session("a", "u1", "10:00")])).size).toBe(0);
    expect(selects).toEqual(["attendance_org_settings"]);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    failTable = "attendance_org_settings";
    expect((await load([session("a", "u1", "10:00")])).size).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe("명단 화면 조회 — 설정은 다른 조회와 함께 읽는다", () => {
  const roster = () => {
    Object.assign(tables, { attendance_breaks: [], attendance_sites: [], profiles: [{ id: "u1", name: "Aki", phone_number: null }] });
    tables.attendance_sessions = [session("a", "u1", "09:10", { clock_in_site_id: "site-1", clock_out_at: null, clock_out_site_id: null, review_state: "normal" })];
    return getAttendanceRoster(ORG, DAY);
  };

  it("꺼진 회사 — 앞 묶음에서 한 번만 읽고, 뒤에 근태 조회가 더 없다", async () => {
    tables.attendance_org_settings = [];
    expect((await roster()).entries).toHaveLength(1);
    expect(selects.filter((table) => table === "attendance_org_settings")).toHaveLength(1);
    expect(selects.filter((table) => table === "attendance_sessions")).toHaveLength(1);
    expect(startedInBatch).toContain("attendance_org_settings");
  });

  it("설정 읽기가 실패해도 명단은 그대로", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    failTable = "attendance_org_settings";
    expect((await roster()).entries).toHaveLength(1);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe("정정 목록 — 기준보다 이른 분", () => {
  const item = (id: string, over: object = {}) => ({ date: DAY, desiredClockInAt: iso("08:30"), id, recordedClockInAt: null, stored: null, userId: "u1", ...over });

  it("요청한 출근이 있을 때만, 저장 기준 우선", async () => {
    const found = await loadCorrectionStarts(service(), ORG, [
      item("live"), item("stored", { stored: { minutes: 480, source: "application" } }), item("out-only", { desiredClockInAt: null }), item("no-date", { date: null }),
    ]);
    expect(Object.fromEntries(found)).toEqual({
      live: { earlyMinutes: 30, source: "default", startMinutes: 540 },
      stored: { earlyMinutes: 0, source: "application", startMinutes: 480 },
    });
  });

  it("기존 출근과 분까지 같으면 뺀다 — 퇴근만 고친 요청도 폼이 원래 출근을 함께 보낸다", async () => {
    const recordedClockInAt = new Date(`${DAY}T08:59:41+09:00`).toISOString();
    const found = await loadCorrectionStarts(service(), ORG, [
      item("same", { desiredClockInAt: iso("08:59"), recordedClockInAt }),
      item("same-stored", { desiredClockInAt: iso("08:59"), recordedClockInAt, stored: { minutes: 540, source: "default" } }),
      item("changed", { desiredClockInAt: iso("08:58"), recordedClockInAt }),
      item("no-record", { desiredClockInAt: iso("08:59") }),
    ]);
    expect([...found.keys()]).toEqual(["changed", "no-record"]);
    selects = [];
    await loadCorrectionStarts(service(), ORG, [item("same", { desiredClockInAt: iso("08:59"), recordedClockInAt })]);
    expect(selects).toEqual([]);
  });

  it("출근을 바꾸는 요청이 없거나 꺼진 회사면 비운다", async () => {
    expect((await loadCorrectionStarts(service(), ORG, [item("x", { desiredClockInAt: null })])).size).toBe(0);
    expect(selects).toEqual([]);
    tables.attendance_org_settings = [];
    expect((await loadCorrectionStarts(service(), ORG, [item("x")])).size).toBe(0);
  });
});

describe("설정 저장", () => {
  const save = async (values: Record<string, string>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return saveEarlyClockInSettings(form).catch((error: Error) => error.message);
  };
  const good = { enabled: "1", lateGraceMinutes: "120", openMinutes: "60" };

  it("세션 회사에만 저장하고 활동 기록을 남긴다", async () => {
    tables.attendance_org_settings = [settings({ early_clock_in_block_enabled: false }), settings({ organization_id: "org-b" })];
    expect(await save({ ...good, organizationId: "org-b" })).toBe("REDIRECT /admin/settings/attendance?early_clock_in_saved=1");
    expect(tables.attendance_org_settings[0]).toMatchObject({ early_clock_in_block_enabled: true, early_clock_in_open_minutes: 60, late_grace_minutes: 120, updated_by: "boss" });
    expect(tables.attendance_org_settings[1]).toEqual(settings({ organization_id: "org-b" }));
    expect(state.logs).toHaveLength(1);
    expect(state.logs[0]).toMatchObject({ action: "attendance_early_clock_in_settings_save", changes: [{ after: true, before: false }, { after: 60, before: 1 }, { after: 120, before: 0 }], organizationId: ORG });
  });

  it.each([{ openMinutes: "61" }, { openMinutes: "-1" }, { openMinutes: "1.5" }, { openMinutes: "" }, { openMinutes: "1e1" }, { lateGraceMinutes: "121" }, { enabled: "" }])("잘못된 값 %j 은 저장하지 않는다", async (over) => {
    expect(await save({ ...good, ...over })).toBe("REDIRECT /admin/settings/attendance?error=early_clock_in_invalid");
    expect(db.writes).toEqual([]);
  });

  it("권한이 없으면 막고, DB 실패는 알린다", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    failWrite = true;
    expect(await save(good)).toBe("REDIRECT /admin/settings/attendance?error=early_clock_in_save_failed");
    expect(state.logs).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    failWrite = false;
    state.capabilities = [];
    expect(await save(good)).toBe("REDIRECT /admin/settings?error=forbidden");
    expect(db.writes).toEqual([]);
  });
});

describe("막지 않는 길 · 급여", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  it("수동 입력 · 정정 승인은 출근 막기를 부르지 않는다", () => {
    for (const path of ["src/app/admin/attendance/actions.ts", "src/lib/attendance-corrections.ts", "src/lib/attendance-session-rpc.ts"]) {
      expect(read(path), path).not.toMatch(/attendance-first-start|too_early|isTooEarlyToClockIn/);
    }
  });
  it("급여 읽기 · 계산은 저장된 기준 칸을 쓰지 않는다", () => {
    const admin = read("src/lib/admin-attendance.ts");
    const select = admin.slice(admin.indexOf("const PAYROLL_SESSION_SELECT"), admin.indexOf(";", admin.indexOf("const PAYROLL_SESSION_SELECT")));
    expect(select).toContain("clock_in_at");
    expect(select).not.toContain("first_start");
  });
});
