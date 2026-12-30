// 근태 찍기 — 웹 액션과 앱 API 가 같은 것을 남기는지(docs/planning/23a §7-22).
//
// 같은 처음 상태 · 같은 입력을 웹 서버 액션과 `/api/app/v1/attendance/…` 에 넣고 **저장된 표 전체 · 활동 로그 · 알림 호출 · 답**을 비교한다.
// 허용되는 차이는 기기 글자(`device_info.userAgent`) 하나 — 웹은 브라우저가 보낸 값, 앱은 서버가 받은 머리말.
// 세션 만들기(쿠키 · 토큰)는 여기서 가짜다. 진짜 토큰 길은 `app-api-attendance.test.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

type Row = Record<string, unknown>;
type Failure = { code: string; message: string };
const state = vi.hoisted(() => ({
  service: null as unknown,
  activity: [] as unknown[],
  punches: [] as unknown[],
  revalidated: [] as string[],
  remembered: [] as unknown[],
  session: { organization: { id: "org-a" }, user: { id: "u1", name: "Aki", preferredLanguage: "ko" } },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => state.revalidated.push(path) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.service }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => state.session, hasOrganizationContext: () => true }));
vi.mock("@/lib/session-context", () => ({ hasOrganizationContext: () => true }));
vi.mock("@/lib/app-api/auth", () => ({
  requireAppSession: async () => ({ ok: true, value: { session: state.session, client: { platform: "ios", version: "1.0.0" } } }),
}));
vi.mock("@/lib/app-api/building-catalog", () => ({ loadAppBuildingCatalog: async () => ({ catalog: { all: [] }, failed: false }) }));
vi.mock("@/lib/attendance-trusted-device", () => ({
  rememberTrustedDevice: async (input: unknown) => void state.remembered.push(input),
  resolveTrustedDevice: async () => null,
}));
vi.mock("@/lib/activity-log", () => ({ logActivity: async () => undefined, logActivityAfterResponse: async (input: unknown) => void state.activity.push(input) }));
vi.mock("@/lib/notifications/create", () => ({ notifyAttendanceAdmins: async () => undefined }));
vi.mock("@/lib/notifications/sources/attendance-punch", () => ({ scheduleAttendancePunch: (input: unknown) => void state.punches.push(input) }));
vi.mock("@/lib/attendance-review", () => ({ getMemberIdsWithCapability: async () => [] }));

import { endBreak, respondOpenSessionReminder, startBreak, submitAttendanceScan } from "@/app/mobile/attendance/actions";
import { POST as breaksRoute } from "@/app/api/app/v1/attendance/breaks/route";
import { POST as punchesRoute } from "@/app/api/app/v1/attendance/punches/route";
import { PUT as reminderRoute } from "@/app/api/app/v1/attendance/reminder/route";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = "2026-12-17";
const at = (hms: string, day = DAY) => new Date(`${day}T${hms}+09:00`).toISOString();
const S1 = uuid(1);

let tables: Record<string, Row[]>;
/** 이 표의 select 가 실패한다. */
let failRead: string | null;
/** `표:연산` 의 쓰기가 이 오류로 실패한다. */
let failWrite: Record<string, Failure>;
let nextId: number;

/** 진짜 DB 처럼 — 열린 근무는 사람당 하나(회사와 상관없이), 새 줄은 uuid. */
function client(source: Record<string, Row[]>) {
  const fake = createFakeSupabase(source).client;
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
        select: (...args: [string?, { count?: string; head?: boolean }?]) => (failRead === table ? failed({ code: "57014", message: "boom" }) : query.select(...args)),
        insert: (row: Row) => {
          const error = failWrite[`${table}:insert`];
          if (error) return failed(error);
          const taken = table === "attendance_sessions" && source[table].some((r) => r.user_id === row.user_id && r.status === "open");
          return taken ? failed({ code: "23505", message: "duplicate" }) : query.insert({ id: uuid((nextId += 1)), ...row });
        },
        update: (row: Row) => (failWrite[`${table}:update`] ? failed(failWrite[`${table}:update`]) : query.update(row)),
        upsert: (row: Row, options: { onConflict?: string }) => (failWrite[`${table}:upsert`] ? failed(failWrite[`${table}:upsert`]) : query.upsert(row, options)),
      };
    },
  };
}

