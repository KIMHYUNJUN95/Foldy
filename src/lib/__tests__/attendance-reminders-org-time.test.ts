// N1 — 근태 리마인더는 회사 시간대 · 회사 기준 시각으로(24a 「attendance.missing_clock_out」, 기본 18:30).
// 예전엔 도쿄 18:30 고정(isPastReminderTimeTokyo) — 다른 시간대 회사는 엉뚱한 시각에 받거나 못 받았다.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  reminders: [] as { organizationId: string; userId: string; tokyoDate: string }[],
  admin: [] as { organizationId: string; dedupeBase: string; recipientUserIds: string[] }[],
  self: [] as { organizationId: string; userId: string; sessionId: string; dedupeKey: string }[],
  admins: ["admin-1"] as string[],
  tz: new Map<string, string>(),
  ref: new Map<string, number | null>(),
  reminderResult: { created: true, failed: false } as { created: boolean; failed: boolean },
  adminResult: { created: 1, failed: false } as { created: number; failed: boolean },
}));

vi.mock("@/lib/notifications/create", () => ({
  createAttendanceOpenSessionReminder: async (_s: unknown, p: { organizationId: string; userId: string; tokyoDate: string }) => {
    state.reminders.push(p);
    return state.reminderResult;
  },
  notifyAttendanceAdmins: async (_s: unknown, p: { organizationId: string; dedupeBase: string; recipientUserIds: string[] }) => {
    state.admin.push(p);
    return state.adminResult;
  },
  createAttendanceStaleSessionSelfNotice: async (_s: unknown, p: { organizationId: string; userId: string; sessionId: string; dedupeKey: string }) => {
    state.self.push(p);
    return { created: true, failed: false };
  },
}));
vi.mock("@/lib/attendance-review", () => ({ getMemberIdsWithCapability: async () => state.admins }));
vi.mock("@/lib/org-locale", () => ({
  readOrgLocale: async (_db: unknown, orgId: string) => {
    const timezone = state.tz.get(orgId);
    if (!timezone) throw new Error("org_locale_not_found");
    return { timezone, currencyCode: "JPY", countryCode: "JP", defaultLocale: "ko" };
  },
}));
vi.mock("@/lib/notifications/engine-server", () => ({
  loadEventReferenceMinutes: async (_s: unknown, orgId: string) => state.ref.get(orgId) ?? null,
}));

import { readMissingClockOutClock, runAttendanceReminders, staleSessionStage } from "@/lib/notifications/attendance-reminders";

type Session = { id: string; organization_id: string; user_id: string; operating_date: string };

function fakeService(sessions: Session[]) {
  const chain = (rows: unknown[]) => {
    const q = {
      select: () => q,
      eq: () => q,
      in: () => q,
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
    };
    return q;
  };
  return { from: (t: string) => chain(t === "attendance_sessions" ? sessions : []) } as never;
}

beforeEach(() => {
  state.reminders = [];
  state.admin = [];
  state.self = [];
  state.admins = ["admin-1"];
  state.tz = new Map([
    ["org-tokyo", "Asia/Tokyo"],
    ["org-ny", "America/New_York"],
  ]);
  state.ref = new Map();
  state.reminderResult = { created: true, failed: false };
  state.adminResult = { created: 1, failed: false };
});

