/**
 * 유라 관리자 근태 · 연차 · 교통비(Y5-7a) — 화면 본체를 대역하지 않고 가짜 DB 위에서 도구를 돌려 화면 값과 비교한다.
 * 문서 51c 「Y5-7a 에서 정한 세부」. 도구 쪽 규칙(입력 · 상한 · 묶음 고르기)은 `yura-attendance-admin.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { db, fakeClient, resetDb, type FakeCall } from "./yura-fake-db";

const now = vi.hoisted(() => ({ session: null as unknown, today: "" }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient(false) }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => now.session, hasOrganizationContext: () => true }));
vi.mock("@/lib/transport-receipt-storage", () => ({ signTransportReceiptPaths: async (_s: unknown, paths: string[]) => ({ urlByPath: new Map(paths.map((path) => [path, `https://signed.example/${path}`])) }) }));
// 가리기 쪽이 끌어오는 무관한 모듈만 대역.
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingNames: async () => new Map() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ currencyCode: "USD", timezone: "America/Los_Angeles" }) }));
vi.mock("@/lib/notifications/create", () => ({ createNotification: async () => void db.writes.push("notification") }));

import { computeCapabilities } from "@/lib/capabilities-server";
import { attendanceAdminLoaders } from "@/lib/ai-yura/chat/attendance-admin-loaders";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { getAdminAttendanceOverview, getAdminAttendanceTransport, getAdminStaffDetail } from "@/lib/admin-attendance";
import { listAdminLeaveBalances } from "@/lib/annual-leave-admin-server";
import { getAdminLeaveQueue } from "@/lib/annual-leave-approvals-server";
import { getAttendanceRoster } from "@/lib/attendance-roster";

const TOOLS = YURA_BUNDLES.filter((bundle) => ["attendance_roster", "attendance_admin", "leave_transport_admin"].includes(bundle.key)).flatMap((bundle) => bundle.tools);
const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BOSS, MGR, STAFF, MINSU, ANNA, ANNA2, STRANGER] = [1, 2, 3, 4, 5, 6, 7].map(ID) as [string, string, string, string, string, string, string];
const TODAY = "2026-12-25";
const jst = (date: string, hm: string) => new Date(`${date}T${hm}:00+09:00`).toISOString();

type Tier = "admin" | "manager" | "staff";
const sessionOf = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: { admin: BOSS, manager: MGR, staff: STAFF }[tier], preferredLanguage: "ko" }, ...over });
type Out = { ok: boolean; error?: string; data: Record<string, unknown>; evidence: unknown[] };
const run = async (name: string, input: Record<string, unknown> = {}, session: unknown = sessionOf("admin")) => {
  now.session = session;
  return (await runYuraTool(name, input, { context: null, session, surface: "admin", today: now.today || TODAY } as never, attendanceAdminLoaders as never, TOOLS)) as unknown as Out;
};
const ok = async (name: string, input: Record<string, unknown> = {}) => {
  const result = await run(name, input);
  expect(result.ok, `${name} ${JSON.stringify(result)}`).toBe(true);
  return result.data;
};

const REC = { annaWorking: ID(101), minsuNoOut: ID(102), minsuDone: ID(103), minsuCorr: ID(104), other: ID(199) };
const REQ = { corr: ID(201), corrOther: ID(299), leave: ID(301), leaveOther: ID(399) };
const SITE = ID(401);
const row = (id: string, user: string, date: string, inHm: string, out: string | null, over: Record<string, unknown> = {}) => ({
  id, organization_id: ORG, user_id: user, operating_date: date, clock_in_at: jst(date, inHm), clock_out_at: out ? jst(date, out) : null, clock_in_site_id: SITE, clock_out_site_id: out ? SITE : null,
  clock_in_method: "gps_qr", clock_out_method: "gps_qr", clock_in_latitude: 12.345678, clock_in_longitude: 98.765432, clock_in_accuracy_m: 77.77, device_info: "DEVICE-XYZ", invalidated_at: null,
  manual_created: false, review_state: "normal", status: out ? "completed" : "open", updated_at: jst(date, inHm), ...over,
});
const leave = (id: string, user: string, name: string, over: Record<string, unknown> = {}) => ({
  id, organization_id: ORG, user_id: user, applicant_name: name, leave_type: "paid", start_date: "2026-12-28", end_date: "2026-12-29", duration_unit: "full", days_count: 2, reason: "가족 행사 https://drive.example/share/abc?key=1",
  emergency_contact: "EMERGENCY +1-415-555-0142", image_urls: ["https://files.example/leave.jpg"], status: "requested", submitted_at: "2026-12-20T01:00:00Z", created_at: "2026-12-20T01:00:00Z", excluded_dates: [], submitted_via: "mobile", ...over,
});

function seed() {
  resetDb();
  const people: [string, string, string, string][] = [[BOSS, "대표", "admin", ORG], [MGR, "매니저", "manager", ORG], [STAFF, "스태프", "staff", ORG], [MINSU, "민수", "staff", ORG], [ANNA, "안나", "staff", ORG], [ANNA2, "안나", "staff", ORG], [STRANGER, "남의직원", "staff", OTHER]];
  db.tables = {
    annual_leave_baselines: [MINSU, ANNA].map((user_id) => ({ base_amount: 10, baseline_date: "2026-04-01", bonus_amount: 2, confirmed_at: "2026-04-01T00:00:00Z", organization_id: ORG, user_id })),
    annual_leave_requests: [
      leave(REQ.leave, ANNA, "안나"),
      leave(ID(302), MINSU, "민수", { status: "approved", start_date: "2026-12-29", end_date: "2026-12-29", days_count: 1 }),
      leave(ID(303), MINSU, "민수", { status: "draft" }),
      leave(REQ.leaveOther, STRANGER, "남의직원", { organization_id: OTHER }),
    ],
    attendance_breaks: [{ ended_at: jst("2026-12-10", "13:00"), organization_id: ORG, session_id: REC.minsuDone, started_at: jst("2026-12-10", "12:00") }, { ended_at: null, organization_id: ORG, session_id: REC.annaWorking, started_at: jst(TODAY, "13:30") }],
    attendance_correction_requests: [
      { created_at: "2026-12-21T01:00:00Z", desired_clock_in_at: null, desired_clock_in_site_id: null, desired_clock_out_at: jst("2026-12-20", "18:00"), desired_clock_out_site_id: null, id: REQ.corr, image_urls: ["https://files.example/corr.jpg"], memo: "퇴근을 깜빡 4471#", organization_id: ORG, reason_type: "missing_clock_out", requested_by_user_id: MINSU, review_comment: null, reviewed_at: null, reviewed_by_user_id: null, session_id: REC.minsuCorr, status: "requested", target_date: null },
      { created_at: "2026-12-21T01:00:00Z", id: REQ.corrOther, organization_id: OTHER, reason_type: "other", requested_by_user_id: STRANGER, session_id: REC.other, status: "requested" },
    ],
    attendance_session_audits: [
      { action_type: "manual_update", actor_user_id: BOSS, after_json: { clock_out_at: jst("2026-12-10", "18:00"), hourly_rate: 1234, clock_in_latitude: 12.345678 }, before_json: { clock_out_at: jst("2026-12-10", "17:00") }, created_at: "2026-12-11T01:00:00Z", id: ID(501), organization_id: ORG, reason: "시계 오류 4471#", session_id: REC.minsuDone },
    ],
    attendance_sessions: [
      row(REC.annaWorking, ANNA, TODAY, "09:00", null),
      row(REC.minsuNoOut, MINSU, "2026-12-24", "09:05", null, { review_state: "review_required", status: "abandoned" }),
      row(REC.minsuDone, MINSU, "2026-12-10", "09:00", "18:00"),
      row(REC.minsuCorr, MINSU, "2026-12-20", "09:00", null, { review_state: "pending_correction" }),
      row(REC.other, STRANGER, TODAY, "08:00", null, { organization_id: OTHER }),
    ],
    attendance_sites: [{ id: SITE, name: "본관", organization_id: ORG, property_id: null }],
    employment_type_history: people.map(([user_id, , , organization_id]) => ({ created_at: "2026-01-01T00:00:00Z", effective_from: "2026-01-01", effective_to: null, employment_type: user_id === ANNA2 ? "hourly" : "salaried", id: `e-${user_id}`, organization_id, user_id })),
    hourly_rate_history: [{ created_at: "2026-01-01T00:00:00Z", effective_from: "2026-01-01", effective_to: null, hourly_rate: 1234, id: "r1", organization_id: ORG, user_id: MINSU }],
    memberships: people.map(([user_id, , tier, organization_id]) => ({ organization_id, status: "active", tier, user_id })),
    platform_admins: [],
    profiles: people.map(([id, name]) => ({ hire_date: "2024-04-01", id, name, phone_number: "+1-415-555-0142" })),
    transport_reimbursement_item_images: [{ created_at: "2026-12-05T00:00:00Z", id: ID(801), item_id: ID(701), organization_id: ORG, sort_order: 0, storage_path: "receipts/hidden-path.jpg" }],
    transport_reimbursement_items: [
      { amount_yen: 520, attendance_session_id: null, created_at: "2026-12-05T00:00:00Z", entry_mode: "manual", id: ID(701), memo: null, organization_id: ORG, property_id: null, report_id: ID(601), room_id: null, sort_order: 0, updated_at: "2026-12-05T00:00:00Z", usage_date: "2026-12-05", user_id: MINSU, work_context: { contextSummary: "본관 → 역" } },
      { amount_yen: 380, attendance_session_id: null, created_at: "2026-12-06T00:00:00Z", entry_mode: "linked", id: ID(702), memo: null, organization_id: ORG, property_id: null, report_id: ID(601), room_id: null, sort_order: 1, updated_at: "2026-12-06T00:00:00Z", usage_date: "2026-12-06", user_id: MINSU, work_context: {} },
    ],
    transport_reimbursement_reports: [{ created_at: "2026-12-05T00:00:00Z", id: ID(601), organization_id: ORG, review_note: null, reviewed_at: null, reviewed_by_user_id: null, status: "submitted", submitted_at: "2026-12-20T00:00:00Z", target_month: "2026-12-01", total_amount_cached: 900, updated_at: "2026-12-20T00:00:00Z", user_id: MINSU }],
  };
}

/** 실패가 숨기 쉬운 값(장소가 바뀐 이력 · 장소 정정 · 검토자 이름 · 늦음)까지 채운 자료. */
const SITE2 = ID(402);
function seedRich() {
  seed();
  const t = db.tables;
  t.attendance_sites!.push({ id: SITE2, name: "별관", organization_id: ORG, property_id: null });
  t.attendance_correction_requests!.push({ ...t.attendance_correction_requests![0]!, created_at: "2026-12-22T01:00:00Z", desired_clock_in_at: jst("2026-12-10", "08:50"), desired_clock_in_site_id: SITE2, desired_clock_out_at: null, id: ID(202), reviewed_by_user_id: MGR, session_id: REC.minsuDone, status: "in_review" });
  t.attendance_session_audits!.push({ ...t.attendance_session_audits![0]!, after_json: { clock_in_site_id: SITE2 }, before_json: { clock_in_site_id: SITE }, id: ID(502) });
  t.transport_reimbursement_reports![0] = { ...t.transport_reimbursement_reports![0]!, review_note: "영수증 보완", reviewed_at: "2026-12-21T00:00:00Z", reviewed_by_user_id: BOSS, status: "changes_requested" };
  t.attendance_org_settings = [{ early_clock_in_block_enabled: true, early_clock_in_open_minutes: 5, late_grace_minutes: 0, organization_id: ORG }];
  t.attendance_sessions![0] = { ...t.attendance_sessions![0]!, first_start_minutes: 520, first_start_source: "assignment" };
}