const site = (over: Row = {}): Row => ({ allowed_radius_meters: 50, id: "site-1", is_active: true, latitude: 35, longitude: 139, name: "본사", organization_id: "org-a", properties: null, ...over });
const work = (over: Row = {}): Row => ({
  id: S1, organization_id: "org-a", user_id: "u1", status: "open", operating_date: DAY, clock_in_at: at("09:00:00"), clock_in_site_id: "site-1", clock_out_at: null, created_at: at("09:00:00"), ...over,
});
const done = (over: Row = {}): Row => work({ status: "completed", operating_date: "2026-12-16", clock_in_at: at("09:00:00", "2026-12-16"), clock_out_at: at("18:00:00", "2026-12-16"), created_at: at("09:00:00", "2026-12-16"), ...over });
const pause = (over: Row = {}): Row => ({ id: uuid(21), organization_id: "org-a", session_id: S1, started_at: at("12:00:00"), ended_at: null, ...over });
const early = (): Row => ({ organization_id: "org-a", early_clock_in_block_enabled: true, early_clock_in_open_minutes: 1, late_grace_minutes: 0 });

function reset(seed: () => void) {
  failRead = null;
  failWrite = {};
  nextId = 100;
  tables = {
    attendance_attempt_logs: [], attendance_breaks: [], attendance_month_snapshots: [], attendance_open_session_reminders: [], attendance_org_settings: [],
    attendance_sessions: [], cleaning_assignments: [], cleaning_shift_applications: [], cleaning_staff_profiles: [], memberships: [], teams: [], work_conditions: [],
    attendance_qr_tokens: [
      { id: "t1", is_active: true, organization_id: "org-a", site_id: "site-1", token: "qr-1" },
      { id: "t2", is_active: true, organization_id: "org-a", site_id: "site-2", token: "qr-closed" },
      { id: "t3", is_active: true, organization_id: "org-b", site_id: "site-b", token: "qr-other-company" },
    ],
    attendance_sites: [site(), site({ id: "site-2", is_active: false }), site({ id: "site-b", organization_id: "org-b" })],
  };
  state.service = client(tables);
  for (const list of [state.activity, state.punches, state.revalidated, state.remembered]) list.length = 0;
  seed();
}
/** 저장된 것 전부 — 기기 글자만 가린다. */
const trace = () => ({
  tables: JSON.parse(JSON.stringify(tables, (key, value) => (key === "userAgent" ? "(기기)" : value))) as unknown,
  activity: structuredClone(state.activity),
  punches: structuredClone(state.punches),
});

const HERE = { latitude: 35, longitude: 139, accuracy: 5, gpsError: null } as const;
const NOWHERE = { latitude: null, longitude: null, accuracy: null } as const;
type Where = { latitude: number | null; longitude: number | null; accuracy: number | null; gpsError: "denied" | "unavailable" | null };
const post = (body: unknown, method = "POST") =>
  new Request("https://app.test/", { method, headers: { "user-agent": "FoldyStaff/4 CFNetwork" }, body: JSON.stringify(body) });

/** 앱이 화면에서 본 상태 — 출근은 마지막 근무, 퇴근은 열린 근무. */
const basisFor = (mode: "in" | "out") => {
  const mine = tables.attendance_sessions.filter((r) => r.organization_id === "org-a" && r.user_id === "u1");
  if (mode === "out") return (mine.find((r) => r.status === "open")?.id as string | undefined) ?? uuid(999);
  return (mine.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]?.id as string | undefined) ?? null;
};

