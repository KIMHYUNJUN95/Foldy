/**
 * 유라 관리자 근태 · 연차 · 교통비(Y5-7a) — 도구 쪽: 권한 표 · 입력 · 이름 겹침 · 상한 · 묶음 고르기. 문서 51c 「Y5-7a 에서 정한 세부」.
 * 화면 본체까지 돌리는 시험은 `yura-attendance-admin-real.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeCapabilities } from "@/lib/capabilities-server";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { YURA_CHAT_EVIDENCE_KINDS, YURA_CHAT_TOOL_NAMES } from "@/lib/yura-chat-i18n";

const ORG = "00000000-0000-4000-8000-00000000000a";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NEW_KEYS = ["attendance_roster", "attendance_admin", "leave_transport_admin"];
const BUNDLES = YURA_BUNDLES.filter((bundle) => NEW_KEYS.includes(bundle.key));
const TOOLS = BUNDLES.flatMap((bundle) => bundle.tools);
const TODAY = "2026-12-25";

type Tier = "admin" | "manager" | "staff";
const session = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: ID(1), preferredLanguage: "ko" }, ...over }) as never;
const ctx = (tier: Tier = "admin", surface: "admin" | "mobile" = "admin", over: Record<string, unknown> = {}) => ({ context: null, session: session(tier, over), surface, today: TODAY });

/** 도구 → 옳은 입력. */
const INPUT: Record<string, Record<string, unknown>> = {
  attendance_correction_requests: {},
  attendance_record_history: { recordId: ID(50) },
  attendance_review_overview: {},
  leave_approval_queue: {},
  leave_approval_request: { requestId: ID(60) },
  staff_attendance_month: { staff: "민수" },
  staff_attendance_roster: {},
  staff_leave_balances: {},
  transport_claim: { staff: "민수" },
  transport_claims: {},
};
const person = (n: number, name: string) => ({ name, staffId: ID(n) });
const balance = (n: number, name: string, over: Record<string, unknown> = {}) => ({ ...person(n, name), bonusGranted: 0, bonusUsed: 0, expiringSoon: null, granted: 10, nextGrant: null, provisional: false, ready: true, used: 3, usedThisMonth: 0, ...over });
const claimRow = (n: number, name: string, over: Record<string, unknown> = {}) => ({ ...person(n, name), itemCount: 2, missingReceipts: 1, status: "submitted", submittedAt: null, total: 900, ...over });
const leaveRow = (n: number, over: Record<string, unknown> = {}) => ({ daysCount: 1, durationUnit: "full", endDate: "2026-12-28", leaveType: "paid", name: "안나", reason: "가족 행사", requestId: ID(600 + n), startDate: "2026-12-28", status: "requested", submittedAt: null, ...over });
const correction = (n: number, over: Record<string, unknown> = {}) => ({ changes: [{ field: "clock_out", from: "—", to: "18:00" }], date: "2026-12-20", memo: "깜빡했어요", name: "민수", photoCount: 1, reason: "missing_clock_out", recordId: ID(500 + n), requestId: ID(700 + n), reviewerName: "", status: "requested", submittedAt: "2026-12-20T18:00", ...over });