const ALL: [string, Record<string, unknown>][] = [
  ["staff_attendance_roster", {}],
  ["attendance_review_overview", {}],
  ["staff_attendance_month", { staff: "민수" }],
  ["attendance_correction_requests", {}],
  ["attendance_correction_requests", { requestId: REQ.corr }],
  ["attendance_record_history", { recordId: REC.minsuDone }],
  ["leave_approval_queue", { status: "all" }],
  ["leave_approval_request", { requestId: REQ.leave }],
  ["staff_leave_balances", {}],
  ["transport_claims", {}],
  ["transport_claim", { staff: "민수" }],
];

beforeEach(() => {
  now.today = "";
  seed();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T05:00:00Z"));
});
afterEach(() => {
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  expect(db.writes).toEqual([]);
  vi.useRealTimers();
});

describe("화면 본체와 같은 값", () => {
  it("출근자 명단", async () => {
    const data = await ok("staff_attendance_roster");
    const screen = await getAttendanceRoster(ORG, TODAY, "ko-KR");
    expect(data.counts).toEqual(screen.counts);
    expect(data.people).toEqual([{ breakMinutes: 0, clockIn: "09:00", name: "안나", noClockOut: true, onBreak: true, site: "본관", status: "on_break" }]);
  });
  it("어제 퇴근 안 찍은 사람", async () => {
    const data = await ok("staff_attendance_roster", { date: "2026-12-24" });
    expect(data).toMatchObject({ noClockOutCount: 1, people: [{ clockIn: "09:05", name: "민수", noClockOut: true, status: "needs_review" }] });
  });
  it("개요 — 검토 필요 · 정정 대기 수", async () => {
    const data = await ok("attendance_review_overview");
    const screen = await getAdminAttendanceOverview(sessionOf("admin") as never, "ko-KR", "2026-12");
    expect([data.needsReview, data.pendingCorrections]).toEqual([screen.kpi.reviewSessions, screen.kpi.corrOpen]);
    // 퇴근 누락은 검토 필요가 아닌 줄(정정 대기 · 보통)도 센다. 오늘 근무 중은 아니다.
    expect([data.needsReview, data.pendingCorrections, data.noClockOutCount]).toEqual([1, 1, 2]);
  });
  it("한 직원의 달", async () => {
    const data = await ok("staff_attendance_month", { staff: "민수" });
    const screen = await getAdminStaffDetail(sessionOf("admin") as never, MINSU, "2026-12", "ko-KR");
    expect(data).toMatchObject({ issueRecords: screen.stats.issueSessions, workedDays: 3 });
    expect((data.records as { recordId: string }[]).map((item) => item.recordId)).toEqual(screen.days.flatMap((day) => day.sessions.map((item) => item.sessionId)));
  });
  it("정정 요청 — 목록과 한 건", async () => {
    expect(await ok("attendance_correction_requests")).toMatchObject({ requests: [{ changes: [{ field: "clock_out", from: "—", to: "18:00" }], date: "2026-12-20", name: "민수", requestId: REQ.corr }], total: 1 });
    expect(await ok("attendance_correction_requests", { requestId: REQ.corr })).toMatchObject({ requests: [{ material: { memo: "퇴근을 깜빡 [code]" }, photoCount: 1 }] });
  });
  it("바뀐 이력", async () => {
    const data = await ok("attendance_record_history", { recordId: REC.minsuDone });
    expect(data).toMatchObject({ date: "2026-12-10", staff: "민수", total: 1 });
    expect((data.entries as Record<string, unknown>[])[0]).toMatchObject({ by: "대표", changes: [{ from: "12. 10. 17:00", to: "12. 10. 18:00" }], material: { reason: "시계 오류 [code]" } });
  });
  it("연차 신청 — 목록 · 한 건", async () => {
    const screen = await getAdminLeaveQueue(sessionOf("admin") as never, { statusGroup: "pending" });
    expect(await ok("leave_approval_queue")).toMatchObject({ pendingCount: screen.summary.pendingCount, pendingDays: 2, requests: [{ deductsFrom: "base", leaveType: "paid_leave", name: "안나", requestId: REQ.leave }], total: 1 });
    expect(await ok("leave_approval_request", { requestId: REQ.leave })).toMatchObject({ balance: { overBalance: false }, material: { reason: "가족 행사 drive.example/…" }, overlaps: [{ name: "민수", startDate: "2026-12-29" }], photoCount: 1 });
  });
  it("연차 남은 날", async () => {
    const screen = await listAdminLeaveBalances(sessionOf("admin") as never);
    const data = await ok("staff_leave_balances");
    const minsu = screen.find((item) => item.userId === MINSU)!;
    expect(data.total).toBe(screen.length);
    expect((data.staff as { name: string }[]).find((item) => item.name === "민수")).toMatchObject({ remaining: minsu.grant - minsu.usedBase, used: 1 });
  });
  it("교통비 — 달 · 한 직원", async () => {
    const screen = await getAdminAttendanceTransport(sessionOf("admin") as never, "2026-12", "ko-KR");
    expect(await ok("transport_claims")).toMatchObject({ currencyCode: "USD", missingReceipts: screen.kpi.missingEvidence, pendingReview: 1, submittedTotal: 900, total: screen.rows.length });
    expect(await ok("transport_claim", { staff: "민수" })).toMatchObject({ exists: true, itemCount: 2, items: [{ amount: 520, date: "2026-12-05", receiptCount: 1 }, { amount: 380, date: "2026-12-06", receiptCount: 0 }], missingReceipts: 1, status: "submitted", total: 900 });
  });
});