const nothing = () => undefined;
type Case = { name: string; mode: "in" | "out"; reason: string | null; seed?: () => void; token?: string | null; where?: Where; time?: string };
const seedOpen = () => void tables.attendance_sessions.push(work());
const CASES: Case[] = [
  { name: "첫 출근", mode: "in", reason: null },
  { name: "두 번째 근무", mode: "in", reason: null, seed: () => void tables.attendance_sessions.push(done()) },
  { name: "이른 출근 막기를 켠 회사의 출근(기준 저장)", mode: "in", reason: null, seed: () => void tables.attendance_org_settings.push(early()) },
  { name: "지난 근무를 넘기고 출근", mode: "in", reason: null, seed: () => void tables.attendance_sessions.push(work({ operating_date: "2026-12-16", clock_in_at: at("09:00:00", "2026-12-16"), created_at: at("09:00:00", "2026-12-16") })) },
  { name: "마감 여부를 못 읽어도 출근", mode: "in", reason: null, seed: () => void (failRead = "attendance_month_snapshots") },
  { name: "여는 시각 전", mode: "in", reason: "too_early", time: "07:00:00", seed: () => void tables.attendance_org_settings.push(early()) },
  { name: "이미 근무 중", mode: "in", reason: "open_session", seed: seedOpen },
  { name: "다른 회사에서 근무 중(색인이 막음)", mode: "in", reason: "open_session", seed: () => void tables.attendance_sessions.push(work({ organization_id: "org-b" })) },
  { name: "마감된 달", mode: "in", reason: "month_finalized", seed: () => void tables.attendance_month_snapshots.push({ id: "m", organization_id: "org-a", user_id: "u1", target_month: "2026-12-01", status: "finalized" }) },
  { name: "마감 트리거가 거절", mode: "in", reason: "month_finalized", seed: () => void (failWrite["attendance_sessions:insert"] = { code: "P0001", message: "attendance_month_finalized" }) },
  { name: "저장 실패", mode: "in", reason: "error", seed: () => void (failWrite["attendance_sessions:insert"] = { code: "XX000", message: "x" }) },
  { name: "퇴근", mode: "out", reason: null, seed: seedOpen },
  { name: "휴게를 마친 퇴근", mode: "out", reason: null, seed: () => { seedOpen(); tables.attendance_breaks.push(pause({ ended_at: at("13:00:00") })); } },
  { name: "출근 기록 없음", mode: "out", reason: "no_session" },
  { name: "휴게 중", mode: "out", reason: "open_break", seed: () => { seedOpen(); tables.attendance_breaks.push(pause()); } },
  { name: "지난 근무", mode: "out", reason: "stale_session", seed: () => void tables.attendance_sessions.push(work({ operating_date: "2026-12-16" })) },
  { name: "휴게를 못 읽음", mode: "out", reason: "error", seed: () => { seedOpen(); failRead = "attendance_breaks"; } },
  { name: "저장 실패", mode: "out", reason: "error", seed: () => { seedOpen(); failWrite["attendance_sessions:update"] = { code: "XX000", message: "x" }; } },
  ...(["in", "out"] as const).flatMap((mode): Case[] => {
    const seed = mode === "out" ? seedOpen : nothing;
    return [
      { name: "QR 없음", mode, reason: "qr", seed, token: null },
      { name: "모르는 QR", mode, reason: "qr", seed, token: "nope" },
      { name: "다른 회사 QR", mode, reason: "qr", seed, token: "qr-other-company" },
      { name: "꺼진 근무지", mode, reason: "qr", seed, token: "qr-closed" },
      { name: "QR 읽기 실패", mode, reason: "error", seed: () => { seed(); failRead = "attendance_qr_tokens"; } },
      { name: "근무지 읽기 실패", mode, reason: "error", seed: () => { seed(); failRead = "attendance_sites"; } },
      { name: "근무 읽기 실패", mode, reason: "error", seed: () => { seed(); failRead = "attendance_sessions"; } },
      { name: "위치 거부", mode, reason: "gps", seed, where: { ...NOWHERE, gpsError: "denied" } },
      { name: "위치 못 얻음", mode, reason: "gps", seed, where: { ...NOWHERE, gpsError: "unavailable" } },
      { name: "위치 오차 큼", mode, reason: "gps", seed, where: { ...HERE, accuracy: 5000 } },
      { name: "반경 밖", mode, reason: "radius", seed, where: { ...HERE, latitude: 35.01 } },
    ];
  }),
];

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at("10:00:00")));
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  errorLog.mockRestore();
  vi.useRealTimers();
});

