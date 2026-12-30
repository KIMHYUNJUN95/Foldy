// 앱 근태 API(`/api/app/v1/attendance` · punches · breaks · reminder) — docs/planning/23a-rn-r2-design.md §7-22
//
// 토큰 → 세션 조립은 진짜 코드다(가짜는 인증 서버 · 잠금 표 · DB). 읽기는 웹 근태 화면이 부르는 함수들과 같은 값인지, 쓰기는 `basis` 로
// 두 번 저장하지 않는지를 본다. 거절 이유마다 저장 내용이 웹과 같은지는 `attendance-punch-parity.test.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

type Row = Record<string, unknown>;
type Failure = { code: string; message: string };
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  banned: new Set<string>(),
  lock: "clear" as "clear" | "locked" | "unknown",
  identities: new Map<string, unknown>(),
  service: null as unknown,
  activity: [] as Record<string, unknown>[],
  punches: [] as Record<string, unknown>[],
  cookieWrites: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: <T>(fn: T) => fn }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getClaims: async (token: string) => {
        if (token === "head.expired.sign") throw new Error("JWT has expired");
        const found = state.tokens.get(token);
        return found
          ? { data: { claims: { ...found, role: "authenticated" } }, error: null }
          : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
      },
      getUser: async (token: string) => {
        const found = state.tokens.get(token);
        if (!found) return { data: { user: null }, error: { status: 401, message: "bad" } };
        if (state.banned.has(found.sub)) return { data: { user: null }, error: { status: 403, code: "user_banned", message: "banned" } };
        return { data: { user: { id: found.sub, email: found.email } }, error: null };
      },
    },
  }),
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://x.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => state.lock }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => void (state.cookieWrites += 1), delete: () => void (state.cookieWrites += 1) }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.service }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));
vi.mock("@/lib/activity-log", async (orig) => ({
  ...(await orig<typeof import("@/lib/activity-log")>()),
  logActivityAfterResponse: async (input: Record<string, unknown>) => void state.activity.push(input),
}));
vi.mock("@/lib/notifications/sources/attendance-punch", () => ({ scheduleAttendancePunch: (input: Record<string, unknown>) => void state.punches.push(input) }));

import { POST as breaksRoute } from "@/app/api/app/v1/attendance/breaks/route";
import { POST as punchesRoute } from "@/app/api/app/v1/attendance/punches/route";
import { PUT as reminderRoute } from "@/app/api/app/v1/attendance/reminder/route";
import { GET as attendanceRoute } from "@/app/api/app/v1/attendance/route";
import type { AppAttendancePunchRequest, AppAttendanceSuccess } from "@/lib/app-api/contract/attendance";
import { loadMobileClockInGate } from "@/lib/attendance-first-start-server";
import { getAbandonedSessions, getCurrentOpenSession, shouldShowOpenSessionReminder } from "@/lib/attendance-sessions";
import { formatTokyoDateTitle } from "@/lib/home-date-title";
import type { Locale } from "@/lib/i18n";
import { residenceCardNotice } from "@/lib/staff-documents/expiry";
import { loadOwnResidenceCardDaysLeft } from "@/lib/staff-documents/server";
import { loadOwnWeeklyLimit } from "@/lib/staff-documents/weekly-limit-server";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ORG_EMPTY = "33333333-3333-4333-8333-333333333333";
const PEOPLE = { aki: uuid(1), beth: uuid(2), empty: uuid(3), operator: uuid(4) } as const;
type Person = keyof typeof PEOPLE;
const DAY = "2026-12-17";
const YESTERDAY = "2026-12-16";
const at = (hms: string, day = DAY) => new Date(`${day}T${hms}+09:00`).toISOString();
const clockTo = (hms: string, day = DAY) => vi.setSystemTime(new Date(at(hms, day)));

let tables: Record<string, Row[]>;
let failRead: Set<string>;
/** 이 표를 읽은 바로 뒤 한 번 — 처리 도중 다른 요청이 끝난 것을 흉내 낸다. */
let afterRead: { table: string; run: () => void } | null;
let nextId: number;

function client() {
  const fake = createFakeSupabase(tables).client;
  const failed = (error: Failure): unknown => {
    const query: unknown = new Proxy({}, {
      get: (_t, key) => (key === "then" ? (resolve: (v: unknown) => unknown) => Promise.resolve(resolve({ data: null, error })) : () => query),
    });
    return query;
  };
  return {
    from: (table: string) => {
      const query = fake.from(table);
      return {
        select: (...args: [string?, { count?: string; head?: boolean }?]) => {
          if (failRead.has(table)) return failed({ code: "57014", message: "secret detail" });
          const reading = query.select(...args);
          if (afterRead?.table !== table) return reading;
          const { run } = afterRead;
          afterRead = null;
          const then = reading.then.bind(reading);
          reading.then = ((resolve: never, reject: never) =>
            then((value) => {
              run();
              return value;
            }).then(resolve, reject)) as typeof reading.then;
          return reading;
        },
        // 진짜 DB 처럼 — 열린 근무는 회사와 상관없이 사람당 하나, 열린 휴게는 근무당 하나. 부를 때가 아니라 **실행될 때** 본다(동시 요청).
        insert: (row: Row) => {
          const writing = query.insert({ id: uuid((nextId += 1)), ...row });
          const taken = () =>
            table === "attendance_sessions"
              ? tables[table].some((r) => r.user_id === row.user_id && r.status === "open")
              : table === "attendance_breaks" && tables[table].some((r) => r.session_id === row.session_id && !r.ended_at);
          const then = writing.then.bind(writing);
          writing.then = ((resolve: (v: unknown) => unknown, reject: never) =>
            taken()
              ? Promise.resolve(resolve({ data: null, error: { code: "23505", message: "duplicate" } }))
              : then(resolve, reject)) as typeof writing.then;
          return writing;
        },
        update: (row: Row) => query.update(row),
        upsert: (row: Row, options: { onConflict?: string }) => query.upsert(row, options),
      };
    },
  };
}

