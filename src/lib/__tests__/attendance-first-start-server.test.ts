// 이른 출근 막기 — 읽기 층(24). 기준을 정하는 순서는 `attendance-first-start.test.ts`, 여기는 무엇을 읽고 무엇이 안 섞이는지.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createComplaintsFakeDb } from "./complaints-fake-db";
import {
  checkClockInGate,
  dayStartKey,
  loadDayStart,
  loadDayStarts,
  loadDayStartsForPairs,
  loadDefaultStartMembers,
  loadEarlyClockInSettings,
  loadMobileClockInGate,
} from "@/lib/attendance-first-start-server";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const ORG = "org-a";
const DAY = "2026-12-17";
let tables: Record<string, Row[]>;
let failTable: string | null;
let selects: string[];
let service: SupabaseClient<Database>;

const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}+09:00`);
const assign = (userId: string, createdBy: string | null, createdAt: string, date = DAY, org = ORG): Row => ({
  id: `${org}-${userId}-${createdAt}`, organization_id: org, user_id: userId, work_date: date, created_by: createdBy, created_at: createdAt,
});
const apply = (userId: string, start: string, over: Row = {}): Row => ({
  id: `app-${userId}-${start}`, organization_id: ORG, user_id: userId, work_date: DAY, start_time: start, cancelled_at: null, ...over,
});
const staff = (ownerId: string, userId: string, start: string | null, org = ORG): Row => ({ organization_id: org, owner_id: ownerId, user_id: userId, default_start_time: start });
const settings = (over: Row = {}): Row => ({ organization_id: ORG, early_clock_in_block_enabled: true, early_clock_in_open_minutes: 1, late_grace_minutes: 0, ...over });

beforeEach(() => {
  failTable = null;
  selects = [];
  tables = {
    attendance_org_settings: [],
    attendance_sessions: [],
    cleaning_assignments: [],
    cleaning_shift_applications: [],
    cleaning_staff_profiles: [],
    memberships: [],
    profiles: [],
    teams: [{ id: "t-clean", organization_id: ORG, kind: "field" }],
    work_conditions: [],
  };
  const db = createComplaintsFakeDb({
    failSelect: (table) => (selects.push(table), table === failTable ? { code: "XX000", message: "boom" } : null),
    tables,
  });
  service = db.client as unknown as SupabaseClient<Database>;
});

describe("loadEarlyClockInSettings", () => {
  it("줄이 없으면 꺼짐 · 1분 · 0분", async () => {
    expect(await loadEarlyClockInSettings(service, ORG)).toEqual({ enabled: false, graceMinutes: 0, openMinutes: 1 });
  });
  it("다른 회사 설정이 섞이지 않는다", async () => {
    tables.attendance_org_settings.push(settings({ organization_id: "org-b", late_grace_minutes: 30 }));
    expect((await loadEarlyClockInSettings(service, ORG)).enabled).toBe(false);
    expect(await loadEarlyClockInSettings(service, "org-b")).toEqual({ enabled: true, graceMinutes: 30, openMinutes: 1 });
  });
  it("읽기 실패는 던진다(꺼짐으로 숨기지 않는다)", async () => {
    failTable = "attendance_org_settings";
    await expect(loadEarlyClockInSettings(service, ORG)).rejects.toThrow();
  });
});

describe("loadDayStarts", () => {
  it("신청 → 배정 담당 값 → 근무 조건 → 09:00", async () => {
    tables.cleaning_shift_applications.push(apply("u1", "07:30:00"));
    for (const id of ["u1", "u2", "u3"]) tables.cleaning_assignments.push(assign(id, "boss", "2026-12-16T01:00:00Z"));
    tables.cleaning_staff_profiles.push(staff("boss", "u1", "10:00:00"), staff("boss", "u2", "10:00:00"));
    tables.memberships.push({ organization_id: ORG, user_id: "u3", team_id: "t-clean", home_site_id: null });
    tables.work_conditions.push({ organization_id: ORG, site_id: null, team_kind: "field", first_start_time: "09:30:00" });
    const found = await loadDayStarts(service, ORG, DAY, ["u1", "u2", "u3", "u4"]);
    expect(Object.fromEntries(found)).toEqual({
      u1: { minutes: 450, source: "application" },
      u2: { minutes: 600, source: "assignment" },
      u3: { minutes: 570, source: "work_conditions" },
      u4: { minutes: 540, source: "default" },
    });
  });

  it("취소한 신청은 건너뛰고 다음 단계", async () => {
    tables.cleaning_shift_applications.push(apply("u1", "07:30:00", { cancelled_at: "2026-12-16T00:00:00Z" }));
    expect(await loadDayStart(service, ORG, "u1", DAY)).toEqual({ minutes: 540, source: "default" });
  });

  it("담당은 먼저 만든 배정을 넣은 사람 — 그 사람이 비어 있으면 다음 줄로 넘어가지 않는다(알림과 같음)", async () => {
    tables.cleaning_assignments.push(
      assign("u1", "late-boss", "2026-12-16T05:00:00Z"), assign("u1", "boss", "2026-12-16T01:00:00Z"),
      assign("u2", "boss", "2026-12-16T05:00:00Z"), assign("u2", null, "2026-12-16T01:00:00Z"),
    );
    tables.cleaning_staff_profiles.push(staff("late-boss", "u1", "11:00:00"), staff("boss", "u1", "10:00:00"), staff("boss", "u2", "10:00:00"));
    const found = await loadDayStarts(service, ORG, DAY, ["u1", "u2"]);
    expect(found.get("u1")).toEqual({ minutes: 600, source: "assignment" });
    expect(found.get("u2")).toEqual({ minutes: 540, source: "default" });
  });

  it("다른 회사의 신청 · 배정 · 시작 시각은 안 쓴다", async () => {
    tables.cleaning_shift_applications.push(apply("u1", "06:00:00", { organization_id: "org-b" }));
    tables.cleaning_assignments.push(assign("u1", "boss", "2026-12-16T01:00:00Z", DAY, "org-b"));
    tables.cleaning_staff_profiles.push(staff("boss", "u1", "10:00:00", "org-b"));
    tables.work_conditions.push({ organization_id: "org-b", site_id: null, team_kind: "field", first_start_time: "05:00:00" });
    expect(await loadDayStart(service, ORG, "u1", DAY)).toEqual({ minutes: 540, source: "default" });
  });

  it("어느 표든 읽기 실패는 던진다", async () => {
    tables.cleaning_assignments.push(assign("u1", "boss", "2026-12-16T01:00:00Z"));
    for (const table of ["cleaning_shift_applications", "cleaning_assignments", "cleaning_staff_profiles", "work_conditions", "memberships"]) {
      failTable = table;
      await expect(loadDayStart(service, ORG, "u1", DAY), table).rejects.toThrow();
    }
  });
});

describe("loadDayStartsForPairs", () => {
  it("(사람, 날짜)마다 그날 값 — 읽기 횟수는 쌍 수와 상관없다", async () => {
    tables.cleaning_shift_applications.push(apply("u1", "07:00:00"), apply("u1", "08:00:00", { work_date: "2026-12-16" }), apply("u2", "06:00:00", { work_date: "2026-12-16" }));
    const pairs = [{ userId: "u1", date: DAY }, { userId: "u1", date: "2026-12-16" }, { userId: "u2", date: DAY }];
    const found = await loadDayStartsForPairs(service, ORG, pairs);
    expect(pairs.map((pair) => found.get(dayStartKey(pair))?.minutes)).toEqual([420, 480, 540]);
    const reads = selects.length;
    selects.length = 0;
    await loadDayStartsForPairs(service, ORG, Array.from({ length: 80 }, (_, i) => ({ date: DAY, userId: `p${i}` })));
    expect(selects.length).toBeLessThanOrEqual(reads);
  });

  it("빈 목록이면 아무것도 읽지 않는다", async () => {
    expect((await loadDayStartsForPairs(service, ORG, [])).size).toBe(0);
    expect(selects).toEqual([]);
  });

  it("배정이 1,000줄을 넘어도 끝까지 읽는다", async () => {
    for (let i = 0; i < 1100; i += 1) tables.cleaning_assignments.push(assign("busy", "boss", `2026-12-15T00:00:00.${String(i).padStart(6, "0")}Z`));
    tables.cleaning_assignments.push(assign("u2", "boss", "2026-12-16T09:00:00Z"));
    tables.cleaning_staff_profiles.push(staff("boss", "u2", "10:00:00"));
    expect((await loadDayStarts(service, ORG, DAY, ["busy", "u2"])).get("u2")?.source).toBe("assignment");
  });
});

describe("loadDefaultStartMembers", () => {
  it("재직자 중 근무 조건이 없어 09:00 인 사람만 — 신청 · 배정은 안 본다", async () => {
    tables.memberships.push(
      { organization_id: ORG, user_id: "u1", team_id: null, home_site_id: null, status: "active" },
      { organization_id: ORG, user_id: "u2", team_id: "t-clean", home_site_id: null, status: "active" },
      { organization_id: ORG, user_id: "u3", team_id: null, home_site_id: null, status: "inactive" },
      { organization_id: "org-b", user_id: "u4", team_id: null, home_site_id: null, status: "active" },
    );
    tables.profiles.push({ id: "u1", name: "Aki" }, { id: "u2", name: "Bo" }, { id: "u3", name: "Cy" }, { id: "u4", name: "Di" });
    tables.work_conditions.push({ organization_id: ORG, site_id: null, team_kind: "field", first_start_time: "08:00:00" });
    tables.cleaning_shift_applications.push(apply("u1", "07:00:00"));
    expect(await loadDefaultStartMembers(service, ORG)).toEqual([{ name: "Aki", startMinutes: 540, userId: "u1" }]);
    expect(selects).not.toContain("cleaning_shift_applications");
  });
});

describe("loadMobileClockInGate", () => {
  it("꺼진 회사는 null — 설정 한 번만 읽는다", async () => {
    expect(await loadMobileClockInGate(service, ORG, "u1", at("08:00:00"))).toBeNull();
    expect(selects).toEqual(["attendance_org_settings"]);
  });

  it("켜진 회사 · 출근 전", async () => {
    tables.attendance_org_settings.push(settings({ late_grace_minutes: 5 }));
    expect(await loadMobileClockInGate(service, ORG, "u1", at("08:30:20"))).toEqual({
      date: DAY,
      firstShift: null,
      graceMinutes: 5,
      nowIso: "2026-12-16T23:30:20.000Z",
      openMinutes: 1,
      opensAtIso: "2026-12-16T23:59:00.000Z",
      source: "default",
      startMinutes: 540,
    });
  });

  it("출근한 뒤에는 그날 첫 근무(무효 제외)의 저장된 기준으로 늦은 분", async () => {
    tables.attendance_org_settings.push(settings());
    const row = (id: string, hhmm: string, over: Row = {}): Row => ({
      id, organization_id: ORG, user_id: "u1", operating_date: DAY, clock_in_at: at(hhmm).toISOString(), invalidated_at: null, first_start_minutes: null, first_start_source: null, ...over,
    });
    tables.attendance_sessions.push(
      row("s2", "13:00:00"),
      row("s0", "08:00:00", { invalidated_at: "2026-12-17T00:00:00Z" }),
      row("s1", "10:12:00", { first_start_minutes: 600, first_start_source: "assignment" }),
    );
    expect((await loadMobileClockInGate(service, ORG, "u1", at("13:30:00")))?.firstShift).toEqual({ lateMinutes: 12, sessionId: "s1", source: "assignment", startMinutes: 600 });
  });

  it("읽기 실패면 null(홈을 막지 않는다) — 로그는 남긴다", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    tables.attendance_org_settings.push(settings());
    failTable = "work_conditions";
    expect(await loadMobileClockInGate(service, ORG, "u1", at("08:30:00"))).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe("checkClockInGate — 같은 날 첫 근무", () => {
  const check = (hms: string, minutes: number) => checkClockInGate(service, ORG, "u1", at(hms), { date: DAY, minutes });
  beforeEach(() => void tables.attendance_org_settings.push(settings()));

  it("이르지 않으면 첫 근무를 읽지 않는다", async () => {
    expect(await check("09:00:00", 540)).toEqual({ kind: "open", start: { minutes: 540, source: "default" } });
    expect(selects).not.toContain("attendance_sessions");
  });

  it("첫 근무 조회가 실패하면 허용하고 로그", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    failTable = "attendance_sessions";
    expect(await check("08:00:00", 480)).toEqual({ kind: "off" });
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
