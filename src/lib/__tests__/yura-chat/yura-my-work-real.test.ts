/**
 * 유라 「내 근무」(Y5-6a) — 화면 본체를 대역하지 않고 가짜 DB 위에서 도구를 돌려 화면 계산과 비교한다.
 * (`yura-my-work.test.ts` 는 본체를 전부 대역해서 「본체 값을 어떻게 더하는지」 가 화면과 다른 것을 못 잡았다.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
  calls: [] as { table: string; ops: [string, ...unknown[]][]; head: boolean }[],
  fail: null as null | ((call: { table: string; ops: [string, ...unknown[]][]; head: boolean }) => boolean),
  tables: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as string[],
  unknownOps: new Set<string>(),
  maxRows: 1000,
}));

function fakeClient() {
  return {
    from(table: string) {
      const call = { ops: [] as [string, ...unknown[]][], table, head: false };
      db.calls.push(call);
      let rows = [...(db.tables[table] ?? [])];
      let options: { count?: string; head?: boolean } = {};
      let total: number | null = null;
      const impl: Record<string, (...a: never[]) => void> = {
        select: (_c: string, opts?: { count?: string; head?: boolean }) => { options = opts ?? {}; call.head = Boolean(options.head); },
        order: (col: string, opts?: { ascending?: boolean }) => {
          const dir = (opts?.ascending ?? true) ? 1 : -1;
          rows = rows.map((r, i) => [r, i] as const).sort(([a, ai], [b, bi]) => (a[col] === b[col] ? ai - bi : String(a[col]) < String(b[col]) ? -dir : dir)).map(([r]) => r);
        },
        or: (filter: string) => {
          const before = /operating_date\.lt\.(\d{4}-\d{2}-\d{2})/.exec(filter)?.[1];
          if (!before || !filter.startsWith("status.eq.abandoned,")) throw new Error(`fake or(): ${filter}`);
          rows = rows.filter((row) => row.status === "abandoned" || (row.status === "open" && String(row.operating_date) < before));
        },
        eq: (col: string, value: unknown) => void (rows = rows.filter((row) => row[col] === value)),
        neq: (col: string, value: unknown) => void (rows = rows.filter((row) => row[col] !== value)),
        in: (col: string, values: unknown[]) => void (rows = rows.filter((row) => values.includes(row[col]))),
        gte: (col: string, value: string) => void (rows = rows.filter((row) => String(row[col]) >= value)),
        gt: (col: string, value: string) => void (rows = rows.filter((row) => String(row[col]) > value)),
        lt: (col: string, value: string) => void (rows = rows.filter((row) => String(row[col]) < value)),
        lte: (col: string, value: string) => void (rows = rows.filter((row) => String(row[col]) <= value)),
        range: (from: number, to: number) => { total = rows.length; rows = rows.slice(from, to + 1); },
        limit: (count: number) => void (rows = rows.slice(0, count)),
        maybeSingle: () => undefined,
        single: () => undefined,
      };
      const builder: Record<string, unknown> = {};
      const proxy: unknown = new Proxy(builder, {
        get(_t, name: string) {
          if (name === "then") {
            return (resolve: (v: unknown) => unknown, reject: (r: unknown) => unknown) => {
              const count = options.count ? (total ?? rows.length) : null;
              const out = rows.slice(0, db.maxRows);
              const result = db.fail?.(call)
                ? { count: null, data: null, error: { code: "XX000", message: "boom" } }
                : { count, ...(options.head ? { data: null, error: null } : answerRows(call, out)) };
              return Promise.resolve(result).then(resolve, reject);
            };
          }
          if (["insert", "update", "upsert", "delete"].includes(name)) return () => (db.writes.push(`${table}.${name}`), proxy);
          return (...args: unknown[]) => {
            call.ops.push([name, ...args]);
            if (impl[name]) impl[name](...(args as never[]));
            else db.unknownOps.add(`${table}.${name}`);
            return proxy;
          };
        },
      });
      return proxy;
    },
    rpc: (name: string) => (db.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
    storage: { from: () => (db.writes.push("storage"), {}) },
  };
}

vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient() }));
// 화면 본체는 진짜를 쓴다. 가리기 쪽이 끌어오는 무관한 모듈만 대역.
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingNames: async () => new Map() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ currencyCode: "USD" }) }));

import { baseLeaveBarTotals } from "@/lib/annual-leave";
import { getMyAnnualLeaveSummary } from "@/lib/annual-leave-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { attendanceMonthTotal } from "@/lib/attendance-month-total";
import { myWorkLoaders } from "@/lib/ai-yura/chat/my-work-loaders";
import { getAttendanceHistory } from "@/lib/attendance-history";
import { YURA_MY_WORK_BUNDLE } from "@/lib/ai-yura/tools/my-work-bundle";
import { runYuraTool } from "@/lib/ai-yura/tools/registry";
import { answerRows, missingColumnsIn } from "./yura-fake-db";

const ORG = "org-1";
const ME = "10000000-0000-4000-8000-000000000001";
const TOOLS = YURA_MY_WORK_BUNDLE.tools;
const ctx = (today = "2026-12-24", surface: "admin" | "mobile" = "mobile", session: Record<string, unknown> = {}) => ({
  context: null,
  session: { capabilities: [], enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: ME, preferredLanguage: "ko" }, ...session } as never,
  surface,
  today,
});
type Out = { data: Record<string, unknown>; error?: string; ok: boolean };
const run = async (name: string, input: Record<string, unknown> = {}, c = ctx()) => (await runYuraTool(name, input, c as never, myWorkLoaders as never, TOOLS)) as unknown as Out;
const ok = async (name: string, input: Record<string, unknown> = {}) => {
  const result = await run(name, input);
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return result.data;
};
const jst = (date: string, hm: string) => new Date(`${date}T${hm}:00+09:00`).toISOString();
let seq = 0;
const sess = (date: string, inHm: string | null, out: string | null, over: Record<string, unknown> = {}) => ({
  id: `s-${++seq}`, organization_id: ORG, user_id: ME, operating_date: date, status: "completed", review_state: "normal", manual_created: false,
  clock_in_at: inHm ? jst(date, inHm) : null, clock_in_site_id: null, clock_in_method: "qr", clock_out_at: out, clock_out_site_id: null, clock_out_method: "qr", ...over,
});
const TODAY = "2026-12-24";
const brk = (session_id: string, s: string, e: string | null) => ({ organization_id: ORG, session_id, started_at: s, ended_at: e });

// 근태 기록 화면이 공용 함수로 옮기기 전에 쓰던 달 줄 계산(옛 attendance-history.tsx 의 isFlaggedSession · monthWorked · marks.size)을 그대로 적어 둔 것.
// 공용 함수(attendanceMonthTotal)가 이 식과 같은 값을 내는지, 유라가 그 값을 그대로 답하는지를 함께 본다.
type V = Awaited<ReturnType<typeof getAttendanceHistory>>[number];
const isFlagged = (s: V) => s.reviewState === "review_required" || s.isAbnormal || (!s.clockOutLabel && s.status !== "open" && s.status !== "invalid");
const screenMonth = (views: V[]) => ({
  days: new Set(views.map((v) => v.operatingDate)).size,
  workedMin: Math.floor(views.filter((s) => s.status !== "open" && s.status !== "invalid" && !isFlagged(s)).reduce((a, s) => a + (s.workedSec ?? 0), 0) / 60),
});

beforeEach(() => {
  seq = 0; db.calls.length = 0; db.fail = null; db.tables = {}; db.writes.length = 0; db.maxRows = 1000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T05:00:00Z")); // 도쿄 14:00
});
afterEach(() => vi.useRealTimers());

function seedDecember() {
  const s: Record<string, unknown>[] = [];
  s.push(sess("2026-11-30", "09:00", jst("2026-11-30", "18:00")));           // 지난달 끝
  s.push(sess("2026-12-01", "09:00", jst("2026-12-01", "18:00")));           // 정상 9h - 쉬는 1h
  s.push(sess("2026-12-02", "09:00", jst("2026-12-02", "12:00")));           // 하루 두 번 ①
  s.push(sess("2026-12-02", "13:00", jst("2026-12-02", "18:00")));           // 하루 두 번 ②
  s.push(sess("2026-12-03", "22:00", jst("2026-12-04", "02:00"), { review_state: "review_required" })); // 자정 넘김
  s.push(sess("2026-12-04", "09:00", jst("2026-12-04", "17:00"), { review_state: "approved_correction" }));
  s.push(sess("2026-12-05", "09:00", jst("2026-12-05", "17:00"), { review_state: "pending_correction" }));
  s.push(sess("2026-12-06", "09:00", null, { status: "abandoned", review_state: "review_required" }));
  s.push(sess("2026-12-07", "09:00", jst("2026-12-07", "17:00"), { status: "invalid" }));
  s.push(sess("2026-12-08", "09:00", jst("2026-12-08", "17:00"), { review_state: "rejected_correction" }));
  s.push(sess("2026-12-24", "09:00", null, { status: "open" }));             // 오늘 근무 중
  db.tables.attendance_sessions = s;
  db.tables.attendance_breaks = [
    brk("s-2", jst("2026-12-01", "12:00"), jst("2026-12-01", "13:00")),
    brk("s-3", jst("2026-12-02", "10:00"), new Date(Date.parse(jst("2026-12-02", "10:00")) + 89_000).toISOString()), // 89초
  ];
  db.tables.attendance_correction_requests = [
    { id: "c-1", organization_id: ORG, requested_by_user_id: ME, session_id: "s-6", status: "approved", created_at: "2026-12-05T00:00:00Z" },
    { id: "c-2", organization_id: ORG, requested_by_user_id: ME, session_id: "s-7", status: "requested", created_at: "2026-12-06T00:00:00Z" },
    { id: "c-3", organization_id: ORG, requested_by_user_id: ME, session_id: "s-10", status: "rejected", created_at: "2026-12-09T00:00:00Z" },
  ];
}


type Records = { date: string; excludedFromTotal?: string; status: string; workedMinutes?: number }[];
type Totals = { breakMinutes: number; countedRecords: number; daysWithRecords: number; excluded: Record<string, { count: number; minutes: number }>; excludedRecords: number; workedMinutes: number };

/** 가짜 DB 는 없는 칸을 조용히 넘긴다 — 진짜 DB 라면 오류다. */
afterEach(() => expect(missingColumnsIn(db.calls)).toEqual([]));