describe("출퇴근 — 웹 = 앱", () => {
  it.each(CASES)("$mode · $name → $reason", async ({ mode, reason, seed = nothing, token = "qr-1", where = HERE, time }) => {
    if (time) vi.setSystemTime(new Date(at(time)));
    reset(seed);
    const web = await submitAttendanceScan({ mode, token, ...where, userAgent: "Safari" });
    const webTrace = trace();
    const attempt = tables.attendance_attempt_logs.at(-1);
    expect(tables.attendance_attempt_logs).toHaveLength(1);
    expect(attempt).toMatchObject({ device_info: { userAgent: "Safari" }, success: reason === null });
    expect(state.remembered).toHaveLength(web.ok ? 1 : 0);

    reset(seed);
    const { gpsError, latitude, longitude, accuracy } = where;
    const response = await punchesRoute(
      post({ mode, token, location: latitude === null ? null : { latitude, longitude, accuracy }, gpsError, basis: basisFor(mode) }),
    );
    expect(response.status).toBe(200);
    const { punch } = (await response.json()) as { punch: Row };

    // 저장된 모든 표 · 활동 로그 · 알림이 같다.
    expect(trace()).toEqual(webTrace);
    expect(tables.attendance_attempt_logs[0].device_info).toEqual({ userAgent: "Foldy ios/1.0.0 FoldyStaff/4 CFNetwork" });
    // 앱 답에는 쿠키 · 화면 갱신이 없다.
    expect(response.headers.get("set-cookie")).toBeNull();
    expect([state.remembered, state.revalidated]).toEqual([[], []]);

    // 답도 같은 값이다(모양만 다르다).
    if (web.ok) {
      expect(reason).toBeNull();
      expect(punch).toEqual({ kind: "recorded", mode: web.kind, at: web.atIso, timeLabel: web.timeLabel, siteName: web.siteName, firstEver: web.firstEver === true, dateLabel: "12월 17일 목요일" });
      expect(state.activity).toHaveLength(1);
      expect(state.punches).toHaveLength(1);
    } else {
      expect(web.reason).toBe(reason);
      const { ok: _ok, staleSessionId, staleDate, tooEarly, ...rest } = web;
      void _ok;
      expect(punch).toEqual(
        JSON.parse(
          JSON.stringify({
            kind: "refused",
            ...rest,
            ...(staleDate ? { staleSession: { id: staleSessionId, operatingDate: staleDate, dateLabel: "12월 16일" } } : {}),
            ...(tooEarly ? { tooEarly: { ...tooEarly, startLabel: "09:00" } } : {}),
          }),
        ),
      );
      expect([state.activity, state.punches]).toEqual([[], []]);
    }
  });
});