describe("장소 · 검토자", () => {
  it("장소 정정 · 검토자 이름 · 장소가 바뀐 이력", async () => {
    seedRich();
    expect((await ok("attendance_correction_requests", { requestId: ID(202) })).requests).toMatchObject([{ changes: [{ field: "clock_in", from: "09:00", to: "08:50" }, { field: "site", from: "본관", to: "별관" }], reviewerName: "매니저", status: "in_review" }]);
    expect((await ok("attendance_record_history", { recordId: REC.minsuDone })).entries).toContainEqual(expect.objectContaining({ changes: [expect.objectContaining({ from: "본관", to: "별관" })] }));
    expect(await ok("transport_claim", { staff: "민수" })).toMatchObject({ material: { reviewNote: "영수증 보완" }, reviewerName: "대표" });
  });
});

describe("검사에서 나온 것(2026-12-25)", () => {
  const monthOf = async (staff = "민수") => ok("staff_attendance_month", { staff });
  const hourly = (from: string) => {
    db.tables.employment_type_history = db.tables.employment_type_history!.flatMap((item) =>
      item.user_id !== MINSU ? [item] : from <= "2026-01-01" ? [{ ...item, employment_type: "hourly" }] : [{ ...item, effective_to: "2026-12-14" }, { ...item, effective_from: from, employment_type: "hourly", id: "e-2" }]);
  };
  it("인정 시간 — 월급제는 0:00 이 아니라 해당 없음, 시급제는 그대로, 섞인 달은 일부", async () => {
    db.tables.attendance_sessions!.push(row(ID(110), MINSU, "2026-12-18", "09:00", "17:30"));
    const salaried = await monthOf();
    expect(salaried).toMatchObject({ recognizedTimeStatus: "none", workedTime: "16:30" });
    expect(salaried).not.toHaveProperty("recognizedTime");
    hourly("2026-01-01");
    expect(await monthOf()).toMatchObject({ recognizedTime: "16:30", recognizedTimeStatus: "all", workedTime: "16:30" });
    hourly("2026-12-15");
    // 위에서 이미 시급제로 바꿨으니 다시 만든다.
    seed();
    db.tables.attendance_sessions!.push(row(ID(110), MINSU, "2026-12-18", "09:00", "17:30"));
    hourly("2026-12-15");
    expect(await monthOf()).toMatchObject({ recognizedTime: "8:30", recognizedTimeStatus: "partial", workedTime: "16:30" });
    // 시급이 등록되지 않은 시급제도 월급제와 같은 답 — 시급이 없다는 사실을 드러내지 않는다.
    hourly("2026-01-01");
    db.tables.hourly_rate_history = [];
    expect((await monthOf()).recognizedTimeStatus).toBe("none");
  });
  it("무효 기록은 일한 시간에 넣지 않는다", async () => {
    db.tables.attendance_sessions!.push(row(ID(111), MINSU, "2026-12-19", "09:00", "18:00", { invalidated_at: "2026-12-20T00:00:00Z", status: "invalid" }));
    expect(await monthOf()).toMatchObject({ workedTime: "08:00" });
  });
  it("퇴근 누락 — 보통 상태의 지난 기록도 · 말일도 · 오늘 근무 중과 무효는 아님", async () => {
    vi.setSystemTime(new Date("2027-01-02T05:00:00Z"));
    now.today = "2027-01-02";
    db.tables.attendance_sessions = [
      row(ID(120), MINSU, "2026-12-31", "09:00", null),
      row(ID(121), ANNA, "2026-12-01", "09:10", null, { status: "abandoned" }),
      row(ID(122), ANNA, "2026-12-05", "09:00", null, { invalidated_at: "x", status: "invalid" }),
      row(ID(123), MINSU, "2027-01-02", "09:00", null),
      row(ID(124), MINSU, "2026-11-30", "09:00", null),
      row(ID(125), STRANGER, "2026-12-31", "09:00", null, { organization_id: OTHER }),
      row(ID(126), MINSU, "2026-12-31", "09:00", "18:00", { review_state: "review_required" }),
      row(ID(127), STRANGER, "2026-12-31", "09:00", "18:00", { organization_id: OTHER, review_state: "review_required" }),
    ];
    const december = await ok("attendance_review_overview", { month: "2026-12" });
    expect(december).toMatchObject({ needsReview: 1, noClockOutCount: 2, noClockOutRecords: [{ clockIn: "09:00", date: "2026-12-31", name: "민수" }, { clockIn: "09:10", date: "2026-12-01", name: "안나" }] });
    expect(await ok("attendance_review_overview", { month: "2027-01" })).toMatchObject({ noClockOutCount: 0 });
    now.today = "";
  });
  it("오늘 근무 중인 기록은 문제가 아니다 — 표시와 수가 맞는다", async () => {
    const screen = await getAdminStaffDetail(sessionOf("admin") as never, ANNA, "2026-12", "ko-KR");
    expect(screen.stats.issueSessions).toBe(1);
    const data = await ok("staff_attendance_month", { staffId: ANNA });
    expect(data).toMatchObject({ issueRecords: 0, records: [{ inProgress: true, status: "open" }] });
    expect((data.records as object[])[0]).not.toHaveProperty("issue");
    // 지난날의 열린 기록은 그대로 누락이다.
    const minsu = await monthOf();
    expect((minsu.records as { issue?: string }[]).filter((item) => item.issue)).toHaveLength(minsu.issueRecords as number);
  });
  it("오늘 근무 중이면서 검토가 필요하면 그 문제는 남는다", async () => {
    db.tables.attendance_sessions![0]!.review_state = "review_required";
    expect(await ok("staff_attendance_month", { staffId: ANNA })).toMatchObject({ issueRecords: 1, records: [{ inProgress: true, issue: "abnormal" }] });
  });
  it("교통비 항목이 한 번에 읽는 줄을 넘으면 틀린 수를 말하지 않는다", async () => {
    db.maxRows = 8;
    const base = db.tables.transport_reimbursement_items![0]!;
    db.tables.transport_reimbursement_items = Array.from({ length: 11 }, (_, i) => ({ ...base, id: ID(7000 + i), sort_order: i }));
    const claims = await ok("transport_claims");
    expect(claims).toMatchObject({ readCapped: true, submittedTotal: 900 });
    expect(JSON.stringify(claims)).not.toMatch(/missingReceipts|itemCount/);
    const claim = await ok("transport_claim", { staff: "민수" });
    expect(claim).toMatchObject({ itemCount: 11, itemsOmitted: 3, readCapped: true, total: 900 });
    expect(claim).not.toHaveProperty("missingReceipts");
  });
  it("이름 — 처음 듣는 이름은 staffNotFound, 떠난 사람도 신청이 있었으면 0건", async () => {
    db.tables.memberships = db.tables.memberships!.filter((item) => item.user_id !== MINSU);
    for (const name of ["leave_approval_queue", "attendance_correction_requests"]) {
      expect(await ok(name, { staff: "철수" }), name).toMatchObject({ staffNotFound: true });
      expect(await ok(name, { staff: "남의직원" }), name).toMatchObject({ staffNotFound: true });
    }
    expect(await ok("leave_approval_queue", { staff: "민수" })).toMatchObject({ total: 0 });
    db.tables.attendance_correction_requests![0]!.status = "approved";
    expect(await ok("attendance_correction_requests", { staff: "민수" })).toMatchObject({ total: 0 });
  });
  it("날짜로 묻는 휴가 — 겹치는 것만, 시작일 순", async () => {
    db.tables.annual_leave_requests!.push(leave(ID(310), ANNA, "안나", { end_date: "2027-01-03", start_date: "2026-12-26", status: "approved" }), leave(ID(311), MGR, "매니저", { end_date: "2026-12-20", start_date: "2026-12-20", status: "approved" }));
    const data = await ok("leave_approval_queue", { from: "2026-12-29", to: "2026-12-31" });
    expect((data.requests as { requestId: string }[]).map((item) => item.requestId)).toEqual([ID(310), ID(302)]);
    expect(await ok("leave_approval_queue", { from: "2026-12-21" })).toMatchObject({ requests: [], total: 0 });
  });
  it("겹치는 휴가 — 본인의 다른 신청을 가르고, 10건 넘으면 나머지 수", async () => {
    db.tables.annual_leave_requests!.push(leave(ID(320), ANNA, "안나", { start_date: "2026-12-29", end_date: "2026-12-30" }), leave(ID(321), ANNA2, "안나", { start_date: "2026-12-28", end_date: "2026-12-28" }));
    const overlaps = (await ok("leave_approval_request", { requestId: REQ.leave })).overlaps as { name: string; sameApplicant?: boolean; startDate: string }[];
    expect(overlaps.map((item) => [item.name, item.startDate, item.sameApplicant ?? false])).toEqual([["안나", "2026-12-28", false], ["민수", "2026-12-29", false], ["안나", "2026-12-29", true]]);
    for (let i = 0; i < 12; i += 1) db.tables.annual_leave_requests!.push(leave(ID(330 + i), MGR, "매니저"));
    db.tables.annual_leave_requests!.push(leave(ID(350), STRANGER, "남의직원", { organization_id: OTHER }));
    expect(await ok("leave_approval_request", { requestId: REQ.leave })).toMatchObject({ overlapsOmitted: 5 });
  });
  it("하루 여러 근무 · 무효 · 쉬는 시간 · 앞 근무의 퇴근 누락", async () => {
    const day = "2026-12-23";
    db.tables.attendance_sessions!.push(row(ID(130), MINSU, day, "08:00", null, { review_state: "review_required", status: "abandoned" }), row(ID(131), MINSU, day, "13:00", "18:00"), row(ID(132), ANNA, day, "09:00", "18:00"), row(ID(133), ANNA, day, "07:00", null, { invalidated_at: "2026-12-24T00:00:00Z", status: "invalid" }));
    db.tables.attendance_breaks!.push({ ended_at: jst(day, "12:45"), organization_id: ORG, session_id: ID(132), started_at: jst(day, "12:00") });
    const data = await ok("staff_attendance_roster", { date: day });
    const people = data.people as { name: string; noClockOut?: boolean; breakMinutes: number }[];
    expect(data.noClockOutCount).toBe(1);
    expect(people.map((item) => [item.name, item.noClockOut ?? false])).toEqual([["민수", true], ["안나", false]]);
    expect(people.find((item) => item.name === "안나")!.breakMinutes).toBe(45);
  });
});