describe("근태 기록 — 유라 합계 = 근태 기록 화면의 달 줄", () => {
  it("정상 · 두 번 출근 · 자정 넘김 · 확인 필요 · 정정 대기/승인/거절 · 퇴근 없음 · 무효 · 진행 중이 섞인 달", async () => {
    seedDecember();
    const views = await getAttendanceHistory(ORG, ME, "2026-12", 60);
    const screen = screenMonth(views);
    // 화면이 부르는 공용 함수는 옛 화면 식과 같은 값이다.
    const shared = attendanceMonthTotal(views);
    expect({ days: shared.daysWithRecords, workedMin: Math.floor(shared.workedSec / 60) }).toEqual(screen);
    // 12/1 8시간 + 12/2 (3시간 − 89초) + 5시간 = 57511초 → 958분. 기록이 있는 날은 9일.
    expect(screen).toEqual({ days: 9, workedMin: 958 });

    const data = await ok("my_attendance_records");
    const totals = data.totals as Totals;
    expect(totals.workedMinutes).toBe(screen.workedMin);
    expect(totals.daysWithRecords).toBe(screen.days);
    expect(data.months).toEqual([{ daysWithRecords: screen.days, month: "2026-12", workedMinutes: screen.workedMin }]);
    expect(totals.countedRecords).toBe(3);
    expect(totals.excludedRecords).toBe(7);
    expect(totals.excluded).toEqual({
      correction: { count: 3, minutes: 1440 }, // 정정 대기 · 승인 · 거절, 8시간씩
      inProgress: { count: 1, minutes: 0 },
      invalid: { count: 1, minutes: 0 }, // 본체가 무효 기록의 시간을 계산하지 않는다
      missingClockOut: { count: 1, minutes: 0 },
      needsReview: { count: 1, minutes: 240 }, // 자정을 넘긴 4시간
    });
    expect(totals.breakMinutes).toBe(61); // 합계에 든 줄의 쉬는 시간만(3600 + 89초)
    const records = data.records as Records;
    expect(records.length).toBe(10);
    const byDate = (date: string) => records.filter((row) => row.date === date).map((row) => row.excludedFromTotal ?? "counted");
    expect(byDate("2026-12-01")).toEqual(["counted"]);
    expect(byDate("2026-12-02")).toEqual(["counted", "counted"]);
    expect(byDate("2026-12-03")).toEqual(["needs_review"]);
    expect(byDate("2026-12-04")).toEqual(["correction"]);
    expect(byDate("2026-12-05")).toEqual(["correction"]);
    expect(byDate("2026-12-06")).toEqual(["missing_clock_out"]);
    expect(byDate("2026-12-07")).toEqual(["invalid"]);
    expect(byDate("2026-12-08")).toEqual(["correction"]);
    expect(byDate("2026-12-24")).toEqual(["in_progress"]);
    // 합계에 든 줄의 분을 더한 값이 합계를 넘지 않는다(줄마다 내림) — 차이는 줄 수보다 작다.
    const counted = records.filter((row) => !row.excludedFromTotal).reduce((sum, row) => sum + (row.workedMinutes ?? 0), 0);
    expect(totals.workedMinutes - counted).toBeGreaterThanOrEqual(0);
    expect(totals.workedMinutes - counted).toBeLessThan(3);
    expect(db.writes).toEqual([]);
  });

  it("두 달에 걸친 기간: 달별 소계가 달마다의 화면 줄과 같다", async () => {
    seedDecember();
    const data = await ok("my_attendance_records", { from: "2026-11-01", to: "2026-12-24" });
    const months = data.months as { daysWithRecords: number; month: string; workedMinutes: number }[];
    for (const month of ["2026-11", "2026-12"]) {
      const screen = screenMonth(await getAttendanceHistory(ORG, ME, month, 60));
      expect(months.find((row) => row.month === month)).toEqual({ daysWithRecords: screen.days, month, workedMinutes: screen.workedMin });
    }
    expect((data.totals as Totals).daysWithRecords).toBe(10);
  });

  it("한 달에 60줄을 넘으면 화면은 60줄까지만 보이고 유라는 100줄까지 읽는다(일부러 다른 점)", async () => {
    const rows: Record<string, unknown>[] = [];
    for (let day = 1; day <= 14; day += 1) {
      const date = `2026-12-${String(day).padStart(2, "0")}`;
      for (let slot = 0; slot < 5; slot += 1) rows.push(sess(date, `${String(8 + slot * 2).padStart(2, "0")}:00`, jst(date, `${String(9 + slot * 2).padStart(2, "0")}:00`)));
    }
    db.tables.attendance_sessions = rows; // 70줄, 한 줄 1시간
    const screen = screenMonth(await getAttendanceHistory(ORG, ME, "2026-12", 60));
    const data = await ok("my_attendance_records");
    expect(screen.workedMin).toBe(60 * 60);
    expect((data.totals as Totals).workedMinutes).toBe(70 * 60);
    expect((data.totals as Totals).daysWithRecords).toBe(14);
    expect(data.readCapped).toBeUndefined();
    expect(data.moreThanScreenShows).toBe(true);
  });
});

