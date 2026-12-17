// 이른 출근 막기 — 출근 서버 액션(24). 화면을 거치지 않고 액션을 직접 부른다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";

type Row = Record<string, unknown>;
const ORG = "org-a";
const DAY = "2026-12-17";
const at = (hms: string, day = DAY) => new Date(`${day}T${hms}+09:00`);

let tables: Record<string, Row[]>;
let failTable: string | null;
let selects: string[];
let signedIn: boolean;
/** 이 표를 읽는 동안 시계를 이 시각으로 옮긴다 — 처리 중 흐른 시간. */
let clockAfterRead: { at: Date; table: string } | null;
let db: ReturnType<typeof createComplaintsFakeDb>;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => db.client }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => (signedIn ? { organization: { id: ORG }, user: { id: "u1", name: "Aki", preferredLanguage: "ko" } } : null),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/attendance-trusted-device", () => ({
  rememberTrustedDevice: async () => undefined,
  resolveTrustedDevice: async () => ({ organizationId: ORG, userId: "u1" }),
}));
vi.mock("@/lib/activity-log", () => ({ logActivity: async () => undefined, logActivityAfterResponse: async () => undefined }));
vi.mock("@/lib/notifications/create", () => ({ notifyAttendanceAdmins: async () => undefined }));
vi.mock("@/lib/notifications/sources/attendance-punch", () => ({ scheduleAttendancePunch: () => undefined }));
vi.mock("@/lib/attendance-review", () => ({ getMemberIdsWithCapability: async () => [] }));

import { endBreak, getCorrectionStartReference, startBreak, submitAttendanceScan } from "@/app/mobile/attendance/actions";

const settings = (over: Row = {}): Row => ({ organization_id: ORG, early_clock_in_block_enabled: true, early_clock_in_open_minutes: 1, late_grace_minutes: 0, ...over });
const open = (date: string, over: Row = {}): Row => ({
  id: "s-open", organization_id: ORG, user_id: "u1", status: "open", operating_date: date, clock_in_at: at("09:00:00", date).toISOString(), clock_out_at: null, ...over,
});
const scan = (mode: "in" | "out", over: object = {}) =>
  submitAttendanceScan({ accuracy: 5, gpsError: null, latitude: 35, longitude: 139, mode, token: "qr-1", ...over });
const attempts = () => tables.attendance_attempt_logs.map((row) => row.failure_reason);
const inserted = () => db.writes.filter((w) => w.table === "attendance_sessions" && w.op === "insert").map((w) => (w.payload as Row[])[0]);
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  failTable = null;
  selects = [];
  signedIn = true;
  clockAfterRead = null;
  tables = {
    attendance_attempt_logs: [], attendance_breaks: [], attendance_month_snapshots: [], attendance_org_settings: [settings()],
    attendance_qr_tokens: [{ id: "t1", is_active: true, organization_id: ORG, site_id: "site-1", token: "qr-1" }],
    attendance_sessions: [],
    attendance_sites: [{ allowed_radius_meters: 50, id: "site-1", is_active: true, latitude: 35, longitude: 139, name: "본사", organization_id: ORG, properties: null }],
    cleaning_assignments: [], cleaning_shift_applications: [], cleaning_staff_profiles: [], memberships: [], teams: [], work_conditions: [],
  };
  db = createComplaintsFakeDb({ failSelect: (table) => {
    selects.push(table);
    if (table === clockAfterRead?.table) vi.setSystemTime(clockAfterRead.at);
    return table === failTable ? { code: "42P01", message: "boom" } : null;
  }, tables });
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  errorLog.mockRestore();
  vi.useRealTimers();
});