const work = (n: number, over: Row = {}): Row => ({
  id: uuid(n), organization_id: ORG_A, user_id: PEOPLE.aki, status: "open", operating_date: DAY, clock_in_at: at("09:00:00"), clock_in_site_id: uuid(61), clock_in_method: "gps_qr",
  clock_out_at: null, clock_out_site_id: null, invalidated_at: null, review_state: "normal", created_at: at("09:00:00"), ...over,
});
const done = (n: number, day = YESTERDAY, over: Row = {}): Row =>
  work(n, { status: "completed", operating_date: day, clock_in_at: at("09:00:00", day), clock_out_at: at("18:00:00", day), clock_out_site_id: uuid(61), clock_out_method: "gps_qr", created_at: at("09:00:00", day), ...over });
const site = (id: string, organization_id: string, name: string): Row => ({ allowed_radius_meters: 50, id, is_active: true, latitude: 35, longitude: 139, name, organization_id, properties: null });
const card = (over: Row = {}): Row => ({ id: uuid(71), organization_id: ORG_A, user_id: PEOPLE.aki, is_current: true, kind: "residence_card", expires_on: "2027-01-05", extra_activity: "weekly_28h", status: "confirmed", ...over });
const early = (): Row => ({ organization_id: ORG_A, early_clock_in_block_enabled: true, early_clock_in_open_minutes: 1, late_grace_minutes: 0 });
const org = (id: string): Row => ({ id, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" });

function person(name: Person, orgs: string[], locale: Locale = "ko") {
  state.identities.set(PEOPLE[name], {
    profile: {
      id: PEOPLE[name], name, birth_date: null, gender: null, phone_number: "", preferred_language: locale, last_used_organization_id: null, bottom_nav_tabs: null,
      can_generate_report: false, nationality: "KR", name_ko: "", name_ja: "", name_en: "", name_katakana: "",
    },
    platformAdminRole: name === "operator" ? "admin" : null,
    memberships: orgs.map((id) => ({
      organization_id: id, tier: "staff", status: "active", joined_at: "2026-01-01T00:00:00Z", organizations: { id, name: "회사", status: "active" }, teams: null,
    })),
  });
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clockTo("10:00:00");
  failRead = new Set();
  afterRead = null;
  nextId = 500;
  tables = Object.fromEntries(
    ["attendance_attempt_logs", "attendance_breaks", "attendance_correction_requests", "attendance_month_snapshots", "attendance_open_session_reminders", "attendance_org_settings",
      "attendance_pay_allowances", "attendance_sessions", "buildings", "cleaning_assignments", "cleaning_shift_applications", "cleaning_staff_profiles", "employment_type_history",
      "hourly_rate_history", "memberships", "notification_org_settings", "staff_id_documents", "teams", "work_conditions"].map((name) => [name, []]),
  );
  tables.organizations = [org(ORG_A), org(ORG_B), org(ORG_EMPTY)];
  tables.attendance_sites = [site(uuid(61), ORG_A, "본사"), site(uuid(62), ORG_A, "별관"), site(uuid(63), ORG_B, "다른 회사")];
  tables.attendance_qr_tokens = [
    { id: uuid(81), is_active: true, organization_id: ORG_A, site_id: uuid(61), token: "qr-main" },
    { id: uuid(82), is_active: true, organization_id: ORG_A, site_id: uuid(62), token: "qr-annex" },
    { id: uuid(83), is_active: true, organization_id: ORG_B, site_id: uuid(63), token: "qr-b" },
  ];
  state.service = client();
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [`head.${name}.sign`, { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.banned.clear();
  state.lock = "clear";
  state.activity.length = 0;
  state.punches.length = 0;
  state.cookieWrites = 0;
  person("aki", [ORG_A]);
  person("beth", [ORG_B]);
  person("empty", [ORG_EMPTY]);
  person("operator", []);
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(state.cookieWrites).toBe(0);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Who = Person | "expired" | "nobody" | null;
async function call(route: (request: Request) => Promise<Response>, who: Who, method = "GET", body?: unknown) {
  const response = await route(
    new Request("https://app.test/api/app/v1/attendance", {
      method,
      headers: { ...(who ? { authorization: `Bearer head.${who}.sign` } : {}), "x-foldy-client": "ios/1.0.1", "user-agent": "FoldyStaff/5" },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  return { status: response.status, body: (await response.json()) as Row & { punch?: Row; break?: Row; reminder?: Row } };
}
const HERE = { latitude: 35, longitude: 139, accuracy: 5 };
const punchBody = (mode: "in" | "out", basis: string | null, over: Row = {}) => ({ mode, token: "qr-main", location: HERE, gpsError: null, basis, ...over }) as AppAttendancePunchRequest;
const punch = async (mode: "in" | "out", basis: string | null, over: Row = {}, who: Who = "aki") => {
  const { status, body } = await call(punchesRoute, who, "POST", punchBody(mode, basis, over));
  expect(status).toBe(200);
  return body.punch!;
};
const load = async (who: Person = "aki") => {
  const { status, body } = await call(attendanceRoute, who);
  expect(status).toBe(200);
  return body as unknown as AppAttendanceSuccess;
};
const rest = (n: number, ended_at: string | null): Row => ({ id: uuid(n), organization_id: ORG_A, session_id: uuid(11), started_at: at("09:15:00"), ended_at });
const pause = async (action: "start" | "end", breakCount: number, sessionId = uuid(11)) => (await call(breaksRoute, "aki", "POST", { action, sessionId, breakCount })).body.break!;
const sessions = () => tables.attendance_sessions;
const attempts = () => tables.attendance_attempt_logs.map((row) => [row.action_type, row.success, row.failure_reason]);
const sideEffects = () => [state.activity.length, state.punches.length];

describe("들어올 수 있는 사람", () => {
  const routes = [
    ["GET", attendanceRoute, undefined],
    ["POST punches", punchesRoute, punchBody("in", null)],
    ["POST breaks", breaksRoute, { action: "start", sessionId: uuid(10), breakCount: 0 }],
    ["PUT reminder", reminderRoute, { response: "still_working" }],
  ] as const;
  it.each(routes)("%s — 토큰 없음 · 모르는 · 끝난 토큰은 401, 회사 없는 운영자는 403", async (name, route, body) => {
    const method = name.split(" ")[0];
    for (const who of [null, "nobody", "expired"] as const) expect(await call(route, who, method, body)).toEqual({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
    expect(await call(route, "operator", method, body)).toEqual({ status: 403, body: { ok: false, errorKey: "operator_only" } });
    expect(tables.attendance_attempt_logs).toEqual([]);
  });

  it.each(routes.slice(1))("%s — 정지 · 잠긴 계정은 403, 잠금을 못 확인하면 503, 아무것도 남지 않는다", async (name, route, body) => {
    const method = name.split(" ")[0];
    sessions().push(work(10));
    const before = structuredClone(tables);
    state.banned.add(PEOPLE.aki);
    expect(await call(route, "aki", method, body)).toEqual({ status: 403, body: { ok: false, errorKey: "disabled" } });
    state.banned.clear();
    state.lock = "locked";
    expect(await call(route, "aki", method, body)).toEqual({ status: 403, body: { ok: false, errorKey: "locked" } });
    state.lock = "unknown";
    expect(await call(route, "aki", method, body)).toEqual({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(tables).toEqual(before);
  });
});

describe("GET — 웹 화면과 같은 값", () => {
  it("빈 회사 첫날 — 모두 empty(오류 없음)", async () => {
    const body = await load("empty");
    const { ok, serverNow, today, todayLabel, ...sections } = body;
    expect({ ok, serverNow, today, todayLabel }).toEqual({ ok: true, serverNow: at("10:00:00"), today: DAY, todayLabel: formatTokyoDateTitle("ko", new Date()) });
    expect(Object.keys(sections).sort()).toEqual(["abandoned", "clock", "gate", "idCard", "lastSession", "lastSessionId", "month", "reminder", "weekly"]);
    for (const section of Object.values(sections)) expect(section).toEqual({ status: "empty" });
    expect(errorLog).not.toHaveBeenCalled();
  });

  /** 이번 달 근무가 충분하고 재류카드 · 지난 근무 · 휴게가 모두 있는 사람. */
  function busyMonth() {
    for (const [index, day] of ["2026-12-11", "2026-12-12", "2026-12-14", "2026-12-15"].entries()) sessions().push(done(20 + index, day));
    sessions().push(work(30, { operating_date: YESTERDAY, status: "abandoned", clock_in_at: at("09:00:00", YESTERDAY), created_at: at("09:00:00", YESTERDAY) }), work(31));
    tables.attendance_breaks.push(
      { id: uuid(41), organization_id: ORG_A, session_id: uuid(31), started_at: at("12:00:00"), ended_at: at("12:45:00") },
      { id: uuid(42), organization_id: ORG_A, session_id: uuid(31), started_at: at("15:05:00"), ended_at: null },
    );
    tables.staff_id_documents.push(card());
    tables.employment_type_history.push({ organization_id: ORG_A, user_id: PEOPLE.aki, employment_type: "hourly", effective_from: "2026-01-01", effective_to: null });
    tables.hourly_rate_history.push({ organization_id: ORG_A, user_id: PEOPLE.aki, hourly_rate: 1300, effective_from: "2026-01-01", effective_to: null });
    // 다른 회사 · 다른 사람 자료 — 하나도 섞이면 안 된다.
    sessions().push(work(35, { organization_id: ORG_B, status: "abandoned", operating_date: "2026-12-01" }), work(36, { user_id: PEOPLE.beth, organization_id: ORG_B }));
    tables.staff_id_documents.push(card({ id: uuid(72), user_id: PEOPLE.beth, organization_id: ORG_B, expires_on: "2026-12-01" }));
  }

  it.each(["ko", "ja", "en"] as const)("근무 중(휴게 중) · 안내가 모두 있는 날 — %s", async (locale) => {
    person("aki", [ORG_A], locale);
    busyMonth();
    clockTo("18:40:00");
    const body = await load();
    const open = (await getCurrentOpenSession(ORG_A, PEOPLE.aki, locale))!;
    expect(body.clock).toEqual({
      status: "ok",
      data: {
        state: "on_break", sessionId: open.id, clockInAt: open.clockInAt, clockInTimeLabel: open.clockInTimeLabel, siteName: open.siteName,
        openBreakStartedAt: at("15:05:00"), openBreakTimeLabel: "15:05", closedBreakSeconds: 2700, breakCount: 2,
      },
    });
    expect(body.todayLabel).toBe(formatTokyoDateTitle(locale, new Date()));
    expect(body.lastSessionId).toEqual({ status: "ok", data: uuid(31) });
    const reminderTime = await shouldShowOpenSessionReminder(ORG_A, PEOPLE.aki, DAY);
    expect(reminderTime).toBe("18:30");
    expect(body.reminder).toEqual({ status: "ok", data: { sessionId: uuid(31), timeLabel: reminderTime } });
    const abandoned = await getAbandonedSessions(ORG_A, PEOPLE.aki);
    expect(abandoned).toEqual([{ id: uuid(30), operatingDate: YESTERDAY }]);
    expect(body.abandoned).toEqual({ status: "ok", data: [{ sessionId: uuid(30), operatingDate: YESTERDAY }] });
    const weekly = await loadOwnWeeklyLimit(ORG_A, PEOPLE.aki);
    expect(weekly?.status).toBe("over");
    expect(body.weekly).toEqual({ status: "ok", data: weekly });
    const notice = residenceCardNotice(await loadOwnResidenceCardDaysLeft(ORG_A, PEOPLE.aki));
    expect(notice).toEqual({ kind: "expiring", days: 19 });
    expect(body.idCard).toEqual({ status: "ok", data: notice });
    // 9시간 × 4일 × 1,300 — 웹 식(`¥` + 일본식 쉼표) 그대로.
    expect(body.month).toEqual({ status: "ok", data: { hours: "36:00", pay: `\u00a5${(46_800).toLocaleString("ja-JP")}` } });
    expect(body.gate).toEqual({ status: "empty" });
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([
    ["completed", {}, { state: "completed", clockOutAt: at("18:00:00"), clockOutTimeLabel: "18:00" }],
    ["관리자가 무효로 함", { status: "invalid" }, { state: "invalid", clockOutAt: null, clockOutTimeLabel: null }],
    ["reopened", { status: "reopened" }, { state: "reopened", clockOutAt: null, clockOutTimeLabel: null }],
    ["넘어간 근무", { status: "abandoned", clock_out_at: null }, { state: "abandoned", clockOutAt: null, clockOutTimeLabel: null }],
    ["오늘 열린 근무", { status: "open", clock_out_at: null }, { state: "open", clockOutAt: null, clockOutTimeLabel: null }],
  ] as const)("마지막 근무의 상태 · 퇴근 시각 — %s", async (_name, over, expected) => {
    sessions().push(done(10, DAY, over));
    clockTo("18:30:00");
    expect((await load()).lastSession).toEqual({ status: "ok", data: { sessionId: uuid(10), dateLabel: "12월 17일", ...expected } });
  });

  it("어제 열린 채 남은 근무는 퇴근 미기록(abandoned)이다", async () => {
    sessions().push(work(10, { operating_date: YESTERDAY, clock_in_at: at("09:00:00", YESTERDAY), created_at: at("09:00:00", YESTERDAY) }));
    expect((await load()).lastSession).toEqual({ status: "ok", data: { sessionId: uuid(10), dateLabel: "12월 16일", state: "abandoned", clockOutAt: null, clockOutTimeLabel: null } });
  });

  it("재류카드 — 다시 요청 · 만료 · 없음이 웹과 같다", async () => {
    for (const over of [{ status: "returned" }, { expires_on: "2026-12-16" }, { expires_on: DAY }, { expires_on: null }, { expires_on: "2027-06-01" }]) {
      tables.staff_id_documents.splice(0, Infinity, card(over));
      const notice = residenceCardNotice(await loadOwnResidenceCardDaysLeft(ORG_A, PEOPLE.aki));
      expect((await load()).idCard).toEqual(notice ? { status: "ok", data: notice } : { status: "empty" });
    }
  });

  it.each([
    ["weekly_28h", "confirmed", true], ["weekly_28h", "pending", true], ["weekly_28h", "returned", false], ["none", "confirmed", false], [null, "confirmed", false],
  ])("주 28시간 대상 — 자격외활동 %s · 상태 %s 이면 안내 %s, 웹과 같다", async (extra_activity, status, shown) => {
    busyMonth();
    tables.staff_id_documents.splice(0, Infinity, card({ extra_activity, status }));
    const web = await loadOwnWeeklyLimit(ORG_A, PEOPLE.aki);
    expect(web !== null).toBe(shown);
    expect((await load()).weekly).toEqual(web ? { status: "ok", data: web } : { status: "empty" });
  });

  it("퇴근 안내 — 기준 시각 전 · 이미 답함이면 없다", async () => {
    sessions().push(work(31));
    clockTo("18:29:59");
    expect((await load()).reminder).toEqual({ status: "empty" });
    clockTo("18:30:00");
    expect((await load()).reminder.status).toBe("ok");
    tables.attendance_open_session_reminders.push({ id: uuid(90), organization_id: ORG_A, user_id: PEOPLE.aki, operating_date: DAY });
    expect((await load()).reminder).toEqual({ status: "empty" });
  });

  it("이른 출근 막기 — 출근 전에만, 웹과 같은 값 + 글자", async () => {
    tables.attendance_org_settings.push(early());
    clockTo("08:00:00");
    const gate = await loadMobileClockInGate(state.service as never, ORG_A, PEOPLE.aki, new Date());
    expect(gate).not.toBeNull();
    expect((await load()).gate).toEqual({ status: "ok", data: { ...gate, startLabel: "09:00", opensAtLabel: "08:59" } });
    sessions().push(work(31));
    expect((await load()).gate).toEqual({ status: "empty" });
  });

  it("월급제는 급여 칸이 없다 · 마감된 달은 마감 금액", async () => {
    busyMonth();
    tables.attendance_month_snapshots.push({ id: uuid(91), organization_id: ORG_A, user_id: PEOPLE.aki, target_month: "2026-12-01", status: "finalized", gross_amount: 12_345, total_paid_minutes: 600, finalized_at: at("09:00:00") });
    expect((await load()).month).toMatchObject({ status: "ok", data: { pay: `\u00a512,345` } });
    tables.attendance_month_snapshots.length = 0;
    tables.employment_type_history[0].employment_type = "salaried";
    tables.hourly_rate_history.length = 0;
    expect((await load()).month).toEqual({ status: "empty" });
  });

  it.each([
    ["attendance_breaks", ["clock", "month", "reminder", "weekly"]],
    ["attendance_sessions", ["abandoned", "clock", "lastSession", "lastSessionId", "month", "reminder", "weekly"]],
    ["staff_id_documents", ["idCard", "weekly"]],
    ["hourly_rate_history", ["month"]],
    ["organizations", ["reminder"]],
    ["attendance_open_session_reminders", ["reminder"]],
    ["attendance_org_settings", ["gate"]],
  ])("%s 를 못 읽으면 그 구역만 error — 없음으로 보이지 않는다", async (table, broken) => {
    busyMonth();
    clockTo("18:40:00");
    failRead.add(table);
    const body = await load();
    const errors = Object.entries(body).flatMap(([key, value]) => ((value as { status?: string }).status === "error" ? [key] : []));
    expect(errors.sort()).toEqual(broken);
    // 기록에 급여 숫자 · DB 오류 글이 없다.
    const logged = errorLog.mock.calls.filter((args: unknown[]) => String(args[0]).startsWith("[app-api]"));
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toMatch(/secret detail|46[,.]?800|1300/);
  });

  it("켜진 회사에서 기준을 못 읽으면 「꺼짐」이 아니라 error", async () => {
    tables.attendance_org_settings.push(early());
    failRead.add("cleaning_shift_applications");
    expect((await load()).gate).toEqual({ status: "error" });
  });
});

describe("쓰기 입력", () => {
  const bad: [string, unknown][] = [
    ["몸통 없음", undefined], ["JSON 아님", "{"], ["배열", []],
    ["basis 없음", { ...punchBody("in", null), basis: undefined }], ["basis 모양", punchBody("in", "s1")], ["basis 숫자", { ...punchBody("in", null), basis: 1 }],
    ["퇴근인데 basis null", punchBody("out", null)], ["mode", { ...punchBody("in", null), mode: "IN" }],
    ["token 빈 글자", punchBody("in", null, { token: " " })], ["token 김", punchBody("in", null, { token: "x".repeat(513) })], ["token 없음", { ...punchBody("in", null), token: undefined }],
    ["위도", punchBody("in", null, { location: { ...HERE, latitude: 90.1 } })], ["경도", punchBody("in", null, { location: { ...HERE, longitude: -181 } })],
    ["오차 음수", punchBody("in", null, { location: { ...HERE, accuracy: -1 } })], ["좌표 글자", punchBody("in", null, { location: { ...HERE, latitude: "35" } })],
    ["무한대", JSON.stringify(punchBody("in", null)).replace('"latitude":35', '"latitude":1e999')],
    ["위치도 까닭도 없음", punchBody("in", null, { location: null })], ["위치와 까닭이 같이", punchBody("in", null, { gpsError: "denied" })], ["모르는 까닭", punchBody("in", null, { location: null, gpsError: "timeout" })],
  ];
  it.each(bad)("찍기 — %s → 400, 시도 기록도 없다", async (_name, body) => {
    expect(await call(punchesRoute, "aki", "POST", body)).toEqual({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect([sessions(), tables.attendance_attempt_logs]).toEqual([[], []]);
  });

  it("휴게 · 안내 답 — 모양이 틀리면 400", async () => {
    sessions().push(work(10));
    for (const body of [{}, { action: "start", breakCount: 0 }, { action: "stop", sessionId: uuid(10), breakCount: 0 }, { action: "start", sessionId: "s", breakCount: 0 }, { action: "start", sessionId: uuid(10) }, ...[-1, 0.5, "0", null].map((breakCount) => ({ action: "start", sessionId: uuid(10), breakCount }))]) expect((await call(breaksRoute, "aki", "POST", body)).status).toBe(400);
    for (const body of [{}, { response: "yes" }, null]) expect((await call(reminderRoute, "aki", "PUT", body)).status).toBe(400);
    expect([tables.attendance_breaks, tables.attendance_open_session_reminders]).toEqual([[], []]);
  });

  it("요청에 넣은 시각 · 회사 · 사람 · 기기는 쓰지 않는다", async () => {
    await punch("in", null, { organizationId: ORG_B, userId: PEOPLE.beth, clockInAt: at("06:00:00"), at: at("06:00:00"), userAgent: "가짜" });
    expect(sessions()).toHaveLength(1);
    expect(sessions()[0]).toMatchObject({ organization_id: ORG_A, user_id: PEOPLE.aki, clock_in_at: at("10:00:00"), clock_in_device_info: { userAgent: "Foldy ios/1.0.1 FoldyStaff/5" } });
    expect(state.activity[0]).toMatchObject({ organizationId: ORG_A, actorUserId: PEOPLE.aki, metadata: { trusted_device: false } });
  });

  it("기록(console)에 위치 · QR 이 남지 않는다", async () => {
    failRead.add("attendance_sessions");
    await punch("in", null);
    expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/qr-main|139/);
  });
});

describe("두 회사", () => {
  it("다른 회사의 QR 로 찍을 수 없고, 다른 사람 · 다른 회사 근무를 basis 로 넣어도 내 것으로 답하지 않는다", async () => {
    expect(await punch("in", null, { token: "qr-b" })).toEqual({ kind: "refused", reason: "qr" });
    sessions().push(done(50, YESTERDAY, { organization_id: ORG_B, user_id: PEOPLE.beth }), done(51, YESTERDAY, { organization_id: ORG_B }));
    for (const id of [uuid(50), uuid(51)]) {
      expect(await punch("out", id)).toEqual({ kind: "refused", reason: "no_session", siteName: "본사" });
      expect(await punch("in", id)).toEqual({ kind: "refused", reason: "state_changed" });
    }
    expect((await load()).lastSessionId).toEqual({ status: "empty" });
  });

  it("다른 회사에서 근무 중이면 출근은 「이미 근무 중」 — 그 회사의 시각 · 장소를 알려 주지 않는다", async () => {
    sessions().push(work(52, { organization_id: ORG_B, clock_in_site_id: uuid(63) }));
    expect(await punch("in", null)).toEqual({ kind: "refused", reason: "open_session", siteName: "본사" });
    expect(sideEffects()).toEqual([0, 0]);
  });
});

describe("basis — 두 번 저장하지 않는다", () => {
  it("출근 응답을 못 받고 다시 누름 → 처음 시각 · 장소로 already_recorded, 알림 · 활동 로그는 한 번", async () => {
    const first = await punch("in", null);
    expect(first).toEqual({ kind: "recorded", mode: "in", at: at("10:00:00"), timeLabel: "10:00", siteName: "본사", firstEver: true, dateLabel: "12월 17일 목요일" });
    clockTo("10:07:00");
    // 다른 현장에서 다시 찍어도 기록된 곳을 말한다.
    expect(await punch("in", null, { token: "qr-annex" })).toEqual({ kind: "already_recorded", mode: "in", at: at("10:00:00"), timeLabel: "10:00", siteName: "본사", dateLabel: "12월 17일 목요일" });
    expect(sessions()).toHaveLength(1);
    expect(sideEffects()).toEqual([1, 1]);
    expect(attempts()).toEqual([["clock_in", true, null], ["clock_in", false, "open_session_exists"]]);
  });

  it("휴게 중에 늦게 온 출근도 already_recorded", async () => {
    await punch("in", null);
    tables.attendance_breaks.push({ id: uuid(40), organization_id: ORG_A, session_id: sessions()[0].id, started_at: at("10:01:00"), ended_at: null });
    expect(await punch("in", null)).toMatchObject({ kind: "already_recorded" });
  });

  it("앱도 아는 근무가 열려 있으면 그냥 「이미 근무 중」", async () => {
    sessions().push(work(10));
    expect(await punch("in", uuid(10))).toEqual({ kind: "refused", reason: "open_session", siteName: "본사" });
  });

  it("퇴근까지 마친 뒤 늦게 온 옛 출근 → state_changed, 두 번째 근무를 만들지 않는다", async () => {
    await punch("in", null);
    const id = sessions()[0].id as string;
    clockTo("18:00:00");
    expect(await punch("out", id)).toMatchObject({ kind: "recorded", mode: "out" });
    clockTo("18:01:00");
    expect(await punch("in", null)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(sessions()).toHaveLength(1);
    expect(sideEffects()).toEqual([2, 2]);
    // 다시 읽은 새 basis 로는 같은 날 두 번째 근무를 시작할 수 있다.
    expect(await punch("in", id)).toMatchObject({ kind: "recorded", mode: "in", firstEver: false });
  });

  it("지난 근무를 넘긴 출근 — 다시 보내도 한 번, 넘긴 근무는 그대로", async () => {
    sessions().push(work(10, { operating_date: YESTERDAY, clock_in_at: at("09:00:00", YESTERDAY), created_at: at("09:00:00", YESTERDAY) }));
    expect((await load()).lastSessionId).toEqual({ status: "ok", data: uuid(10) });
    expect(await punch("in", uuid(10))).toMatchObject({ kind: "recorded" });
    const abandoned = structuredClone(sessions()[0]);
    expect(abandoned).toMatchObject({ status: "abandoned", clock_out_at: null });
    clockTo("10:03:00");
    expect(await punch("in", uuid(10))).toMatchObject({ kind: "already_recorded", at: at("10:00:00") });
    expect(sessions()).toHaveLength(2);
    expect(sessions()[0]).toEqual(abandoned);
  });

  it("basis 가 틀린 출근은 지난 근무를 넘기지도 않는다", async () => {
    sessions().push(work(10, { operating_date: YESTERDAY, created_at: at("09:00:00", YESTERDAY) }));
    expect(await punch("in", null)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(sessions()[0].status).toBe("open");
  });

  it("어젯밤 보낸 출근이 자정을 넘겨 다시 와도 새 근무를 만들지 않는다", async () => {
    clockTo("23:59:00", YESTERDAY);
    await punch("in", null);
    clockTo("00:01:00");
    expect(await punch("in", null)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(sessions()).toHaveLength(1);
  });

  it("두 기기에서 동시에 출근 → 하나만 저장, 하나는 그 기록", async () => {
    const results = await Promise.all([punch("in", null), punch("in", null)]);
    expect(results.map((r) => r.kind).sort()).toEqual(["already_recorded", "recorded"]);
    expect(new Set(results.map((r) => r.at)).size).toBe(1);
    expect(sessions()).toHaveLength(1);
    expect(sideEffects()).toEqual([1, 1]);
  });

  it("판정하는 사이 다른 기기가 출근 · 퇴근을 모두 마침 → 저장 직전 확인이 막는다", async () => {
    afterRead = { table: "attendance_month_snapshots", run: () => void sessions().push(done(77, DAY, { created_at: at("09:59:59") })) };
    expect(await punch("in", null)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(sessions()).toHaveLength(1);
  });

  it("퇴근을 다시 보냄 → 실제 퇴근 시각 · 장소, 다시 저장하지 않는다", async () => {
    sessions().push(work(10));
    clockTo("18:00:00");
    expect(await punch("out", uuid(10))).toMatchObject({ kind: "recorded", timeLabel: "18:00" });
    clockTo("18:09:00");
    expect(await punch("out", uuid(10), { token: "qr-annex" })).toEqual({ kind: "already_recorded", mode: "out", at: at("18:00:00"), timeLabel: "18:00", siteName: "본사", dateLabel: "12월 17일 목요일" });
    expect(sessions()[0].clock_out_at).toBe(at("18:00:00"));
    expect(sideEffects()).toEqual([1, 1]);
  });

  it("두 기기에서 동시에 퇴근 → 하나만 저장, 하나는 그 기록", async () => {
    sessions().push(work(10));
    const results = await Promise.all([punch("out", uuid(10)), punch("out", uuid(10))]);
    expect(results.map((r) => r.kind).sort()).toEqual(["already_recorded", "recorded"]);
    expect(sideEffects()).toEqual([1, 1]);
  });

  it("퇴근한 뒤 새 근무를 시작했는데 옛 퇴근이 늦게 옴 → 「퇴근 완료」가 아니라 state_changed, 새 근무를 닫지 않는다", async () => {
    sessions().push(done(10, DAY, { clock_out_at: at("09:20:00") }), work(11, { clock_in_at: at("09:30:00"), created_at: at("09:30:00") }));
    for (const status of ["completed", "invalid", "abandoned"]) {
      sessions()[0].status = status;
      expect(await punch("out", uuid(10)), status).toEqual({ kind: "refused", reason: "state_changed" });
    }
    expect(sessions()[1]).toMatchObject({ status: "open", clock_out_at: null });
    expect(sideEffects()).toEqual([0, 0]);
  });

  it("어제 화면이 남은 채 출근을 잊고 퇴근 → 어제 시각으로 「퇴근 완료」라 하지 않는다", async () => {
    sessions().push(done(10, YESTERDAY));
    expect(await punch("out", uuid(10))).toEqual({ kind: "refused", reason: "state_changed" });
  });

  it("자정을 넘긴 퇴근 재전송도 state_changed", async () => {
    sessions().push(work(10));
    clockTo("23:59:00");
    expect(await punch("out", uuid(10))).toMatchObject({ kind: "recorded" });
    clockTo("00:01:00", "2026-12-18");
    expect(await punch("out", uuid(10))).toEqual({ kind: "refused", reason: "state_changed" });
  });

  it.each([null, "manual"])("관리자가 닫은 근무(clock_out_method %s) → 관리자 시각으로 「퇴근 완료」라 하지 않는다", async (method) => {
    sessions().push(done(10, DAY, { clock_out_method: method, clock_out_at: at("09:50:00") }));
    expect(await punch("out", uuid(10))).toEqual({ kind: "refused", reason: "state_changed" });
  });

  it("관리자가 만든 열린 근무 → 늦은 출근에 「출근 완료」라 하지 않는다", async () => {
    sessions().push(work(10, { clock_in_method: "manual", manual_created: true }));
    expect(await punch("in", null)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(sessions()).toHaveLength(1);
  });

  it("퇴근 저장 순간 다른 기기가 퇴근하고 새로 출근까지 마침 → state_changed", async () => {
    sessions().push(work(10));
    afterRead = {
      table: "attendance_breaks",
      run: () => {
        Object.assign(sessions()[0], done(10, DAY, { clock_out_at: at("09:59:00") }));
        sessions().push(work(11, { created_at: at("09:59:30") }));
      },
    };
    expect(await punch("out", uuid(10))).toEqual({ kind: "refused", reason: "state_changed" });
    expect(sessions()[1].status).toBe("open");
  });

  it("넘어간(abandoned) 근무의 퇴근 → stale_session, 정정할 근무와 날짜", async () => {
    sessions().push(work(10, { operating_date: YESTERDAY, status: "abandoned" }));
    expect(await punch("out", uuid(10))).toEqual({
      kind: "refused", reason: "stale_session", siteName: "본사", staleSession: { id: uuid(10), operatingDate: YESTERDAY, dateLabel: "12월 16일" },
    });
  });

  it("지난 근무의 퇴근 → 정정 안내에 필요한 값", async () => {
    sessions().push(work(10, { operating_date: YESTERDAY }));
    expect(await punch("out", uuid(10))).toEqual({
      kind: "refused", reason: "stale_session", siteName: "본사", staleSession: { id: uuid(10), operatingDate: YESTERDAY, dateLabel: "12월 16일" },
    });
  });

  it("basis 를 확인할 근무를 못 읽으면 저장하지 않고 error", async () => {
    failRead.add("attendance_sessions");
    expect(await punch("in", null)).toMatchObject({ kind: "refused", reason: "error" });
    expect(sessions()).toEqual([]);
  });

  it("휴게 — 보던 근무가 아니면 state_changed, 새 근무에 붙이지 않는다", async () => {
    sessions().push(done(10, DAY), work(11));
    for (const action of ["start", "end"] as const) expect(await pause(action, 0, uuid(10))).toEqual({ kind: "refused", reason: "state_changed" });
    expect(tables.attendance_breaks).toEqual([]);
  });

  it("휴게 시작 · 끝을 다시 보냄 → already_recorded, 한 줄 · 활동 로그도 한 번씩", async () => {
    sessions().push(work(11));
    expect(await pause("start", 0)).toEqual({ kind: "recorded", action: "start" });
    clockTo("10:05:00");
    expect(await pause("start", 0)).toEqual({ kind: "already_recorded", action: "start" });
    expect((await load()).clock).toMatchObject({ data: { breakCount: 1, state: "on_break" } });
    expect(await pause("end", 1)).toEqual({ kind: "recorded", action: "end" });
    clockTo("10:09:00");
    expect(await pause("end", 1)).toEqual({ kind: "already_recorded", action: "end" });
    expect(tables.attendance_breaks).toHaveLength(1);
    expect(tables.attendance_breaks[0]).toMatchObject({ started_at: at("10:00:00"), ended_at: at("10:05:00") });
    expect(state.activity).toHaveLength(2);
  });

  it("휴게를 마친 뒤 늦게 온 옛 시작 → 새 휴게를 열지 않는다", async () => {
    sessions().push(work(11));
    tables.attendance_breaks.push(rest(40, at("09:30:00")));
    expect(await pause("start", 0)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(tables.attendance_breaks).toHaveLength(1);
  });

  it("다음 휴게 중에 늦게 온 옛 끝 → 새 휴게를 닫지 않는다", async () => {
    sessions().push(work(11));
    tables.attendance_breaks.push(rest(40, at("09:30:00")), rest(41, null));
    expect(await pause("end", 1)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(tables.attendance_breaks[1].ended_at).toBeNull();
  });

  it("끝을 처리하는 사이 그 휴게가 끝나고 새 휴게가 시작됨 → 새 휴게를 닫지 않는다", async () => {
    sessions().push(work(11));
    tables.attendance_breaks.push(rest(40, null));
    afterRead = {
      table: "attendance_breaks",
      run: () => {
        tables.attendance_breaks[0].ended_at = at("09:59:58");
        tables.attendance_breaks.push(rest(41, null));
      },
    };
    expect(await pause("end", 1)).toEqual({ kind: "refused", reason: "state_changed" });
    expect(tables.attendance_breaks[1].ended_at).toBeNull();
  });

  it("앱이 본 그대로인데 할 수 없는 휴게 — 이미 휴게 중 · 열린 휴게 없음", async () => {
    sessions().push(work(11));
    expect(await pause("end", 0)).toEqual({ kind: "refused", reason: "no_open_break" });
    tables.attendance_breaks.push(rest(40, null));
    expect(await pause("start", 1)).toEqual({ kind: "refused", reason: "already_on_break" });
  });

  it.each(["start", "end"] as const)("두 기기에서 동시에 휴게 %s → 하나는 recorded, 하나는 already_recorded", async (action) => {
    sessions().push(work(11));
    if (action === "end") tables.attendance_breaks.push(rest(40, null));
    const count = action === "end" ? 1 : 0;
    const results = await Promise.all([pause(action, count), pause(action, count)]);
    expect(results.map((r) => r.kind).sort()).toEqual(["already_recorded", "recorded"]);
    expect(tables.attendance_breaks).toHaveLength(1);
    expect(state.activity).toHaveLength(1);
  });

  it("휴게 수를 못 읽으면 저장하지 않고 error", async () => {
    sessions().push(work(11));
    failRead.add("attendance_breaks");
    for (const action of ["start", "end"] as const) expect(await pause(action, 0)).toEqual({ kind: "refused", reason: "error" });
    expect(tables.attendance_breaks).toEqual([]);
  });

  it("퇴근 안내 답 — 다시 보내도 하루 한 줄", async () => {
    sessions().push(work(10));
    for (const response of ["still_working", "left_work"]) {
      expect((await call(reminderRoute, "aki", "PUT", { response })).body.reminder).toEqual({ kind: "recorded", sessionId: uuid(10) });
    }
    expect(tables.attendance_open_session_reminders).toHaveLength(1);
    expect(tables.attendance_open_session_reminders[0].response).toBe("left_work");
    expect(sessions()[0].status).toBe("open");
  });
});
