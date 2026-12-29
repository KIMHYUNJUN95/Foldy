// 근태 서버 액션 · 정정 요청 화면 — 읽기 실패를 「없음」으로 보지 않는다(24 「읽기 실패는 저장하지 않는다」). 액션을 직접 부른다.
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";

type Row = Record<string, unknown>;
const ORG = "org-a";
const DAY = "2026-12-17";
const at = (hms: string, day = DAY) => new Date(`${day}T${hms}+09:00`).toISOString();

let tables: Record<string, Row[]>;
/** 이 표의 select 만 실패한다. 쓰기는 그대로 성공하므로, 막지 못하면 저장된 줄이 남는다. */
let failTable: string | null;
let failCode: string;
/** 근무 저장을 이 오류로 거절한다(마감 트리거 흉내). */
let sessionWriteError: { code: string; message: string } | null;
let db: ReturnType<typeof createComplaintsFakeDb>;
let errorLog: ReturnType<typeof vi.spyOn>;

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("@/lib/onboarding", () => ({ getOnboardingState: async () => ({ status: "ready" }) }));
vi.mock("@/lib/nav-badges", () => ({ getMobileNavBadges: async () => ({}) }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingNames: async () => ({}) }));
vi.mock("@/components/shell/mobile-shell", () => ({ MobileShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/attendance/attendance-correction-form", () => ({
  AttendanceCorrectionForm: ({ sessionId }: { sessionId: string | null }) => `FORM:${sessionId}`,
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => db.client }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({ organization: { id: ORG }, user: { id: "u1", name: "Aki", preferredLanguage: "ko" } }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/attendance-trusted-device", () => ({ rememberTrustedDevice: async () => undefined, resolveTrustedDevice: async () => null }));
vi.mock("@/lib/activity-log", () => ({ logActivity: async () => undefined, logActivityAfterResponse: async () => undefined }));
vi.mock("@/lib/activity-log-time", () => ({ clockChanges: () => [], orgWallClock: async () => ({}) }));
vi.mock("@/lib/notifications/create", () => ({ notifyAttendanceAdmins: async () => undefined }));
vi.mock("@/lib/notifications/sources/attendance-punch", () => ({ scheduleAttendancePunch: () => undefined }));
vi.mock("@/lib/attendance-review", () => ({ getMemberIdsWithCapability: async () => [] }));

import {
  createAttendanceCorrectionRequest,
  endBreak,
  getCorrectionStartReference,
  respondOpenSessionReminder,
  startBreak,
  submitAttendanceScan,
} from "@/app/mobile/attendance/actions";
import MobileAttendanceCorrectionPage from "@/app/mobile/attendance/correction/page";
import { getDictionary } from "@/lib/i18n";

const openSession = (over: Row = {}): Row => ({
  id: "s1", organization_id: ORG, user_id: "u1", status: "open", operating_date: DAY, clock_in_at: at("09:00:00"), clock_out_at: null, ...over,
});
const openBreak = (): Row => ({ id: "b1", organization_id: ORG, session_id: "s1", started_at: at("12:00:00"), ended_at: null });
const scan = (mode: "in" | "out") =>
  submitAttendanceScan({ accuracy: 5, gpsError: null, latitude: 35, longitude: 139, mode, token: "qr-1" });
const correction = (over: object = {}) =>
  createAttendanceCorrectionRequest({
    desiredInTime: "09:00", desiredOutTime: "18:00", desiredSiteId: null, imageUrls: [], memo: null, reasonType: "wrong_time", sessionId: "s1", ...over,
  });
/** 시도 기록 말고 저장된 것. */
const saved = () => db.writes.filter((w) => w.table !== "attendance_attempt_logs");
const attempts = () => tables.attendance_attempt_logs.map((row) => [row.success, row.failure_reason]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at("18:00:00")));
  failTable = null;
  failCode = "57014";
  sessionWriteError = null;
  tables = {
    attendance_attempt_logs: [], attendance_breaks: [], attendance_correction_requests: [], attendance_month_snapshots: [],
    attendance_open_session_reminders: [], attendance_org_settings: [], attendance_sessions: [], payroll_month_approvals: [],
    attendance_qr_tokens: [{ id: "t1", is_active: true, organization_id: ORG, site_id: "site-1", token: "qr-1" }],
    attendance_sites: [{ allowed_radius_meters: 50, id: "site-1", is_active: true, latitude: 35, longitude: 139, name: "본사", organization_id: ORG, properties: null }],
  };
  db = createComplaintsFakeDb({
    failSelect: (table) => (table === failTable ? { code: failCode, message: "boom" } : null),
    failWrite: (table) => (table === "attendance_sessions" ? sessionWriteError : null),
    tables,
  });
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  errorLog.mockRestore();
  vi.useRealTimers();
});