describe("오늘 근무 — 홈 화면과 같은 값", () => {
  it("끝난 근무 + 열린 근무(쉬는 중): 진행 중 쉬는 시간을 빼고 답한다", async () => {
    const done = sess(TODAY, "06:00", jst(TODAY, "09:00"));
    const open = sess(TODAY, "10:00", null, { status: "open" });
    db.tables.attendance_sessions = [done, open];
    db.tables.attendance_breaks = [brk(open.id, jst(TODAY, "12:00"), jst(TODAY, "12:30")), brk(open.id, jst(TODAY, "13:00"), null)];
    // 홈 화면의 식(attendance-home.tsx): 열린 근무의 지난 시간 − (닫힌 쉬는 시간 + 지금 쉬는 시간).
    const now = Date.now();
    const currentBreakSec = Math.floor((now - Date.parse(jst(TODAY, "13:00"))) / 1000);
    const homeWorkedSec = Math.max(0, Math.floor((now - Date.parse(jst(TODAY, "10:00"))) / 1000) - (1800 + currentBreakSec));
    const data = await ok("my_attendance_today");
    expect(data).toMatchObject({ state: "on_break", today: { sessionCount: 2, stillWorking: true } });
    const today = data.today as { breakMinutes: number; workedMinutes: number };
    // 끝난 근무 3시간 + 홈 화면의 열린 근무 값(4시간 − 30분 − 1시간 = 2시간 30분) = 330분.
    expect(today.workedMinutes).toBe(Math.floor((3 * 3600 + homeWorkedSec) / 60));
    expect(today.workedMinutes).toBe(330);
    expect(today.breakMinutes).toBe(90);
  });

  it("본체가 쉬는 시간 읽기를 삼키면 failed — 끝난 근무만 있어도, 섞여 있어도", async () => {
    // 본체(loadBreaks)는 시작 시각 순으로 읽고 오류를 삼킨다 — 그 읽기만 실패시킨다(내 확인 읽기는 순서 없이 읽는다).
    const bodyBreakRead = (call: (typeof db.calls)[number]) => call.table === "attendance_breaks" && !call.head && call.ops.some(([name]) => name === "order");
    const done = sess(TODAY, "06:00", jst(TODAY, "12:00"));
    db.tables.attendance_sessions = [done];
    db.tables.attendance_breaks = [brk(done.id, jst(TODAY, "09:00"), jst(TODAY, "10:00"))];
    expect(await ok("my_attendance_today")).toMatchObject({ state: "idle", today: { breakMinutes: 60, sessionCount: 1, workedMinutes: 300 } });
    db.fail = bodyBreakRead;
    expect(await run("my_attendance_today")).toEqual({ error: "failed", ok: false });

    db.fail = null;
    const open = sess(TODAY, "13:00", null, { status: "open" });
    db.tables.attendance_sessions = [done, open];
    db.tables.attendance_breaks.push(brk(open.id, jst(TODAY, "13:20"), jst(TODAY, "13:30")));
    expect(await ok("my_attendance_today")).toMatchObject({ state: "working", today: { breakMinutes: 70, sessionCount: 2, workedMinutes: 350 } });
    db.fail = bodyBreakRead;
    expect(await run("my_attendance_today")).toEqual({ error: "failed", ok: false });
    // 쉬는 시간 표를 통째로 못 읽어도 failed.
    db.fail = (call) => call.table === "attendance_breaks";
    expect(await run("my_attendance_today")).toEqual({ error: "failed", ok: false });
    expect(db.writes).toEqual([]);
  });
});