describe("출근 — 여는 시각", () => {
  it("2분 전은 거절하고 화면에 필요한 값과 시도 기록을 남긴다", async () => {
    vi.setSystemTime(at("08:58:10"));
    expect(await scan("in")).toEqual({
      ok: false,
      reason: "too_early",
      siteName: "본사",
      tooEarly: { minutesLeft: 1, opensAtIso: "2026-12-16T23:59:00.000Z", opensAtLabel: "08:59", source: "default", startMinutes: 540 },
    });
    expect(attempts()).toEqual(["too_early"]);
    expect(inserted()).toEqual([]);
  });

  it.each([["08:58:59", false], ["08:59:00", true], ["09:00:00", true]])("기준 09:00 · 1분 전 열림 — %s → %s", async (time, ok) => {
    vi.setSystemTime(at(time));
    expect((await scan("in")).ok).toBe(ok);
  });

  it("출근하면 기준 · 출처를 함께 저장하고 clock_in_at 은 판정한 그 순간", async () => {
    tables.cleaning_shift_applications.push({ id: "a1", organization_id: ORG, user_id: "u1", work_date: DAY, start_time: "07:30:00", cancelled_at: null });
    vi.setSystemTime(at("07:29:12"));
    expect((await scan("in")).ok).toBe(true);
    expect(inserted()[0]).toMatchObject({ clock_in_at: at("07:29:12").toISOString(), first_start_minutes: 450, first_start_source: "application", operating_date: DAY });
  });

  it("위치 확인보다 먼저 알린다", async () => {
    vi.setSystemTime(at("08:00:00"));
    expect(await scan("in", { gpsError: "denied", latitude: null, longitude: null })).toMatchObject({ reason: "too_early" });
  });

  it("기억된 기기(로그인 없음)도 같은 검사", async () => {
    signedIn = false;
    vi.setSystemTime(at("08:00:00"));
    expect(await scan("in")).toMatchObject({ ok: false, reason: "too_early" });
  });
});

describe("열린 근무와의 순서", () => {
  it("거절이면 지난 근무를 abandoned 로 넘기지 않는다 — 열리면 그때 넘긴다", async () => {
    tables.attendance_sessions.push(open("2026-12-16"));
    vi.setSystemTime(at("08:00:00"));
    expect(await scan("in")).toMatchObject({ reason: "too_early" });
    expect(tables.attendance_sessions[0].status).toBe("open");
    vi.setSystemTime(at("08:59:00"));
    expect((await scan("in")).ok).toBe(true);
    expect(tables.attendance_sessions[0].status).toBe("abandoned");
  });

  it("오늘 이미 출근했으면 이른 시각이어도 「이미 출근 중」이 먼저", async () => {
    tables.attendance_sessions.push(open(DAY));
    vi.setSystemTime(at("08:00:00"));
    expect(await scan("in")).toMatchObject({ reason: "open_session" });
    expect(selects).not.toContain("attendance_org_settings");
  });
});

describe("같은 날 다시 출근", () => {
  const done = (over: Row = {}) => open(DAY, { clock_in_at: at("06:00:00").toISOString(), clock_out_at: at("07:00:00").toISOString(), id: "s-1", invalidated_at: null, status: "completed", ...over });

  it("첫 근무가 있으면 이른 시각이어도 막지 않고, 다른 근무처럼 기준 · 출처를 저장한다", async () => {
    tables.attendance_sessions.push(done());
    vi.setSystemTime(at("08:00:00"));
    expect((await scan("in")).ok).toBe(true);
    expect(inserted()[0]).toMatchObject({ clock_in_at: at("08:00:00").toISOString(), first_start_minutes: 540, first_start_source: "default" });
    expect(attempts()).not.toContain("too_early");
  });

  it.each([
    ["무효가 된 근무만", { invalidated_at: at("07:30:00").toISOString(), status: "invalid" }],
    ["어제 근무만", { operating_date: "2026-12-16" }],
    ["남의 근무만", { user_id: "u2" }],
    ["다른 회사 근무만", { organization_id: "org-b" }],
    ["출근 시각이 없는 근무만", { clock_in_at: null }],
  ])("%s 있으면 여전히 막는다", async (_name, over) => {
    tables.attendance_sessions.push(done(over));
    vi.setSystemTime(at("08:00:00"));
    expect(await scan("in")).toMatchObject({ ok: false, reason: "too_early" });
  });

  it("어제 열린 근무가 남아 있어도 오늘 첫 근무가 있으면 막지 않고 어제 근무를 넘긴다", async () => {
    tables.attendance_sessions.push(open("2026-12-16"), done());
    vi.setSystemTime(at("08:00:00"));
    expect((await scan("in")).ok).toBe(true);
    expect(tables.attendance_sessions[0].status).toBe("abandoned");
  });
});