describe("runAttendanceReminders — 회사 시간대", () => {
  // 2026-12-10 23:45Z = 뉴욕 18:45(12-10) · 도쿄 08:45(12-11)
  const now = new Date("2026-12-10T23:45:00Z");

  it("뉴욕 회사는 뉴욕 18:30 이후에 받고, 같은 순간 도쿄 회사(아침)는 받지 않는다", async () => {
    const service = fakeService([
      { id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-11" },
      { id: "s-tk", organization_id: "org-tokyo", user_id: "u-tk", operating_date: "2026-12-11" },
    ]);
    const r = await runAttendanceReminders(service, { now });
    expect(state.reminders.map((x) => x.userId)).toEqual(["u-ny"]);
    // 날짜는 근태 운영일(attendanceOperatingDate — 지금 도쿄), 시각 판정만 회사 시간대.
    expect(state.reminders[0]?.tokyoDate).toBe("2026-12-11");
    expect(r.remindersCreated).toBe(1);
    expect(state.admin).toEqual([]);
  });

  it("알림 쓰기 오류는 「이미 보냄」과 따로 remindersFailed 로 센다", async () => {
    state.reminderResult = { created: false, failed: true };
    const service = fakeService([{ id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-11" }]);
    const r = await runAttendanceReminders(service, { now });
    expect(r).toMatchObject({ remindersCreated: 0, remindersFailed: 1 });
  });

  it("이미 보낸 것(중복)은 실패로 세지 않는다", async () => {
    state.reminderResult = { created: false, failed: false };
    const service = fakeService([{ id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-11" }]);
    const r = await runAttendanceReminders(service, { now });
    expect(r).toMatchObject({ remindersCreated: 0, remindersFailed: 0 });
  });

  it("회사 기준 시각(20:00)이 있으면 그 전에는 보내지 않는다", async () => {
    state.ref.set("org-ny", 20 * 60);
    const service = fakeService([{ id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-11" }]);
    await runAttendanceReminders(service, { now });
    expect(state.reminders).toEqual([]);
  });

  it("지난 운영일의 열린 근무는 근태 운영일 기준으로 관리자에게", async () => {
    const service = fakeService([{ id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-10" }]);
    await runAttendanceReminders(service, { now });
    expect(state.admin.map((a) => a.dedupeBase)).toEqual(["attendance_stale:s-ny:first"]);
  });

  // 묶음 2 차이(2026-12-16) — 카탈로그 `attendance.abnormal_session` = attendance.manage + 당사자.
  it("지난 운영일의 열린 근무는 당사자 본인도 받는다(본인용 글) — 같은 날 퇴근 미등록 안내와 겹치지 않는다", async () => {
    const service = fakeService([{ id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-10" }]);
    const r = await runAttendanceReminders(service, { now });
    expect(state.self).toEqual([{ organizationId: "org-ny", userId: "u-ny", sessionId: "s-ny", dedupeKey: "attendance_stale_self:s-ny:first" }]);
    expect(state.reminders).toEqual([]);
    expect(r.selfAlerts).toBe(1);
  });

  it("당사자가 근태 관리자여도 관리자 글은 빼고 본인용 하나만", async () => {
    state.admins = ["admin-1", "u-ny"];
    const service = fakeService([{ id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-10" }]);
    await runAttendanceReminders(service, { now });
    expect(state.admin[0]?.recipientUserIds).toEqual(["admin-1"]);
    expect(state.self.map((x) => x.userId)).toEqual(["u-ny"]);
  });

  it("시간대를 못 읽는 회사는 건너뛰고 다른 회사는 그대로", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = fakeService([
      { id: "s-x", organization_id: "org-broken", user_id: "u-x", operating_date: "2026-12-10" },
      { id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-11" },
    ]);
    await runAttendanceReminders(service, { now });
    expect(state.reminders.map((x) => x.userId)).toEqual(["u-ny"]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

// 2026-12-17 — 닫히지 않은 근무 알림이 날마다 되풀이되던 것을 두 번(처음 · 3일 뒤)으로.
describe("staleSessionStage — 지난 근무 알림 단계", () => {
  it("1~3일 = 처음, 4~6일 = 두 번째, 그 밖은 없음", () => {
    const today = "2026-12-17";
    const stages = ["2026-12-18", "2026-12-17", "2026-12-16", "2026-12-14", "2026-12-13", "2026-12-11", "2026-12-10", "2026-01-01"].map((d) =>
      staleSessionStage(d, today),
    );
    expect(stages).toEqual([null, null, "first", "first", "second", "second", null, null]);
  });

  it("달 · 해 · 윤일을 넘어도 달력 날짜로 센다", () => {
    expect(staleSessionStage("2026-12-31", "2027-01-01")).toBe("first");
    expect(staleSessionStage("2026-12-30", "2027-01-03")).toBe("second");
    expect(staleSessionStage("2028-02-28", "2028-03-02")).toBe("first"); // 3일(2/29 있음)
    expect(staleSessionStage("2027-02-28", "2027-03-04")).toBe("second"); // 4일
  });

  it("못 읽는 날짜는 보내지 않는다", () => {
    expect(staleSessionStage("", "2026-12-17")).toBeNull();
    expect(staleSessionStage("2026-12-16", "oops")).toBeNull();
  });
});

describe("runAttendanceReminders — 지난 근무는 두 번만", () => {
  const session = { id: "s-ny", organization_id: "org-ny", user_id: "u-ny", operating_date: "2026-12-10" };

  it("열흘 동안 매일 돌아도 중복 키는 관리자 · 본인 각각 두 개뿐", async () => {
    for (let day = 11; day <= 20; day += 1) {
      await runAttendanceReminders(fakeService([session]), { now: new Date(`2026-12-${day}T03:00:00Z`) });
    }
    expect([...new Set(state.admin.map((a) => a.dedupeBase))]).toEqual(["attendance_stale:s-ny:first", "attendance_stale:s-ny:second"]);
    expect([...new Set(state.self.map((x) => x.dedupeKey))]).toEqual(["attendance_stale_self:s-ny:first", "attendance_stale_self:s-ny:second"]);
  });

  it("7일이 지난 근무는 아무에게도 보내지 않는다(배포한 날 한꺼번에 울리지 않게)", async () => {
    const r = await runAttendanceReminders(fakeService([session]), { now: new Date("2026-12-17T03:00:00Z") });
    expect([state.admin, state.self]).toEqual([[], []]);
    expect(r).toMatchObject({ abnormalAlerts: 0, selfAlerts: 0, openSessions: 1 });
  });

  it("abnormalAlerts 는 관리자 알림이 새로 들어간 근무만 센다(이미 보냄 · 실패는 세지 않음)", async () => {
    const now = new Date("2026-12-11T03:00:00Z");
    expect((await runAttendanceReminders(fakeService([session]), { now })).abnormalAlerts).toBe(1);
    state.adminResult = { created: 0, failed: false };
    expect((await runAttendanceReminders(fakeService([session]), { now })).abnormalAlerts).toBe(0);
  });
});

// A1 — 모바일 근태 화면의 「퇴근 찍으세요」 안내도 크론과 같은 판정 하나(회사 시간대 · 회사 기준 시각).
describe("readMissingClockOutClock — 화면 · 크론 공용 판정", () => {
  const now = new Date("2026-12-10T23:45:00Z"); // 뉴욕 18:45 · 도쿄 08:45(다음 날)

  it("오늘 = 근태 운영일(지금 도쿄) · 기준 시각(기본 18:30)은 회사 시간대로", async () => {
    expect(await readMissingClockOutClock({} as never, "org-ny", now)).toEqual({ today: "2026-12-11", pastReference: true, referenceTime: "18:30" });
    expect(await readMissingClockOutClock({} as never, "org-tokyo", now)).toEqual({ today: "2026-12-11", pastReference: false, referenceTime: "18:30" });
  });

  it("회사 기준 시각이 있으면 그것으로", async () => {
    state.ref.set("org-ny", 20 * 60);
    expect((await readMissingClockOutClock({} as never, "org-ny", now)).pastReference).toBe(false);
    state.ref.set("org-tokyo", 8 * 60);
    expect((await readMissingClockOutClock({} as never, "org-tokyo", now)).pastReference).toBe(true);
  });

  it("안내 문구에 넣을 시각(referenceTime)은 판정과 같은 회사 기준 시각 — 09:00 이면 「09:00」", async () => {
    state.ref.set("org-tokyo", 9 * 60);
    expect((await readMissingClockOutClock({} as never, "org-tokyo", now)).referenceTime).toBe("09:00");
  });

  it("시간대를 못 읽으면 던진다(화면은 안내를 안 띄움)", async () => {
    await expect(readMissingClockOutClock({} as never, "org-broken", now)).rejects.toThrow();
  });
});