/**
 * 두 회사에 다 있는 직원 — 다른 회사의 줄이 같은 사람 · 같은 날 · 같은 기록에 걸려 있어도 섞이지 않는다.
 * 서비스 권한으로 읽으므로 회사 조건이 유일한 벽이다.
 */
describe("두 회사 소속 직원", () => {
  const foreign = { organization_id: OTHER };
  function seedTwo() {
    seedRich();
    const t = db.tables;
    t.memberships!.push({ ...foreign, status: "active", tier: "staff", user_id: MINSU }, { ...foreign, status: "active", tier: "staff", user_id: ANNA });
  }
  it("다른 회사 줄을 더해도 답이 글자까지 같다", async () => {
    for (const [name, input] of ALL) {
      seedTwo();
      const base = JSON.stringify(await ok(name, input));
      const t = db.tables;
      const day = String((t.attendance_sessions![2] as { operating_date: string }).operating_date);
      t.attendance_sessions!.push(row(ID(140), MINSU, TODAY, "07:00", null, foreign), row(ID(141), MINSU, day, "07:00", null, { ...foreign, review_state: "review_required", status: "abandoned" }), row(ID(142), ANNA, TODAY, "06:00", null, foreign));
      t.attendance_breaks!.push({ ended_at: jst("2026-12-10", "15:00"), ...foreign, session_id: REC.minsuDone, started_at: jst("2026-12-10", "14:00") }, { ended_at: jst(TODAY, "11:00"), ...foreign, session_id: REC.annaWorking, started_at: jst(TODAY, "10:00") });
      t.attendance_correction_requests!.push({ ...t.attendance_correction_requests![0]!, ...foreign, id: ID(240), session_id: REC.minsuNoOut });
      t.attendance_session_audits!.push({ ...t.attendance_session_audits![0]!, ...foreign, id: ID(540) });
      t.attendance_sites!.push({ ...foreign, id: ID(440), name: "남의장소", property_id: null });
      t.annual_leave_requests!.push(leave(ID(340), MINSU, "민수", foreign));
      t.transport_reimbursement_reports!.unshift({ ...t.transport_reimbursement_reports![0]!, ...foreign, id: ID(640), total_amount_cached: 77777 });
      t.transport_reimbursement_items!.push({ ...t.transport_reimbursement_items![0]!, ...foreign, amount_yen: 77777, id: ID(740) });
      expect(JSON.stringify(await ok(name, input)), name).toBe(base);
    }
  });
  it("지난날 명단의 퇴근 누락도 우리 회사 기록만으로", async () => {
    const base = JSON.stringify(await ok("staff_attendance_roster", { date: "2026-12-10" }));
    db.tables.attendance_sessions!.push(row(ID(143), MINSU, "2026-12-10", "19:00", null, foreign));
    expect(JSON.stringify(await ok("staff_attendance_roster", { date: "2026-12-10" }))).toBe(base);
  });
  it("우리 줄이 가리키는 id 가 다른 회사 줄이어도 그 줄을 쓰지 않는다", async () => {
    db.tables.attendance_correction_requests!.push({ ...db.tables.attendance_correction_requests![0]!, id: ID(241), session_id: REC.other });
    expect(await ok("attendance_correction_requests")).toMatchObject({ total: 2 });
    db.tables.attendance_sites = [];
    db.tables.attendance_sessions!.forEach((item) => { if (item.organization_id === ORG) item.clock_in_site_id = item.clock_out_site_id = null; });
    db.tables.attendance_sites = [{ id: SITE2, name: "", organization_id: ORG, property_id: null }];
    db.tables.attendance_sessions!.unshift(row(REC.minsuDone, STRANGER, "2026-12-10", "09:00", "18:00", { ...foreign, clock_in_site_id: SITE2 }));
    expect((await ok("staff_attendance_month", { staff: "민수" })).workedDays).toBe(3);
    db.tables.annual_leave_requests!.push(leave(ID(322), ANNA, "안나"));
    db.tables.annual_leave_requests!.unshift(leave(REQ.leave, STRANGER, "남의직원", foreign));
    expect(((await ok("leave_approval_request", { requestId: REQ.leave })).overlaps as { name: string; sameApplicant?: boolean }[]).find((item) => item.name === "안나")).toMatchObject({ sameApplicant: true });
  });
  it("다른 회사의 확인 읽기 실패로 우리 회사 답이 막히지 않고, 다른 회사 장소 이름이 나가지 않는다", async () => {
    // 옛 자료: 우리 회사 기록이 다른 회사 장소 id 를 가리킨다 — 이름은 비고(화면과 같음), 실패로 보지 않는다.
    db.tables.attendance_sites = [{ ...foreign, id: SITE, name: "남의장소", property_id: null }];
    for (const [name, input] of [["staff_attendance_roster", {}], ["staff_attendance_month", { staff: "민수" }]] as const) expect(JSON.stringify(await ok(name, input)), name).not.toContain("남의장소");
  });
});