describe("막지 않는 것", () => {
  it("퇴근 · 휴게는 이른 시각이어도 그대로 — 설정도 읽지 않는다", async () => {
    tables.attendance_sessions.push(open(DAY));
    vi.setSystemTime(at("07:00:00"));
    expect((await startBreak()).ok).toBe(true);
    expect((await endBreak()).ok).toBe(true);
    expect((await scan("out")).ok).toBe(true);
    expect(selects).not.toContain("attendance_org_settings");
  });

  it.each([["설정 줄 없음", []], ["꺼짐", [settings({ early_clock_in_block_enabled: false })]], ["다른 회사만 켬", [settings({ organization_id: "org-b" })]]])(
    "%s — 이른 출근 허용, 설정 말고 더 읽지 않고 새 칸도 안 쓴다",
    async (_name, rows) => {
      tables.attendance_org_settings = rows as Row[];
      vi.setSystemTime(at("06:00:00"));
      expect((await scan("in")).ok).toBe(true);
      expect(Object.keys(inserted()[0]).filter((key) => key.startsWith("first_start"))).toEqual([]);
      expect(selects.filter((table) => table === "attendance_org_settings")).toHaveLength(1);
      expect(selects.filter((table) => table.startsWith("cleaning_") || table === "work_conditions")).toEqual([]);
    },
  );

  it.each(["attendance_org_settings", "cleaning_assignments", "work_conditions"])("%s 읽기 실패면 허용하고 로그 — 새 칸은 안 쓴다", async (table) => {
    failTable = table;
    vi.setSystemTime(at("06:00:00"));
    expect((await scan("in")).ok).toBe(true);
    expect(Object.keys(inserted()[0]).filter((key) => key.startsWith("first_start"))).toEqual([]);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("qr-1");
  });
});