describe("휴게 — 웹 = 앱", () => {
  const cases: { name: string; action: "start" | "end"; reason: string | null; seed: () => void }[] = [
    { name: "시작", action: "start", reason: null, seed: seedOpen },
    { name: "이미 휴게 중", action: "start", reason: "already_on_break", seed: () => { seedOpen(); tables.attendance_breaks.push(pause()); } },
    { name: "색인이 막음", action: "start", reason: "already_on_break", seed: () => { seedOpen(); failWrite["attendance_breaks:insert"] = { code: "23505", message: "dup" }; } },
    { name: "저장 실패", action: "start", reason: "error", seed: () => { seedOpen(); failWrite["attendance_breaks:insert"] = { code: "XX000", message: "x" }; } },
    { name: "끝", action: "end", reason: null, seed: () => { seedOpen(); tables.attendance_breaks.push(pause()); } },
    { name: "열린 휴게 없음", action: "end", reason: "no_open_break", seed: seedOpen },
    { name: "저장 실패", action: "end", reason: "error", seed: () => { seedOpen(); tables.attendance_breaks.push(pause()); failWrite["attendance_breaks:update"] = { code: "XX000", message: "x" }; } },
    ...(["start", "end"] as const).flatMap((action) => [
      { name: "근무 없음", action, reason: "no_session", seed: nothing },
      { name: "지난 근무", action, reason: "no_session", seed: () => void tables.attendance_sessions.push(work({ operating_date: "2026-12-16" })) },
      { name: "휴게 읽기 실패", action, reason: "error", seed: () => { seedOpen(); failRead = "attendance_breaks"; } },
      { name: "근무 읽기 실패", action, reason: "error", seed: () => { seedOpen(); failRead = "attendance_sessions"; } },
    ]),
  ];
  it.each(cases)("$action · $name → $reason", async ({ action, reason, seed }) => {
    reset(seed);
    const web = await (action === "start" ? startBreak : endBreak)();
    const webTrace = trace();
    expect(web).toEqual(reason ? { ok: false, reason } : { ok: true });
    expect(state.revalidated).toEqual(reason ? [] : ["/mobile/attendance"]);

    reset(seed);
    const response = await breaksRoute(post({ action, sessionId: S1, breakCount: tables.attendance_breaks.length }));
    expect(await response.json()).toEqual({ ok: true, break: reason ? { kind: "refused", reason } : { kind: "recorded", action } });
    expect(trace()).toEqual(webTrace);
    expect(state.revalidated).toEqual([]);
    expect(state.activity).toHaveLength(reason ? 0 : 1);
  });
});

describe("퇴근 안내 답 — 웹 = 앱", () => {
  const cases: { name: string; reason: string | null; seed: () => void }[] = [
    { name: "저장", reason: null, seed: seedOpen },
    { name: "근무 없음", reason: "no_session", seed: nothing },
    { name: "읽기 실패", reason: "error", seed: () => { seedOpen(); failRead = "attendance_sessions"; } },
    { name: "저장 실패", reason: "error", seed: () => { seedOpen(); failWrite["attendance_open_session_reminders:upsert"] = { code: "XX000", message: "x" }; } },
  ];
  it.each(cases.flatMap((c) => (["still_working", "left_work"] as const).map((response) => ({ ...c, response }))))("$response · $name → $reason", async ({ reason, response, seed }) => {
    reset(seed);
    const web = await respondOpenSessionReminder(response);
    const webTrace = trace();
    expect(web).toEqual(reason ? { ok: false, reason } : { ok: true, sessionId: S1 });
    expect(state.revalidated).toEqual(reason ? [] : ["/mobile/attendance"]);

    reset(seed);
    const answer = await reminderRoute(post({ response }, "PUT"));
    expect(await answer.json()).toEqual({ ok: true, reminder: reason ? { kind: "refused", reason } : { kind: "recorded", sessionId: S1 } });
    expect(trace()).toEqual(webTrace);
    expect(state.revalidated).toEqual([]);
  });
});