describe("답 도중 회사를 바꾸면", () => {
  /** 도구는 A 회사 세션으로 불렀는데, 액션이 스스로 다시 읽은 세션은 B 회사다. */
  const switched = async (name: string, input: Record<string, unknown>) => {
    const session = sessionOf("admin");
    now.session = { ...session, organization: { id: OTHER } };
    db.tables.memberships!.push({ organization_id: OTHER, status: "active", tier: "admin", user_id: BOSS }, { organization_id: OTHER, status: "active", tier: "staff", user_id: MINSU });
    db.tables.transport_reimbursement_reports!.push({ ...db.tables.transport_reimbursement_reports![0]!, id: ID(650), organization_id: OTHER, total_amount_cached: 77777 });
    db.tables.transport_reimbursement_items!.push({ ...db.tables.transport_reimbursement_items![0]!, amount_yen: 77777, id: ID(750), organization_id: OTHER, report_id: ID(650) });
    return (await runYuraTool(name, input, { context: null, session, surface: "admin", today: TODAY } as never, attendanceAdminLoaders as never, TOOLS)) as unknown as Out;
  };
  it("교통비 — A 합계에 B 항목이 섞이지 않고 failed", async () => {
    expect(await switched("transport_claim", { staff: "민수" })).toEqual({ error: "failed", ok: false });
  });
  it("교통비 — B 에 신청서가 없어도 「없음」 이 아니다", async () => {
    const session = sessionOf("admin");
    now.session = { ...session, organization: { id: OTHER } };
    db.tables.memberships!.push({ organization_id: OTHER, status: "active", tier: "admin", user_id: BOSS });
    expect(await runYuraTool("transport_claim", { staff: "민수" }, { context: null, session, surface: "admin", today: TODAY } as never, attendanceAdminLoaders as never, TOOLS)).toEqual({ error: "failed", ok: false });
  });
  it("변경 이력 — 빈 이력으로 답하지 않고 failed", async () => {
    expect(await switched("attendance_record_history", { recordId: REC.minsuDone })).toEqual({ error: "failed", ok: false });
  });
});