describe("퇴근", () => {
  it("휴게를 못 읽으면 퇴근시키지 않는다 — 휴게 중일 수 있다", async () => {
    tables.attendance_sessions.push(openSession());
    tables.attendance_breaks.push(openBreak());
    failTable = "attendance_breaks";
    expect(await scan("out")).toEqual({ ok: false, reason: "error", siteName: "본사" });
    expect(saved()).toEqual([]);
    expect(attempts()).toEqual([[false, null]]);
  });

  it("열린 근무를 못 읽으면 「출근 기록 없음」이 아니라 오류", async () => {
    tables.attendance_sessions.push(openSession());
    failTable = "attendance_sessions";
    expect(await scan("out")).toEqual({ ok: false, reason: "error", siteName: "본사" });
    expect(saved()).toEqual([]);
    expect(attempts()).toEqual([[false, null]]);
  });

  it("읽기가 되면 그대로 — 퇴근 저장 · 휴게 중이면 open_break · 근무가 없으면 no_session", async () => {
    expect(await scan("out")).toMatchObject({ ok: false, reason: "no_session" });
    tables.attendance_sessions.push(openSession());
    tables.attendance_breaks.push(openBreak());
    expect(await scan("out")).toMatchObject({ ok: false, reason: "open_break" });
    expect(saved()).toEqual([]);
    tables.attendance_breaks[0].ended_at = at("13:00:00");
    expect(await scan("out")).toMatchObject({ kind: "out", ok: true });
    expect(tables.attendance_sessions[0]).toMatchObject({ clock_out_at: at("18:00:00"), status: "completed" });
    expect(attempts()).toEqual([[false, null], [false, "open_break_blocks_clock_out"], [true, null]]);
  });
});

describe("출근", () => {
  it("열린 근무를 못 읽으면 저장하지 않고 오류", async () => {
    failTable = "attendance_sessions";
    expect(await scan("in")).toEqual({ ok: false, reason: "error", siteName: "본사" });
    expect(saved()).toEqual([]);
    expect(attempts()).toEqual([[false, null]]);
  });

  it("마감 여부만 못 읽으면 출근을 막지 않고 로그를 남긴다", async () => {
    failTable = "attendance_month_snapshots";
    expect(await scan("in")).toMatchObject({ kind: "in", ok: true });
    expect(tables.attendance_sessions).toHaveLength(1);
    expect(attempts()).toEqual([[true, null]]);
    expect(errorLog).toHaveBeenCalledTimes(1);
  });

  it("마감 여부를 못 읽었는데 마감된 달이면 DB 트리거의 거절을 month_finalized 로 알린다", async () => {
    failTable = "attendance_month_snapshots";
    sessionWriteError = { code: "P0001", message: "attendance_month_finalized" };
    expect(await scan("in")).toEqual({ ok: false, reason: "month_finalized", siteName: "본사" });
    expect(tables.attendance_sessions).toEqual([]);
    expect(attempts()).toEqual([[false, null]]);
  });

  it("그 밖의 저장 실패는 그대로 오류", async () => {
    sessionWriteError = { code: "57014", message: "boom" };
    expect(await scan("in")).toEqual({ ok: false, reason: "error", siteName: "본사" });
  });

  it("읽기가 되면 그대로 — 출근 저장 · 근무 중이면 open_session · 마감된 달이면 month_finalized", async () => {
    tables.attendance_month_snapshots.push({ id: "m1", organization_id: ORG, status: "finalized", target_month: "2026-12-01", user_id: "u1" });
    expect(await scan("in")).toMatchObject({ ok: false, reason: "month_finalized" });
    expect(saved()).toEqual([]);
    tables.attendance_month_snapshots.length = 0;
    expect(await scan("in")).toMatchObject({ kind: "in", ok: true });
    expect(await scan("in")).toMatchObject({ ok: false, reason: "open_session" });
    expect(tables.attendance_sessions).toHaveLength(1);
  });
});

describe("QR · 현장", () => {
  it.each([["in", "attendance_qr_tokens"], ["in", "attendance_sites"], ["out", "attendance_qr_tokens"], ["out", "attendance_sites"]] as const)(
    "%s — %s 를 못 읽으면 잘못된 QR 이 아니라 오류(시도 기록 값은 그대로)",
    async (mode, table) => {
      if (mode === "out") tables.attendance_sessions.push(openSession());
      failTable = table;
      expect(await scan(mode)).toEqual({ ok: false, reason: "error" });
      expect(saved()).toEqual([]);
      expect(attempts()).toEqual([[false, "qr_invalid"]]);
    },
  );

  it("정말 없는 QR · 꺼진 현장은 그대로 qr", async () => {
    tables.attendance_sites[0].is_active = false;
    expect(await scan("in")).toEqual({ ok: false, reason: "qr" });
    tables.attendance_qr_tokens.length = 0;
    expect(await scan("in")).toEqual({ ok: false, reason: "qr" });
    expect(attempts()).toEqual([[false, "qr_invalid"], [false, "qr_invalid"]]);
  });
});