// 위 비교는 웹과 앱이 **같은 본체**를 부르므로 본체가 바뀌면 둘이 같이 바뀐다. 저장되는 값 자체는 여기서 고정한다.
describe("저장하는 줄 — 고정값", () => {
  const punchIn = () => submitAttendanceScan({ mode: "in", token: "qr-1", ...HERE, userAgent: "Safari" });
  const newSession = {
    id: uuid(101), organization_id: "org-a", user_id: "u1", operating_date: DAY, status: "open", review_state: "normal", created_at: "2026-12-17T01:00:00.000Z",
    clock_in_at: "2026-12-17T01:00:00.000Z", clock_in_site_id: "site-1", clock_in_method: "gps_qr", clock_in_qr_token_id: "t1",
    clock_in_latitude: 35, clock_in_longitude: 139, clock_in_accuracy_meters: 5, clock_in_device_info: { userAgent: "Safari" },
  };
  const attempt = (over: Row = {}) => ({
    id: expect.any(String), created_at: "2026-12-17T01:00:00.000Z", organization_id: "org-a", user_id: "u1", action_type: "clock_in", method: "gps_qr", success: true, failure_reason: null,
    resolved_site_id: "site-1", latitude: 35, longitude: 139, accuracy_meters: 5, device_info: { userAgent: "Safari" }, ...over,
  });
  const log = (action: string, targetId: string, metadata?: Row) => ({
    organizationId: "org-a", actorUserId: "u1", feature: "attendance", action, targetType: "attendance_session", targetId, ...(metadata ? { metadata } : {}),
  });

  it("출근", async () => {
    reset(nothing);
    expect(await punchIn()).toEqual({ ok: true, kind: "in", firstEver: true, siteName: "본사", atIso: "2026-12-17T01:00:00.000Z", timeLabel: "10:00", method: "gps_qr" });
    expect(tables.attendance_sessions).toEqual([newSession]);
    expect(tables.attendance_attempt_logs).toEqual([attempt()]);
    expect(state.activity).toEqual([log("attendance_clock_in", uuid(101), { site_id: "site-1", trusted_device: false })]);
    expect(state.punches).toEqual([{ organizationId: "org-a", sessionId: uuid(101), kind: "in" }]);
  });

  it("출근 — 이른 출근 막기를 켠 회사는 기준도", async () => {
    reset(() => void tables.attendance_org_settings.push(early()));
    await punchIn();
    expect(tables.attendance_sessions).toEqual([{ ...newSession, first_start_minutes: 540, first_start_source: "default" }]);
  });

  it("지난 근무 넘기기 — 상태와 넘긴 시각만, 퇴근 시각은 비운 채", async () => {
    const old = work({ operating_date: "2026-12-16", clock_in_at: at("09:00:00", "2026-12-16") });
    reset(() => void tables.attendance_sessions.push({ ...old }));
    await punchIn();
    expect(tables.attendance_sessions).toEqual([{ ...old, status: "abandoned", abandoned_at: "2026-12-17T01:00:00.000Z" }, newSession]);
    expect(old.clock_out_at).toBeNull();
  });

  it("퇴근", async () => {
    reset(seedOpen);
    expect(await submitAttendanceScan({ mode: "out", token: "qr-1", ...HERE, userAgent: "Safari" })).toEqual({
      ok: true, kind: "out", siteName: "본사", atIso: "2026-12-17T01:00:00.000Z", timeLabel: "10:00", method: "gps_qr",
    });
    expect(tables.attendance_sessions).toEqual([{
      ...work(), status: "completed", clock_out_at: "2026-12-17T01:00:00.000Z", clock_out_site_id: "site-1", clock_out_method: "gps_qr", clock_out_qr_token_id: "t1",
      clock_out_latitude: 35, clock_out_longitude: 139, clock_out_accuracy_meters: 5, clock_out_device_info: { userAgent: "Safari" },
    }]);
    expect(tables.attendance_attempt_logs).toEqual([attempt({ action_type: "clock_out" })]);
    expect(state.activity).toEqual([log("attendance_clock_out", S1, { site_id: "site-1", trusted_device: false })]);
    expect(state.punches).toEqual([{ organizationId: "org-a", sessionId: S1, kind: "out" }]);
  });

  it("휴게 시작 · 끝", async () => {
    reset(seedOpen);
    await startBreak();
    const started = { id: uuid(101), created_at: "2026-12-17T01:00:00.000Z", organization_id: "org-a", session_id: S1, started_at: "2026-12-17T01:00:00.000Z" };
    expect(tables.attendance_breaks).toEqual([started]);
    vi.setSystemTime(new Date(at("10:30:00")));
    await endBreak();
    expect(tables.attendance_breaks).toEqual([{ ...started, ended_at: "2026-12-17T01:30:00.000Z" }]);
    expect(tables.attendance_sessions).toEqual([work()]);
    expect(state.activity).toEqual([log("attendance_break_start", S1), log("attendance_break_end", S1)]);
  });

  it("퇴근 안내 답", async () => {
    reset(seedOpen);
    await respondOpenSessionReminder("left_work");
    expect(tables.attendance_open_session_reminders).toEqual([
      { id: expect.any(String), created_at: "2026-12-17T01:00:00.000Z", organization_id: "org-a", user_id: "u1", operating_date: DAY, response: "left_work", responded_at: "2026-12-17T01:00:00.000Z" },
    ]);
  });
});