describe("다시 검사에서 나온 것(2026-12-25)", () => {
  it("이름이 바뀐 직원 — 지금 이름으로도 신청 때 이름으로도 찾는다", async () => {
    db.tables.annual_leave_requests![0]!.applicant_name = "Anna Kim";
    db.tables.annual_leave_requests!.push(leave(ID(360), ANNA, "Anna Kim", { organization_id: OTHER }));
    expect(await ok("leave_approval_queue", { staff: "안나" })).toMatchObject({ requests: [{ currentName: "안나", name: "Anna Kim", requestId: REQ.leave }], total: 1 });
    const old = await ok("leave_approval_queue", { staff: "anna" });
    expect(old).toMatchObject({ requests: [{ name: "Anna Kim" }], total: 1 });
    expect((old.requests as object[])[0]).not.toHaveProperty("currentName");
    expect(await ok("leave_approval_queue", { staff: "민수" })).toMatchObject({ total: 0 });
  });
  it("지난달 개요에 다음 달의 검토 필요 기록이 섞이지 않는다", async () => {
    db.tables.attendance_sessions!.push(row(ID(160), MINSU, "2026-11-30", "09:00", "18:00", { review_state: "review_required" }));
    expect(await ok("attendance_review_overview", { month: "2026-11" })).toMatchObject({ needsReview: 1, records: [{ date: "2026-11-30" }] });
  });
  it("지난날의 열린 기록은 근무 중으로 숨지 않는다", async () => {
    db.tables.attendance_sessions!.push(row(ID(161), ANNA, "2026-12-22", "09:00", null));
    const data = await ok("staff_attendance_month", { staffId: ANNA });
    const past = (data.records as { date: string; inProgress?: boolean; issue?: string }[]).find((item) => item.date === "2026-12-22")!;
    expect(data.issueRecords).toBe(1);
    expect(past.issue).toBe("clockout_missing");
    expect(past.inProgress ?? false).toBe(false);
  });
  it("날짜로 묻는 휴가 — 끝날 뒤에 시작하는 것은 빼고, 끝날에 시작하는 것은 넣는다", async () => {
    expect(await ok("leave_approval_queue", { from: "2026-12-26", to: "2026-12-28" })).toMatchObject({ total: 0 });
    expect(await ok("leave_approval_queue", { from: "2026-12-26", to: "2026-12-29" })).toMatchObject({ total: 1 });
  });
  it("겹치는 휴가 — 이름과 날짜가 똑같은 두 사람도 사람으로 가른다", async () => {
    db.tables.annual_leave_requests!.push(leave(ID(361), ANNA, "안나", { days_count: 0.5, duration_unit: "am" }), leave(ID(362), ANNA2, "안나", { days_count: 0.5, duration_unit: "am" }));
    const overlaps = (await ok("leave_approval_request", { requestId: REQ.leave })).overlaps as { name: string; sameApplicant?: boolean }[];
    expect(overlaps.filter((item) => item.name === "안나").map((item) => item.sameApplicant ?? false).sort()).toEqual([false, true]);
  });
  it("이름 찾기도 DB 권한을 먼저 본다 — 세션에만 권한이 남은 사람은 no_permission", async () => {
    db.tables.memberships!.find((item) => item.user_id === BOSS)!.tier = "manager";
    for (const kind of ["corrections", "leave"] as const) {
      db.calls.length = 0;
      expect(await attendanceAdminLoaders.requestStaff(sessionOf("admin") as never, { kind, name: "민수" }), kind).toEqual({ error: "no_permission", ok: false });
      expect(db.calls.filter((call) => ["annual_leave_requests", "attendance_correction_requests", "profiles"].includes(call.table)), kind).toEqual([]);
    }
  });
});