describe("저장하는 시각 — 처리 중 시간이 흐를 때", () => {
  it("켜진 회사는 판정한 순간을 저장한다(자정을 넘겨도 날짜가 같은 순간)", async () => {
    vi.setSystemTime(at("23:59:58"));
    clockAfterRead = { at: at("00:00:02", "2026-12-18"), table: "attendance_month_snapshots" };
    expect((await scan("in")).ok).toBe(true);
    expect(inserted()[0]).toMatchObject({ clock_in_at: at("23:59:58").toISOString(), operating_date: DAY });
  });

  it.each(["꺼짐", "읽기 실패"])("%s — 기능이 없던 때처럼 쓰기 직전 시각과 그 순간의 날짜", async (kind) => {
    if (kind === "꺼짐") tables.attendance_org_settings = [];
    else failTable = "attendance_org_settings";
    vi.setSystemTime(at("23:59:58"));
    clockAfterRead = { at: at("00:00:02", "2026-12-18"), table: "attendance_month_snapshots" };
    expect((await scan("in")).ok).toBe(true);
    expect(inserted()[0]).toMatchObject({ clock_in_at: at("00:00:02", "2026-12-18").toISOString(), operating_date: "2026-12-18" });
  });

  // 열린 근무를 읽는 동안 자정 · 월이 바뀐다. 꺼진 회사 · 읽기 실패는 각 검사 직전 시각, 켜진 회사는 판정한 순간.
  describe.each(["꺼짐", "읽기 실패", "켜짐"])("열린 근무를 읽는 동안 날짜가 바뀌면 — %s", (kind) => {
    const on = kind === "켜짐";
    beforeEach(() => {
      if (kind === "꺼짐") tables.attendance_org_settings = [];
      if (kind === "읽기 실패") failTable = "attendance_org_settings";
      vi.setSystemTime(at("23:59:58", "2026-12-31"));
      clockAfterRead = { at: at("00:00:02", "2027-01-01"), table: "attendance_sessions" };
    });
    const finalize = (month: string) =>
      tables.attendance_month_snapshots.push({ id: "m1", organization_id: ORG, status: "finalized", target_month: month, user_id: "u1" });

    it("지난 근무 판정", async () => {
      tables.attendance_sessions.push(open("2026-12-31"));
      const result = await scan("in");
      if (on) expect(result).toMatchObject({ ok: false, reason: "open_session" });
      else expect(result.ok).toBe(true);
      expect(tables.attendance_sessions[0].status).toBe(on ? "open" : "abandoned");
    });

    it("마감된 달 검사 — 지난달만 마감", async () => {
      finalize("2026-12-01");
      const result = await scan("in");
      if (on) expect(result).toMatchObject({ ok: false, reason: "month_finalized" });
      else expect(result.ok).toBe(true);
    });

    it("마감된 달 검사 — 새 달만 마감", async () => {
      finalize("2027-01-01");
      const result = await scan("in");
      if (on) expect(result.ok).toBe(true);
      else expect(result).toMatchObject({ ok: false, reason: "month_finalized" });
    });

    it("퇴근은 회사 설정과 상관없이 읽은 직후의 날짜로 지난 근무를 가린다", async () => {
      tables.attendance_sessions.push(open("2026-12-31"));
      expect(await scan("out")).toMatchObject({ ok: false, reason: "stale_session", staleDate: "2026-12-31" });
      expect(selects).not.toContain("attendance_org_settings");
    });
  });
});

describe("정정 폼 — 기준 조회", () => {
  beforeEach(() => vi.setSystemTime(at("12:00:00")));

  it("꺼진 회사는 null", async () => {
    tables.attendance_org_settings = [];
    expect(await getCorrectionStartReference({ targetDate: DAY })).toEqual({ ok: true, start: null });
  });
  it("날짜의 기준 — 저장된 근무면 저장값", async () => {
    expect(await getCorrectionStartReference({ targetDate: "2026-12-10" })).toEqual({ ok: true, start: { date: "2026-12-10", source: "default", startMinutes: 540 } });
    tables.attendance_sessions.push(open("2026-12-10", { first_start_minutes: 600, first_start_source: "assignment" }));
    expect(await getCorrectionStartReference({ sessionId: "s-open" })).toEqual({ ok: true, start: { date: "2026-12-10", source: "assignment", startMinutes: 600 } });
  });
  it("남의 근무 · 다른 회사 근무는 forbidden", async () => {
    tables.attendance_sessions.push(open(DAY, { id: "other", user_id: "u2" }), open(DAY, { id: "org-b", organization_id: "org-b" }));
    expect(await getCorrectionStartReference({ sessionId: "other" })).toEqual({ ok: false, reason: "forbidden" });
    expect(await getCorrectionStartReference({ sessionId: "org-b" })).toEqual({ ok: false, reason: "forbidden" });
  });
  it.each([["2026-02-30", "invalid"], ["12/17", "invalid"], ["2026-12-18", "out_of_range"], ["2026-10-31", "out_of_range"]])("%s → %s", async (targetDate, reason) => {
    expect(await getCorrectionStartReference({ targetDate })).toEqual({ ok: false, reason });
  });
  it("읽기 실패는 error", async () => {
    failTable = "attendance_org_settings";
    expect(await getCorrectionStartReference({ targetDate: DAY })).toEqual({ ok: false, reason: "error" });
  });
});