describe("연차 — 화면 본체와 같은 숫자", () => {
  const seedLeave = (requests: Record<string, unknown>[]) => {
    db.tables.profiles = [{ hire_date: "2024-04-01", id: ME, name: "Me" }];
    db.tables.annual_leave_baselines = [{ base_amount: 10, baseline_date: "2026-04-01", bonus_amount: 0, confirmed_at: "2026-04-02", organization_id: ORG, user_id: ME }];
    db.tables.annual_leave_requests = requests.map((row, index) => ({
      created_at: `2026-12-${String(10 + index).padStart(2, "0")}T00:00:00Z`,
      duration_unit: "full",
      end_date: row.start_date,
      excluded_dates: [],
      id: `l-${index}`,
      image_urls: [],
      leave_type: "paid",
      organization_id: ORG,
      reason: "",
      submitted_at: `2026-12-${String(10 + index).padStart(2, "0")}T00:00:00Z`,
      user_id: ME,
      ...row,
    }));
  };

  it("남은 날이 음수여도 화면 본체의 값 그대로", async () => {
    seedLeave([{ days_count: 30, start_date: "2026-06-01", status: "approved" }]);
    // 직원 연차 화면이 그리는 값: 본체 요약 → 막대 계산.
    const summary = await getMyAnnualLeaveSummary(getSupabaseServiceClient(), ORG, ME);
    const bar = baseLeaveBarTotals(summary!);
    const data = await ok("my_leave_summary");
    expect(data).toMatchObject({ granted: bar.granted, remaining: summary!.baseRemaining, used: bar.used });
    expect(data.remaining as number).toBeLessThan(0);
    expect(data.whose).toBe("self");
  });

  it("빠지는 곳: 유급만 남은 날에서 빠지고, 경조(내부 값 annual) · 기타는 안 빠진다", async () => {
    seedLeave([{ days_count: 2, start_date: "2026-06-01", status: "approved" }]);
    const paid = (await ok("my_leave_summary")).remaining as number;
    seedLeave([
      { days_count: 2, start_date: "2026-06-01", status: "approved" },
      { days_count: 3, leave_type: "annual", start_date: "2026-07-01", status: "approved" },
      { days_count: 1, leave_type: "other", start_date: "2026-08-01", status: "approved" },
    ]);
    expect((await ok("my_leave_summary")).remaining).toBe(paid);
    const requests = (await ok("my_leave_requests")).requests as { deductsFrom: string; leaveType: string; startDate: string }[];
    expect(requests.map((row) => [row.startDate, row.leaveType, row.deductsFrom]).sort()).toEqual([
      ["2026-06-01", "paid_leave", "base"],
      ["2026-07-01", "family_event_leave", "none"],
      ["2026-08-01", "other_unpaid", "none"],
    ]);
    expect(db.writes).toEqual([]);
  });
});