describe("권한 — DB 를 다시 본다", () => {
  const ACCESS_TABLES = new Set(["memberships", "platform_admins"]);
  it("세션에는 권한이 있는데 DB 에서 스태프로 내려간 사람 — 자료를 읽지 않는다", async () => {
    for (const [name, input] of ALL.filter(([key]) => key !== "staff_attendance_roster")) {
      db.tables.memberships = db.tables.memberships!.map((item) => (item.user_id === BOSS ? { ...item, tier: "staff" } : item));
      db.calls.length = 0;
      expect((await run(name, input)).error, name).toBe("no_permission");
      expect(db.calls.filter((call) => !ACCESS_TABLES.has(call.table)), name).toEqual([]);
    }
  });
  it("도구 × 역할", async () => {
    for (const tier of ["admin", "manager", "staff"] as const) {
      for (const [name, input] of ALL) {
        const allowed = tier === "admin" || (tier === "manager" && name === "staff_attendance_roster");
        db.calls.length = 0;
        const result = await run(name, input, sessionOf(tier));
        expect(result.ok, `${tier} ${name}`).toBe(allowed);
        if (!allowed) expect([result.error, db.calls.length]).toEqual(["no_permission", 0]);
      }
    }
  });
  it("로더를 바로 불러도 막힌다(도구를 거치지 않은 경우)", async () => {
    now.session = sessionOf("manager");
    const s = sessionOf("manager") as never;
    const results = [
      await attendanceAdminLoaders.attendanceReview(s, { limit: 30, month: "2026-12" }), await attendanceAdminLoaders.attendanceStaff(s), await attendanceAdminLoaders.staffAttendanceMonth(s, { month: "2026-12", staffId: MINSU }),
      await attendanceAdminLoaders.pendingCorrections(s), await attendanceAdminLoaders.recordHistory(s, REC.minsuDone), await attendanceAdminLoaders.leaveQueue(s, { group: "all", limit: 20 }), await attendanceAdminLoaders.leaveRequest(s, REQ.leave),
      await attendanceAdminLoaders.leaveBalances(s), await attendanceAdminLoaders.transportMonth(s, "2026-12"), await attendanceAdminLoaders.transportClaim(s, { month: "2026-12", staffId: MINSU }),
      await attendanceAdminLoaders.attendanceRoster(sessionOf("staff") as never, undefined),
    ];
    for (const result of results) expect(result).toEqual({ error: "no_permission", ok: false });
    expect(db.calls.every((call) => ACCESS_TABLES.has(call.table))).toBe(true);
  });
  it("다른 회사 것은 not_found, 목록에도 없다", async () => {
    for (const [name, input] of [["attendance_record_history", { recordId: REC.other }], ["attendance_correction_requests", { requestId: REQ.corrOther }], ["leave_approval_request", { requestId: REQ.leaveOther }], ["staff_attendance_month", { staffId: STRANGER }], ["staff_leave_balances", { staffId: STRANGER }], ["transport_claim", { staffId: STRANGER }]] as const) {
      expect((await run(name, input)).error, name).toBe("not_found");
    }
    expect((await attendanceAdminLoaders.staffAttendanceMonth(sessionOf("admin") as never, { month: "2026-12", staffId: STRANGER }))).toEqual({ error: "not_found", ok: false });
    for (const [name, input] of ALL) expect(JSON.stringify(await ok(name, input)), name).not.toContain("남의직원");
  });
  it("아직 내지 않은(작성 중) 연차 신청은 not_found · 목록에도 없다", async () => {
    expect((await run("leave_approval_request", { requestId: ID(303) })).error).toBe("not_found");
    expect(JSON.stringify(await ok("leave_approval_queue", { status: "all" }))).not.toContain(ID(303));
  });
});

describe("넘기지 않는 것", () => {
  it("금액(급여 · 시급) · 위치 · 기기 · 전화 · 비상 연락처 · 사진 주소 · 저장 경로 · 사람 id 가 어느 결과에도 없다", async () => {
    for (const [name, input] of ALL) {
      const text = JSON.stringify(await ok(name, input));
      for (const word of ["1234", "12.345678", "98.765432", "77.77", "DEVICE-XYZ", "555-0142", "EMERGENCY", "files.example", "signed.example", "hidden-path", "gps", "4471#", "key=1", BOSS, MGR, STAFF, MINSU, ANNA, ANNA2, ORG, SITE]) expect(text, `${name} ${word}`).not.toContain(word);
      if (name === "staff_attendance_month") expect(text).not.toMatch(/hourly|salaried|employment/i);
      if (!name.startsWith("transport_")) expect(text, name).not.toMatch(/gross|rate|salary|amount|currency/i);
    }
  });
});

/**
 * 답이 그대로인가. 명단의 늦음만 예외 — 본체가 기준 시각 읽기의 실패를 삼키고 비우므로 두 칸이 함께 빠질 수 있다
 * (늦음을 모른다는 뜻이고, 틀린 값이나 「제시간」 이 나오지는 않는다).
 */