describe("휴게", () => {
  it.each([["startBreak", "attendance_sessions"], ["startBreak", "attendance_breaks"], ["endBreak", "attendance_sessions"], ["endBreak", "attendance_breaks"]] as const)(
    "%s — %s 를 못 읽으면 저장하지 않고 오류",
    async (name, table) => {
      tables.attendance_sessions.push(openSession());
      if (name === "endBreak") tables.attendance_breaks.push(openBreak());
      failTable = table;
      expect(await (name === "startBreak" ? startBreak : endBreak)()).toEqual({ ok: false, reason: "error" });
      expect(saved()).toEqual([]);
    },
  );

  it("읽기가 되면 그대로", async () => {
    expect(await startBreak()).toEqual({ ok: false, reason: "no_session" });
    expect(await endBreak()).toEqual({ ok: false, reason: "no_session" });
    tables.attendance_sessions.push(openSession());
    expect(await endBreak()).toEqual({ ok: false, reason: "no_open_break" });
    expect(await startBreak()).toEqual({ ok: true });
    expect(await startBreak()).toEqual({ ok: false, reason: "already_on_break" });
    expect(await endBreak()).toEqual({ ok: true });
  });
});

describe("퇴근 안내 응답", () => {
  it("열린 근무를 못 읽으면 오류, 정말 없으면 no_session, 있으면 저장", async () => {
    expect(await respondOpenSessionReminder("still_working")).toEqual({ ok: false, reason: "no_session" });
    tables.attendance_sessions.push(openSession());
    failTable = "attendance_sessions";
    expect(await respondOpenSessionReminder("still_working")).toEqual({ ok: false, reason: "error" });
    expect(saved()).toEqual([]);
    failTable = null;
    expect(await respondOpenSessionReminder("still_working")).toEqual({ ok: true, sessionId: "s1" });
  });
});

describe("정정 요청", () => {
  beforeEach(() => {
    tables.attendance_sessions.push(openSession({ clock_out_at: at("17:00:00"), status: "completed" }));
  });

  it("근무를 못 읽으면 「내 기록이 아님」이 아니라 오류", async () => {
    failTable = "attendance_sessions";
    expect(await correction()).toEqual({ ok: false, reason: "error" });
    expect(saved()).toEqual([]);
  });

  it("희망 근무지를 못 읽으면 근무지를 빼고 저장하지 않는다", async () => {
    failTable = "attendance_sites";
    expect(await correction({ desiredSiteId: "site-1" })).toEqual({ ok: false, reason: "error" });
    expect(saved()).toEqual([]);
  });

  it("대기 중인 요청을 못 읽으면 두 번째 요청을 쌓지 않는다", async () => {
    failTable = "attendance_correction_requests";
    expect(await correction()).toEqual({ ok: false, reason: "error" });
    expect(saved()).toEqual([]);
  });

  it("기준 시각 조회 — 근무를 못 읽으면 오류", async () => {
    tables.attendance_org_settings.push({ organization_id: ORG, early_clock_in_block_enabled: true, early_clock_in_open_minutes: 1, late_grace_minutes: 0 });
    failTable = "attendance_sessions";
    expect(await getCorrectionStartReference({ sessionId: "s1" })).toEqual({ ok: false, reason: "error" });
  });

  it("읽기가 되면 그대로 — 저장 · 다시 내면 덮어씀 · 없는 근무지는 비움 · 남의 근무는 forbidden", async () => {
    const first = await correction({ desiredSiteId: "site-1" });
    expect(first.ok).toBe(true);
    expect(tables.attendance_correction_requests[0]).toMatchObject({ desired_clock_in_site_id: "site-1", status: "requested" });
    expect(await correction({ desiredSiteId: "none" })).toEqual(first);
    expect(tables.attendance_correction_requests).toHaveLength(1);
    expect(tables.attendance_correction_requests[0].desired_clock_in_site_id).toBeNull();
    tables.attendance_sessions[0].user_id = "u2";
    expect(await correction()).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("정정 요청 화면", () => {
  const page = async (sessionId?: string) =>
    renderToStaticMarkup(await MobileAttendanceCorrectionPage({ searchParams: Promise.resolve({ sessionId }) }));
  const m = getDictionary("ko").mobile;

  it("고칠 근무를 못 읽으면 오늘 날짜 폼 대신 「불러오지 못했습니다 · 다시 시도」", async () => {
    tables.attendance_sessions.push(openSession());
    failTable = "attendance_sessions";
    const html = await page("s1");
    expect(html).not.toContain("FORM");
    expect(html).toContain(m.homeSectionLoadError);
    expect(html).toContain(m.homeRetry);
  });

  it("내 근무면 그 근무로, 없는 근무 · 남의 근무 · 근무 없이 열면 지금처럼 근무 없는 폼", async () => {
    tables.attendance_sessions.push(openSession(), openSession({ id: "s2", user_id: "u2" }));
    expect(await page("s1")).toBe("FORM:s1");
    expect(await page("none")).toBe("FORM:null");
    expect(await page("s2")).toBe("FORM:null");
    expect(await page()).toBe("FORM:null");
  });

  it("모양이 틀린 id(22P02)는 읽기 실패가 아니라 없는 근무", async () => {
    failTable = "attendance_sessions";
    failCode = "22P02";
    expect(await page("abc")).toBe("FORM:null");
  });
});