describe("교통비 · 재류카드 — 실제 표 모양", () => {
  const item = (id: string, date: string, amount: number, over: Record<string, unknown> = {}) => ({ amount_yen: amount, attendance_session_id: null, created_at: "", entry_mode: "manual", id, memo: null, organization_id: ORG, property_id: null, report_id: "r-1", room_id: null, sort_order: 0, updated_at: "", usage_date: date, user_id: ME, work_context: {}, ...over });

  it("행선지의 방 번호는 보이고 비밀값은 가려진다 · 합계는 항목 금액의 합", async () => {
    db.tables.transport_reimbursement_reports = [{ created_at: "", id: "r-1", organization_id: ORG, review_note: "hidden while approved", reviewed_at: "2026-12-21T01:00:00Z", reviewed_by_user_id: null, status: "approved", submitted_at: "2026-12-20T01:00:00Z", target_month: "2026-12-01", total_amount_cached: 9999, updated_at: "", user_id: ME }];
    db.tables.transport_reimbursement_items = [
      item("i-1", "2026-12-02", 420, { work_context: { buildingLabel: "North House", roomLabel: "201" } }),
      item("i-2", "2026-12-03", 380, { memo: "key 4471#", work_context: { taskLabel: "restock 4471#" } }),
    ];
    const data = await ok("my_transport");
    expect(data).toMatchObject({ exists: true, month: "2026-12", status: "approved", total: 800 });
    const text = JSON.stringify(data);
    expect(text).toContain("North House · 201");
    expect(text).not.toContain("4471#");
    expect(text).not.toContain("hidden while approved");
    expect(db.writes).toEqual([]);
  });
});