function expectSame(data: Record<string, unknown>, base: string, at: string) {
  const text = JSON.stringify(data);
  const unknownStart = !text.includes("lateMinutes") && data.tracksLateness === true;
  expect(text, at).toBe(unknownStart ? base.replace(/"startTime":"[^"]+",/, "").replace(/,"lateMinutes":\d+/, "") : base);
}

describe("읽기 실패는 「없음」 이 아니다", () => {
  it("읽는 표를 하나씩 실패시키면 거절하거나(failed · no_permission), 답에 안 쓰는 표라 답이 그대로다", async () => {
    const survived: string[] = [];
    for (const [name, input] of ALL) {
      seedRich();
      const base = JSON.stringify(await ok(name, input));
      for (const table of new Set(db.calls.map((call) => call.table))) {
        db.fail = (call: FakeCall) => call.table === table;
        const result = await run(name, input);
        db.fail = null;
        if (!result.ok) expect(result.error, `${name} · ${table}`).toBe(["memberships", "platform_admins"].includes(table) && name !== "staff_leave_balances" ? "no_permission" : result.error);
        else {
          expectSame(result.data, base, `${name} · ${table}`);
          survived.push(`${name}:${table}`);
        }
      }
    }
    // 답에 안 쓰는 표만 — 새 줄이 생기면 그 표가 정말 답과 상관없는지 본다.
    expect([...new Set(survived)].sort()).toEqual([
      ...["attendance_org_settings", "cleaning_assignments", "cleaning_shift_applications", "employment_type_history", "work_conditions"].map((table) => `attendance_correction_requests:${table}`),
      ...["attendance_breaks", "attendance_sites"].map((table) => `attendance_review_overview:${table}`),
      ...["transport_reimbursement_item_images", "transport_reimbursement_items", "transport_reimbursement_reports"].map((table) => `staff_attendance_month:${table}`),
      ...["employment_type_history", "memberships", "platform_admins"].map((table) => `staff_attendance_roster:${table}`),
    ]);
  });
  it("본체의 읽기만 실패해도(확인 읽기는 됨) failed", async () => {
    // 본체의 읽기를 고르는 법: 확인 읽기는 `count` 만 보거나 칸이 다르다 — 표마다 `n` 번째 읽기 하나만 실패시킨다.
    for (const [name, input] of ALL) {
      seedRich();
      const base = JSON.stringify(await ok(name, input));
      const total = db.calls.length;
      for (let index = 0; index < total; index += 1) {
        seedRich();
        db.fail = (call) => db.calls.indexOf(call) === index;
        const result = await run(name, input);
        const table = db.calls[index]!.table;
        // 실패했거나, 답이 그대로다(답에 안 쓰는 읽기). 조용히 달라진 답은 없다.
        if (result.ok) expectSame(result.data, base, `${name} #${index} ${table}`);
        db.fail = null;
      }
    }
  });
});

describe("빈 회사 · 범위 · 큰 표", () => {
  /** 화면 본체의 근무 읽기만 실패시킨다(확인 읽기는 그대로) — 순서대로 하나씩. */
  const failEachSessionRead = async (name: string, input: Record<string, unknown>) => {
    await ok(name, input);
    const total = db.calls.filter((call) => call.table === "attendance_sessions").length;
    const out: Out[] = [];
    for (let index = 0; index < total; index += 1) {
      db.calls.length = 0;
      db.fail = (call) => call.table === "attendance_sessions" && db.calls.filter((item) => item.table === "attendance_sessions").indexOf(call) === index;
      out.push(await run(name, input));
      db.fail = null;
    }
    return out;
  };
  it("말일의 검토 필요 기록을 본체가 못 읽으면 0건이 아니라 failed", async () => {
    db.tables.attendance_sessions = [row(ID(150), MINSU, "2026-12-31", "09:00", "18:00", { review_state: "review_required" })];
    for (const result of await failEachSessionRead("attendance_review_overview", { month: "2026-12" })) expect(result).toEqual({ error: "failed", ok: false });
  });
  it("정정 요청의 근무를 본체가 못 읽으면 — 날짜를 요청에서 메워도 failed", async () => {
    const request = db.tables.attendance_correction_requests![0]!;
    for (const over of [{}, { desired_clock_in_at: jst("2026-12-20", "08:50"), target_date: "2026-12-20" }]) {
      Object.assign(request, over);
      const base = await run("attendance_correction_requests");
      const results = await failEachSessionRead("attendance_correction_requests", {});
      // 답에 안 쓰는 읽기(출근 기준 시각)는 그대로여도 된다 — 조용히 달라진 답만 없으면 된다.
      for (const result of results) if (result.ok) expect(result).toEqual(base);
      expect(results.filter((result) => !result.ok).length).toBeGreaterThanOrEqual(2);
    }
  });
  it("검토 필요가 한 번에 읽는 상한을 넘으면 readCapped", async () => {
    db.tables.attendance_sessions = Array.from({ length: 5001 }, (_, i) => row(ID(20000 + i), MINSU, "2026-12-10", "09:00", "18:00", { review_state: "review_required" }));
    expect(await ok("attendance_review_overview")).toMatchObject({ needsReview: 5000, readCapped: true });
  });
  it("첫날 — 근태 · 신청이 하나도 없어도 답한다", async () => {
    for (const table of Object.keys(db.tables)) if (!["memberships", "platform_admins", "profiles"].includes(table)) db.tables[table] = [];
    expect(await ok("staff_attendance_roster")).toMatchObject({ counts: { total: 0 }, people: [] });
    expect(await ok("attendance_review_overview")).toMatchObject({ needsReview: 0, pendingCorrections: 0 });
    expect(await ok("staff_attendance_month", { staff: "민수" })).toMatchObject({ records: [], workedDays: 0 });
    expect(await ok("attendance_correction_requests")).toMatchObject({ requests: [], total: 0 });
    expect(await ok("leave_approval_queue")).toMatchObject({ pendingCount: 0, requests: [] });
    expect(await ok("transport_claims")).toMatchObject({ pendingReview: 0 });
    expect(await ok("transport_claim", { staff: "민수" })).toMatchObject({ exists: false });
    expect((await ok("staff_leave_balances", { staff: "민수" })).staff).toMatchObject([{ status: "not_set" }]);
  });
  it("명단은 화면이 여는 90일 안 · 미래 아님만 — 조용히 오늘로 바꾸지 않는다", async () => {
    expect((await run("staff_attendance_roster", { date: "2026-12-26" })).error).toBe("invalid_input");
    expect((await run("staff_attendance_roster", { date: "2026-09-25" })).error).toBe("invalid_input");
    expect((await run("staff_attendance_roster", { date: "2026-09-26" })).ok).toBe(true);
  });
  it("늦음은 기준을 쓰는 회사에서만 말한다", async () => {
    const off = await ok("staff_attendance_roster");
    expect(off.tracksLateness).toBe(false);
    expect(JSON.stringify(off)).not.toContain("lateMinutes");
    seedRich();
    expect(await ok("staff_attendance_roster")).toMatchObject({ people: [{ lateMinutes: 20, startTime: "08:40" }], tracksLateness: true });
  });
  it("하루 기록이 한 번에 읽는 줄을 넘으면 readCapped", async () => {
    db.maxRows = 3;
    db.tables.attendance_sessions = Array.from({ length: 5 }, (_, i) => row(ID(900 + i), [MINSU, ANNA, STAFF, MGR, BOSS][i]!, TODAY, "09:00", null));
    expect(await ok("staff_attendance_roster")).toMatchObject({ readCapped: true });
  });
});