function fakeLoaders(over: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    attendanceToday: async () => TODAY,
    attendanceReview: async () => ({ needsReview: 1, noClockOut: 1, noClockOutRecords: [{ clockIn: "09:00", date: "2026-12-20", name: "민수", recordId: ID(50) }], ok: true, pendingCorrections: 2, readCapped: false, records: [{ clockIn: "09:00", clockOut: null, date: "2026-12-20", manual: false, name: "민수", recordId: ID(50), reviewState: "review_required" }] }),
    attendanceRoster: async (_s: unknown, date?: string) => ({ counts: { done: 0, needs_review: 0, on_break: 0, total: 0, void: 0, working: 0 }, date: date ?? TODAY, ok: true, operatingToday: TODAY, people: [], readCapped: false, tracksLateness: false }),
    attendanceStaff: async () => ({ ok: true, staff: [person(2, "민수"), person(3, "안나"), person(4, "안나"), person(5, "안나마리아")] }),
    leaveBalances: async () => ({ ok: true, rows: [balance(3, "안나"), balance(4, "안나"), balance(2, "민수")] }),
    leaveQueue: async () => ({ ok: true, rows: [leaveRow(1)], summary: { approvedThisWeekCount: 0, overBalanceName: "", pendingCount: 1, pendingDays: 1 }, total: 1 }),
    leaveRequest: async () => ({ ...leaveRow(1), balanceAfter: 6, balanceBefore: 7, balancePool: "paid", baselineProvisional: false, excludedDates: [], ok: true, otherPendingDays: 0, overBalance: false, overflowDays: 0, overlaps: [], overlapsMore: 0, overrideReason: "", photoCount: 0 }),
    pendingCorrections: async () => ({ ok: true, rows: [correction(1)], total: 1 }),
    recordHistory: async () => ({ date: "2026-12-20", entries: [], name: "민수", ok: true }),
    staffAttendanceMonth: async () => ({ ok: true, inProgress: false, recognized: { status: "all", time: "8:00" }, records: [], stats: { doneSessions: 0, issueSessions: 0, totalDays: 0 } }),
    requestStaff: async () => ({ known: false, ok: true, staff: ["민수", "안나"] }),
    transportClaim: async () => ({ itemCount: 0, items: [], readCapped: false, ok: true, reviewedAt: null, reviewerName: "", reviewNote: "", status: "submitted", submittedAt: null }),
    transportMonth: async () => ({ currencyCode: "USD", kpi: { approved: 0, missingReceipts: 1, pendingReview: 1, submittedTotal: 900 }, ok: true, readCapped: false, rows: [claimRow(2, "민수"), claimRow(3, "안나"), claimRow(4, "안나", { itemCount: 0, status: "none", total: 0 })] }),
    ...over,
  };
  const calls: string[] = [];
  const loaders = new Proxy({}, { get: (_t, name: string) => (name in base ? (...args: unknown[]) => (name === "attendanceToday" || calls.push(name), (base[name] as (...a: unknown[]) => unknown)(...args)) : undefined) });
  return { calls, loaders: loaders as never };
}
const run = async (name: string, input: Record<string, unknown> = INPUT[name]!, c = ctx(), over: Record<string, unknown> = {}) => {
  const { calls, loaders } = fakeLoaders(over);
  const result = (await runYuraTool(name, input, c as never, loaders, TOOLS)) as { ok: boolean; error?: string; data: Record<string, never>; evidence: Record<string, never>[] };
  return { ...result, calls };
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("도구 × 역할 — 읽기 전에 판정한다", () => {
  const ROSTER = ["staff_attendance_roster"];
  const table: [string, Tier, "admin" | "mobile", Record<string, unknown>, (name: string) => boolean][] = [
    ["어드민 · 대시보드", "admin", "admin", {}, () => true],
    ["매니저 · 대시보드", "manager", "admin", {}, (name) => ROSTER.includes(name)],
    ["스태프 · 대시보드", "staff", "admin", {}, () => false],
    ["어드민 · 모바일", "admin", "mobile", {}, (name) => ROSTER.includes(name)],
    ["매니저 · 모바일", "manager", "mobile", {}, (name) => ROSTER.includes(name)],
    ["스태프 · 모바일", "staff", "mobile", {}, () => false],
    ["지원 보기", "admin", "admin", { supportMode: { organizationId: ORG } }, () => false],
  ];
  it("도구는 10개", () => expect(TOOLS.map((tool) => tool.name).sort()).toEqual(Object.keys(INPUT).sort()));
  for (const [label, tier, surface, over, allowed] of table) {
    it(label, async () => {
      for (const tool of TOOLS) {
        const result = await run(tool.name, undefined, ctx(tier, surface, over));
        expect(result.ok, tool.name).toBe(allowed(tool.name));
        if (!result.ok) expect([result.error, result.calls], tool.name).toEqual(["no_permission", []]);
      }
    });
  }
  it("한 권한만 있는 사람 — 연차와 교통비는 서로 열리지 않는다", async () => {
    const only = (key: string) => ctx("staff", "admin", { capabilities: ["admin_web.access", key] });
    const open = async (key: string) => {
      const names: string[] = [];
      for (const tool of TOOLS) if ((await run(tool.name, undefined, only(key))).ok) names.push(tool.name);
      return names.sort();
    };
    expect(await open("leave.approve")).toEqual(["leave_approval_queue", "leave_approval_request", "staff_attendance_roster", "staff_leave_balances"]);
    expect(await open("transport.manage")).toEqual(["staff_attendance_roster", "transport_claim", "transport_claims"]);
    expect(await open("attendance.manage")).toEqual(["attendance_correction_requests", "attendance_record_history", "attendance_review_overview", "staff_attendance_month", "staff_attendance_roster"]);
  });
  it("DB 가 권한 없다고 하면 no_permission — 세션이 옛 값이어도", async () => {
    const denied = async () => ({ error: "no_permission", ok: false });
    const over = Object.fromEntries(["attendanceReview", "attendanceRoster", "attendanceStaff", "leaveBalances", "leaveQueue", "leaveRequest", "pendingCorrections", "recordHistory", "transportMonth"].map((name) => [name, denied]));
    for (const tool of TOOLS) expect((await run(tool.name, undefined, ctx(), over)).error, tool.name).toBe("no_permission");
  });
  it("읽기가 실패하면 failed — 「없음」 이 아니다", async () => {
    const boom = async () => Promise.reject(new Error("boom"));
    const over = Object.fromEntries(["attendanceReview", "attendanceRoster", "attendanceStaff", "leaveBalances", "leaveQueue", "leaveRequest", "pendingCorrections", "recordHistory", "transportMonth"].map((name) => [name, boom]));
    for (const tool of TOOLS) expect((await run(tool.name, undefined, ctx(), over)).error, tool.name).toBe("failed");
    expect((await run("staff_attendance_month", undefined, ctx(), { staffAttendanceMonth: boom })).error).toBe("failed");
    expect((await run("transport_claim", undefined, ctx(), { transportClaim: boom })).error).toBe("failed");
  });
});

describe("입력", () => {
  it("모르는 열쇠 · 틀린 날짜 · 달 · id 는 읽기 전에 거절", async () => {
    const bad: [string, Record<string, unknown>][] = [
      ...TOOLS.map((tool): [string, Record<string, unknown>] => [tool.name, { ...INPUT[tool.name], organizationId: ID(9) }]),
      ["staff_attendance_roster", { date: "2026-02-30" }],
      ["attendance_review_overview", { month: "2026-13" }],
      ["attendance_review_overview", { month: "2027-01" }],
      ["attendance_review_overview", { month: "2020-01" }],
      ["staff_attendance_month", {}],
      ["staff_attendance_month", { staff: " " }],
      ["staff_attendance_month", { staff: "민수", staffId: ID(2) }],
      ["staff_attendance_month", { staffId: "2" }],
      ["staff_attendance_month", { month: "2027-01", staff: "민수" }],
      ["attendance_correction_requests", { requestId: "x" }],
      ["attendance_record_history", {}],
      ["attendance_record_history", { recordId: "x" }],
      ["leave_approval_queue", { status: "draft" }],
      ["leave_approval_queue", { from: "2026-12-30", to: "2026-12-28" }],
      ["leave_approval_queue", { from: "2026-02-30" }],
      ["leave_approval_queue", { to: "2026-12-28" }],
      ["leave_approval_request", {}],
      ["staff_leave_balances", { staffId: "x" }],
      ["transport_claims", { status: "paid" }],
      ["transport_claims", { month: "2027-02" }],
      ["transport_claim", { month: "2026-12" }],
    ];
    for (const [name, input] of bad) {
      const result = await run(name, input);
      expect([result.error, result.calls], `${name} ${JSON.stringify(input)}`).toEqual(["invalid_input", []]);
    }
  });
  it("교통비는 화면처럼 다음 달까지 받는다", async () => {
    expect((await run("transport_claims", { month: "2027-01" })).ok).toBe(true);
  });
});

describe("이름", () => {
  const PERSON_TOOLS = ["staff_attendance_month", "staff_leave_balances", "transport_claim"];
  it("같은 이름이 여럿이면 후보와 id 를 돌려주고 아무도 고르지 않는다", async () => {
    for (const name of PERSON_TOOLS) {
      const result = await run(name, { staff: "안나" });
      expect(result.data, name).toMatchObject({ candidates: [{ name: "안나", staffId: ID(3) }, { name: "안나", staffId: ID(4) }], candidatesOmitted: 0, staffAmbiguous: true });
      expect(result.calls, name).toHaveLength(1);
    }
  });
  it("후보의 id 로 다시 고른다 · 목록에 없는 id(다른 회사)는 not_found", async () => {
    for (const name of PERSON_TOOLS) {
      expect((await run(name, { staffId: ID(3) })).ok, name).toBe(true);
      expect((await run(name, { staffId: ID(99) })).error, name).toBe("not_found");
    }
  });
  it("정확히 같은 이름이 먼저, 없으면 포함 — 못 찾으면 이름만", async () => {
    expect((await run("staff_attendance_month", { staff: "마리아" })).data).toMatchObject({ staff: "안나마리아" });
    const none = await run("staff_attendance_month", { staff: "철수" });
    expect(none.data).toMatchObject({ staffNotFound: true });
    expect(JSON.stringify(none.data)).not.toContain(ID(2));
  });
});

describe("근태의 오늘 — 회사 시간대가 아니라 근태 운영일", () => {
  it("LA 12/31 · 오클랜드 1/1 에도 기본 달과 받는 달은 근태 기준", async () => {
    // LA 회사: 회사 달력은 아직 12/31, 근태는 이미 1/1.
    const la = { ...ctx(), today: "2026-12-31" };
    const jan = { attendanceToday: async () => "2027-01-01" };
    for (const name of ["attendance_review_overview", "staff_attendance_month", "transport_claims", "transport_claim"]) {
      expect((await run(name, undefined, la, jan)).data.month, name).toBe("2027-01");
      expect((await run(name, { ...INPUT[name], month: "2027-01" }, la, jan)).ok, name).toBe(true);
    }
    // 오클랜드 회사: 회사 달력은 1/1, 근태는 아직 12/31.
    const auckland = { ...ctx(), today: "2027-01-01" };
    const dec = { attendanceToday: async () => "2026-12-31" };
    for (const name of ["attendance_review_overview", "staff_attendance_month", "transport_claims", "transport_claim"]) expect((await run(name, undefined, auckland, dec)).data.month, name).toBe("2026-12");
    expect((await run("attendance_review_overview", { month: "2027-01" }, auckland, dec)).error).toBe("invalid_input");
    expect((await run("transport_claims", { month: "2027-02" }, auckland, dec)).error).toBe("invalid_input");
  });
});

describe("신청 줄의 이름", () => {
  const empty = { leaveQueue: async () => ({ ok: true, rows: [], summary: { approvedThisWeekCount: 0, overBalanceName: "", pendingCount: 0, pendingDays: 0 }, total: 0 }), pendingCorrections: async () => ({ ok: true, rows: [], total: 0 }) };
  it("모르는 이름은 「0건」 이 아니라 staffNotFound", async () => {
    for (const name of ["leave_approval_queue", "attendance_correction_requests"]) {
      const result = await run(name, { staff: "철수" }, ctx(), empty);
      expect(result.data, name).toMatchObject({ candidates: [{ name: "민수" }, { name: "안나" }], staffNotFound: true });
      expect(result.data, name).not.toHaveProperty("total");
    }
  });
  it("아는 이름(퇴사자 포함)이면 0건", async () => {
    for (const name of ["leave_approval_queue", "attendance_correction_requests"]) {
      expect((await run(name, { staff: "민수" }, ctx(), { ...empty, requestStaff: async () => ({ known: true, ok: true, staff: ["안나"] }) })).data, name).toMatchObject({ total: 0 });
    }
  });
});

describe("날짜로 묻는 휴가", () => {
  it("범위를 주면 승인된 것이 기본, to 를 안 주면 하루", async () => {
    const seen: unknown[] = [];
    const leaveQueue = async (_s: unknown, args: unknown) => (seen.push(args), { ok: true, rows: [leaveRow(1)], summary: { approvedThisWeekCount: 0, overBalanceName: "", pendingCount: 0, pendingDays: 0 }, total: 1 });
    expect((await run("leave_approval_queue", { from: "2026-12-25" }, ctx(), { leaveQueue })).data).toMatchObject({ from: "2026-12-25", status: "approved", to: "2026-12-25" });
    await run("leave_approval_queue", { from: "2026-12-21", status: "pending", to: "2026-12-27" }, ctx(), { leaveQueue });
    expect(seen).toMatchObject([{ group: "approved", range: { from: "2026-12-25", to: "2026-12-25" } }, { group: "pending", range: { from: "2026-12-21", to: "2026-12-27" } }]);
  });
});

describe("상한 — 보인 줄 + 나머지 = 전체", () => {
  const many = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
  it("목록마다", async () => {
    const people = many(130, (i) => ({ breakMinutes: 0, clockIn: "09:00", clockOut: null, name: `직원${i}`, noClockOut: true, onBreak: false, site: "", start: null, status: "working" }));
    const roster = await run("staff_attendance_roster", {}, ctx(), { attendanceRoster: async () => ({ counts: { done: 0, needs_review: 0, on_break: 0, total: 130, void: 0, working: 130 }, date: TODAY, ok: true, operatingToday: TODAY, people, readCapped: false, tracksLateness: false }) });
    expect((roster.data.people as unknown[]).length + (roster.data.peopleOmitted as number)).toBe(130);
    expect(roster.data.noClockOutCount).toBe(130);
    const review = await run("attendance_review_overview", {}, ctx(), { attendanceReview: async () => ({ needsReview: 75, noClockOut: 75, noClockOutRecords: many(30, (i) => ({ clockIn: null, date: "2026-12-20", name: "a", recordId: ID(i) })), ok: true, pendingCorrections: 0, readCapped: false, records: many(30, (i) => ({ clockIn: null, clockOut: null, date: "2026-12-20", manual: false, name: "a", recordId: ID(i), reviewState: "review_required" })) }) });
    expect(review.data.needsReview).toBe(75);
    expect((review.data.records as unknown[]).length + (review.data.recordsOmitted as number)).toBe(75);
    expect((review.data.noClockOutRecords as unknown[]).length + (review.data.noClockOutOmitted as number)).toBe(75);
    const corrections = await run("attendance_correction_requests", {}, ctx(), { pendingCorrections: async () => ({ ok: true, rows: many(200, (i) => correction(i)), total: 230 }) });
    expect(corrections.data.total).toBe(230);
    expect((corrections.data.requests as unknown[]).length + (corrections.data.omitted as number)).toBe(230);
    const leave = await run("leave_approval_queue", {}, ctx(), { leaveQueue: async () => ({ ok: true, rows: many(20, (i) => leaveRow(i)), summary: { approvedThisWeekCount: 0, overBalanceName: "", pendingCount: 45, pendingDays: 45 }, total: 45 }) });
    expect((leave.data.requests as unknown[]).length + (leave.data.omitted as number)).toBe(45);
    const balances = await run("staff_leave_balances", {}, ctx(), { leaveBalances: async () => ({ ok: true, rows: many(77, (i) => balance(i, `직원${i}`)) }) });
    expect((balances.data.staff as unknown[]).length + (balances.data.staffOmitted as number)).toBe(77);
    const claims = await run("transport_claims", {}, ctx(), { transportMonth: async () => ({ currencyCode: "USD", kpi: { approved: 0, missingReceipts: 0, pendingReview: 88, submittedTotal: 0 }, ok: true, readCapped: false, rows: many(88, (i) => claimRow(i, `직원${i}`)) }) });
    expect((claims.data.claims as unknown[]).length + (claims.data.claimsOmitted as number)).toBe(88);
    for (const result of [roster, review, corrections, leave, balances, claims]) expect(JSON.stringify(result.data).length).toBeLessThan(20_000);
  });
});

describe("연차 · 교통비의 값", () => {
  it("기준값이 없는 사람은 남은 날을 0 으로 적지 않는다", async () => {
    const result = await run("staff_leave_balances", { staff: "안나" }, ctx(), { leaveBalances: async () => ({ ok: true, rows: [balance(3, "안나", { granted: 0, ready: false, used: 0 })] }) });
    expect(result.data.staff).toEqual([{ name: "안나", status: "not_set" }]);
  });
  it("남은 날 = 부여 − 사용(화면의 식)", async () => {
    const result = await run("staff_leave_balances", { staff: "민수" });
    expect(result.data.staff).toEqual([{ granted: 10, name: "민수", remaining: 7, status: "ok", used: 3 }]);
  });
  it("「확인할 것」 = 제출 + 검토 중", async () => {
    const result = await run("transport_claims", { status: "waiting" });
    expect(result.data).toMatchObject({ currencyCode: "USD", pendingReview: 1 });
    expect((result.data.claims as { name: string }[]).map((row) => row.name)).toEqual(["민수", "안나"]);
  });
  it("「아직 안 낸 사람」 = 신청서 없음 + 작성 중(화면의 미제출)", async () => {
    const rows = [claimRow(2, "민수"), claimRow(3, "안나", { status: "draft" }), claimRow(5, "마리아", { itemCount: 0, status: "none", total: 0 })];
    const result = await run("transport_claims", { status: "not_submitted" }, ctx(), { transportMonth: async () => ({ currencyCode: "USD", kpi: { approved: 0, missingReceipts: 1, pendingReview: 1, submittedTotal: 900 }, ok: true, readCapped: false, rows }) });
    expect((result.data.claims as { name: string }[]).map((row) => row.name)).toEqual(["안나", "마리아"]);
    expect(result.data).toMatchObject({ notSubmittedCount: 2, total: 2 });
  });
  it("검토 메모는 돌려보낸 상태일 때만", async () => {
    for (const [status, shown] of [["changes_requested", true], ["rejected", true], ["approved", false], ["submitted", false], ["reviewing", false]] as const) {
      const result = await run("transport_claim", { staff: "민수" }, ctx(), { transportClaim: async () => ({ itemCount: 0, items: [], ok: true, readCapped: false, reviewedAt: null, reviewerName: "", reviewNote: "다시 올려 주세요", status, submittedAt: null }) });
      expect(JSON.stringify(result.data).includes("다시 올려 주세요"), status).toBe(shown);
    }
  });
  it("보너스 연차 = 부여 − 사용", async () => {
    const result = await run("staff_leave_balances", { staff: "민수" }, ctx(), { leaveBalances: async () => ({ ok: true, rows: [balance(2, "민수", { bonusGranted: 5, bonusUsed: 2 })] }) });
    expect(result.data.staff).toMatchObject([{ bonusRemaining: 3 }]);
  });
  it("달 기록 · 교통비 항목 · 이력의 나머지 수", async () => {
    const record = (i: number) => ({ breaks: "00:00", clockIn: "09:00", clockOut: "18:00", date: "2026-12-01", inProgress: false, issue: "none", recordId: ID(i), reviewState: "normal", site: "", status: "completed", worked: "09:00" });
    const month = await run("staff_attendance_month", undefined, ctx(), { staffAttendanceMonth: async () => ({ ok: true, recognized: { status: "all", time: "1:00" }, records: Array.from({ length: 70 }, (_, i) => record(i)), stats: { doneSessions: 70, issueSessions: 0, totalDays: 30 }, workedTime: "630:00" }) });
    expect((month.data.records as unknown[]).length + (month.data.recordsOmitted as number)).toBe(70);
    const item = { amount: 1, date: "2026-12-01", entryMode: "manual", note: "", place: "", receiptCount: 1 };
    const claim = await run("transport_claim", undefined, ctx(), { transportClaim: async () => ({ itemCount: 55, items: Array.from({ length: 55 }, () => item), ok: true, readCapped: false, reviewedAt: null, reviewerName: "", reviewNote: "", status: "submitted", submittedAt: null }) });
    expect((claim.data.items as unknown[]).length + (claim.data.itemsOmitted as number)).toBe(55);
    const history = await run("attendance_record_history", undefined, ctx(), { recordHistory: async () => ({ date: "2026-12-20", entries: Array.from({ length: 27 }, () => ({ action: "a", at: "x", by: "b", changes: [], reason: "" })), name: "민수", ok: true }) });
    expect((history.data.entries as unknown[]).length + (history.data.omitted as number)).toBe(27);
  });
  it("정정 요청 200건 밖은 못 찾았다고 알린다 · 명단은 퇴근이 안 찍힌 사람 먼저", async () => {
    const corr = await run("attendance_correction_requests", { staff: "민수" }, ctx(), { pendingCorrections: async () => ({ ok: true, rows: [correction(1)], total: 230 }) });
    expect(corr.data).toMatchObject({ searchedNewestOnly: true, total: 1 });
    expect((await run("attendance_correction_requests", { staff: "민수" })).data).not.toHaveProperty("searchedNewestOnly");
    const man = (name: string, noClockOut: boolean) => ({ breakMinutes: 0, clockIn: "09:00", clockOut: null, name, noClockOut, onBreak: false, site: "", start: null, status: "done" });
    const roster = await run("staff_attendance_roster", {}, ctx(), { attendanceRoster: async () => ({ counts: {}, date: TODAY, ok: true, operatingToday: TODAY, people: [man("가", false), man("나", true)], readCapped: false, tracksLateness: false }) });
    expect((roster.data.people as { name: string }[]).map((row) => row.name)).toEqual(["나", "가"]);
  });
  it("글 · 이름이 나가는 도구마다 materialNote", async () => {
    for (const tool of TOOLS) expect((await run(tool.name)).data, tool.name).toHaveProperty("materialNote");
  });
  it("그 달 신청서가 없으면 없다고 한다(오류가 아니다)", async () => {
    const result = await run("transport_claim", { staffId: ID(4) }, ctx(), { transportClaim: async () => ({ error: "not_found", ok: false }) });
    expect(result.data).toMatchObject({ exists: false, staff: "안나" });
  });
});

describe("근거 칩", () => {
  it("아는 종류 · 저장 검사를 통과 · 대시보드는 /admin, 모바일은 /mobile 만", async () => {
    for (const tool of TOOLS) {
      const { evidence } = await run(tool.name);
      expect(evidence.length, tool.name).toBeGreaterThan(0);
      expect(normalizeYuraEvidence(evidence), tool.name).toEqual(evidence);
      for (const item of evidence as unknown as { href: string; kind: string }[]) {
        expect(YURA_CHAT_EVIDENCE_KINDS).toContain(item.kind);
        expect(item.href).toMatch(/^\/admin\/attendance\//);
      }
    }
    const mobile = await run("staff_attendance_roster", {}, ctx("manager", "mobile"));
    expect(mobile.evidence).toEqual([{ href: "/mobile/attendance/roster", kind: "attendance", label: TODAY, params: { date: TODAY } }]);
  });
  it("도구마다 「찾아보는 중」 문구가 있다", () => {
    for (const tool of TOOLS) expect(YURA_CHAT_TOOL_NAMES).toContain(tool.name);
  });
});

describe("묶음 고르기", () => {
  const levels = resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true });
  const pick = (question: string, tier: Tier = "admin", surface: "admin" | "mobile" = "admin", old = false, path?: string) => {
    const loadable = loadableYuraBundles({ levels, session: session(tier, { enabledFeatures: ["tasks", "work_report", "suggestions"] }), surface });
    return pickYuraBundles({ context: path ? { kind: "page", path } : null, question }, old ? loadable.filter((bundle) => !NEW_KEYS.includes(bundle.key)) : loadable);
  };
  const HITS: [string, string[]][] = [
    ["지금 누가 출근했어?", ["attendance_roster"]],
    ["어제 퇴근 안 찍은 사람?", ["attendance_roster"]],
    ["오늘 출근한 직원 몇 명이야?", ["attendance_roster"]],
    ["민수 이번 달 근태", ["attendance_admin"]],
    ["승인할 정정 · 연차 있어?", ["attendance_admin", "leave_transport_admin"]],
    ["승인할 거 있어?", ["attendance_admin", "leave_transport_admin"]],
    ["안나 연차 며칠 남았어?", ["leave_transport_admin"]],
    ["교통비 확인할 거 있어?", ["leave_transport_admin"]],
    ["今誰が出勤してる？", ["attendance_roster"]],
    ["昨日退勤を打刻していない人は？", ["attendance_roster"]],
    ["田中さんの今月の勤怠", ["attendance_admin"]],
    ["承認待ちの有給申請はある？", ["leave_transport_admin"]],
    ["내가 승인할 연차 있어?", ["leave_transport_admin"]],
    ["내 팀 근태", ["attendance_admin"]],
    ["예약 많은 날에 휴가인 직원 있어?", ["leave_transport_admin"]],
    ["주문 담당 민수 연차", ["leave_transport_admin"]],
    ["답변 안 한 연차 신청", ["leave_transport_admin"]],
    ["근태 정정 요청에 답변해야 할 거", ["attendance_admin"]],
    ["予約が多い日に休暇のスタッフはいる？", ["leave_transport_admin"]],
    ["注文担当の田中さんの有給", ["leave_transport_admin"]],
    ["まだ返信していない休暇申請", ["leave_transport_admin"]],
    ["勤怠の修正申請で回答が必要なもの", ["attendance_admin"]],
    ["Any leave requests during the busy booking week?", ["leave_transport_admin"]],
    ["Attendance corrections during the reservation rush", ["attendance_admin"]],
    ["안나 어제 퇴근 찍었어?", ["attendance_roster"]],
    ["민수 이번 달 며칠 일했어?", ["attendance_admin"]],
    ["오늘 누가 쉬어?", ["leave_transport_admin"]],
    ["田中さんは昨日退勤した？", ["attendance_roster"]],
    ["田中さんは今月何日働いた？", ["attendance_admin"]],
    ["今日休みの人は？", ["leave_transport_admin"]],
    ["Who is off today?", ["leave_transport_admin"]],
    ["Did Anna clock out yesterday?", ["attendance_roster"]],
    ["내 직원들 연차 보여줘", ["leave_transport_admin"]],
    ["제가 봐야 할 정정 요청 있어요?", ["attendance_admin"]],
    ["안나 지금 출근했어?", ["attendance_roster"]],
    ["오늘 몇 명 출근했어?", ["attendance_roster"]],
    ["이번 주 누가 휴가야?", ["leave_transport_admin"]],
    ["私のチームの勤怠", ["attendance_admin"]],
    ["私のスタッフの有給", ["leave_transport_admin"]],
    ["私が確認すべき修正申請はある？", ["attendance_admin"]],
    ["田中さんは今出勤してる？", ["attendance_roster"]],
    ["今日何人出勤した？", ["attendance_roster"]],
    ["my team's attendance", ["attendance_admin"]],
    ["My staff's leave balance", ["leave_transport_admin"]],
    ["I want to see pending leave requests", ["leave_transport_admin"]],
    ["Is Anna clocked in now?", ["attendance_roster"]],
    ["How many people clocked in today?", ["attendance_roster"]],
    ["Who is on leave this week?", ["leave_transport_admin"]],
    ["私が承認する休暇申請ある？", ["leave_transport_admin"]],
    ["Any leave requests I need to approve?", ["leave_transport_admin"]],
    ["交通費の確認が必要なものは？", ["leave_transport_admin"]],
    ["Who is clocked in right now?", ["attendance_roster"]],
    ["Who didn't clock out yesterday?", ["attendance_roster"]],
    ["Minsu's attendance this month", ["attendance_admin"]],
    ["Any correction requests to approve?", ["attendance_admin"]],
    ["How many leave days does Anna have left?", ["leave_transport_admin"]],
    ["Any transport claims to review?", ["leave_transport_admin"]],
  ];
  it.each(HITS)("%s", (question, expected) => {
    for (const key of expected) expect(pick(question)).toContain(key);
  });
  it("본인 것(「내 …」)은 새 묶음이 끼지 않고 예전과 같다", () => {
    for (const question of ["내 연차 며칠 남았어?", "내 근태 보여줘", "나 오늘 몇 시에 출근했어?", "내 연차 아직 승인 대기야?", "내 교통비 승인됐어?", "제 정정 요청 어떻게 됐어요?", "私の有給はあと何日？", "私の有給は誰が承認する？", "自分の勤怠", "How many leave days do I have?", "my transport claim", "Did I clock out yesterday?", "나 지금 출근했어?", "내 연차", "私は今出勤してる？", "Am I clocked in? I forgot", "I want to see my leave balance"]) {
      expect(pick(question), question).toEqual(pick(question, "admin", "admin", true));
      expect(pick(question)[0], question).toBe("my_work");
    }
  });
  it("다른 묶음의 질문은 예전과 같다", () => {
    for (const question of ["오늘 청소 배정 누가 했어?", "이번 달 근무 신청 현황", "내일 근무 시간표", "오늘 나 뭐 해야 해?", "민수한테 준 할 일", "오늘 체크인 몇 건이야?", "승인 안 된 예약 있어?", "손님이 교통비를 물어봤어", "이번 달 매출", "안 읽은 공지", "주문 승인할 거 있어?", "今日の清掃の割り当て", "ゲストに交通費を聞かれた", "Show me the cleaning roster", "Who is assigned to room 201?", "guest asked about transport", "What are my tasks today?"]) {
      const before = pick(question, "admin", "admin", true);
      const after = pick(question);
      expect(after.slice(0, before.length), question).toEqual(before);
    }
    for (const question of ["오늘 청소 배정 누가 했어?", "손님이 교통비를 물어봤어", "오늘 체크인 몇 건이야?", "오늘 나 뭐 해야 해?"]) expect(pick(question), question).toEqual(pick(question, "admin", "admin", true));
  });
  it("근태 · 연차 · 교통비가 아닌 「승인 · 정정」 에는 끼지 않는다", () => {
    for (const question of ["제안 승인할 거 있어?", "AI 답변 승인할 거 있어?", "요금 정정해야 해?", "휴가철 예약률", "休暇シーズンの稼働率", "손님 예약에 교통비 안내했어?", "예약 승인할 거 있어?", "提案で承認待ちのもの", "AIの返信で承認するもの", "料金の承認待ち", "Any suggestions to approve?", "AI replies pending approval", "Any prices to approve?", "Bookings waiting for approval"]) {
      expect(pick(question).filter((key) => NEW_KEYS.includes(key)), question).toEqual([]);
    }
  });
  it("매니저 · 스태프 · 모바일에는 볼 수 있는 묶음 이름만 있다", () => {
    const names = (tier: Tier, surface: "admin" | "mobile") => loadableYuraBundles({ levels, session: session(tier), surface }).map((bundle) => bundle.key).filter((key) => NEW_KEYS.includes(key));
    expect(names("admin", "admin")).toEqual(NEW_KEYS);
    expect(names("admin", "mobile")).toEqual(["attendance_roster"]);
    expect(names("manager", "admin")).toEqual(["attendance_roster"]);
    expect(names("staff", "admin")).toEqual([]);
    expect(names("staff", "mobile")).toEqual([]);
  });
  it("권한 없는 사람의 질문은 예전과 같다 — 새 묶음이 my_work 를 바꾸지 않는다", () => {
    for (const [question] of HITS) expect(pick(question, "staff", "mobile"), question).toEqual(pick(question, "staff", "mobile", true));
  });
  it("그 화면에서 물으면 싣되 다른 묶음의 자리를 뺏지 않는다", () => {
    expect(pick("이거 뭐야?", "admin", "admin", false, "/admin/attendance/leave")).toEqual(["leave_transport_admin"]);
    expect(pick("이거 뭐야?", "admin", "admin", false, "/admin/attendance/queue")).toEqual(["attendance_admin"]);
    expect(pick("이거 뭐야?", "manager", "admin", false, "/admin/attendance/roster")).toEqual(["attendance_roster"]);
    expect(pick("오늘 청소 몇 개 남았어?", "admin", "admin", false, "/admin/attendance/leave")).toContain("cleaning");
  });
});
