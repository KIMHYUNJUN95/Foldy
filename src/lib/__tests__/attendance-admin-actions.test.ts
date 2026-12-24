import { beforeEach, describe, expect, it, vi } from "vitest";

// 관리자 근태 액션(2026-11-11) — 미래 날짜 수기 입력 거절(M5) · 직접 수정의 검토 상태 제한(M3) · 마감 경합(M1) ·
// 무효 · 복구가 잠금 안 DB 함수로 쓰는지.

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const failing = new Set<string>();

class FakeQuery implements PromiseLike<{ data: unknown; error: unknown }> {
  private filters: ((row: Row) => boolean)[] = [];
  private from = 0;
  private to: number | null = null;
  private isSingle = false;
  constructor(private readonly table: string) {}
  select() {
    return this;
  }
  eq(c: string, v: unknown) {
    this.filters.push((r) => r[c] === v);
    return this;
  }
  neq(c: string, v: unknown) {
    this.filters.push((r) => r[c] !== v);
    return this;
  }
  in(c: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[c]));
    return this;
  }
  is(c: string, v: null) {
    this.filters.push((r) => (r[c] ?? null) === v);
    return this;
  }
  gte(c: string, v: string) {
    this.filters.push((r) => r[c] != null && String(r[c]) >= v);
    return this;
  }
  lte(c: string, v: string) {
    this.filters.push((r) => r[c] != null && String(r[c]) <= v);
    return this;
  }
  order() {
    return this;
  }
  range(f: number, t: number) {
    this.from = f;
    this.to = t;
    return this;
  }
  limit(n: number) {
    this.to = this.from + n - 1;
    return this;
  }
  maybeSingle() {
    this.isSingle = true;
    return this;
  }
  insert(values?: unknown) {
    writes.push({ table: this.table, op: "insert", values });
    this.writeError = writeErrors.get(this.table) ?? null;
    // 넣은 줄을 표에 실제로 더하고 그 줄을 돌려준다(insert().select().single() 이 새 id 를 받게).
    if (!this.writeError && values && typeof values === "object" && !Array.isArray(values)) {
      const row: Row = { id: `ins-${writes.length}`, ...(values as Row) };
      (tables[this.table] ??= []).push(row);
      this.inserted = row;
    }
    return this;
  }
  or() {
    return this;
  }
  update(values?: unknown) {
    writes.push({ table: this.table, op: "update", values });
    this.writeError = writeErrors.get(this.table) ?? null;
    this.patch = (values as Row | undefined) ?? null;
    return this;
  }
  single() {
    this.isSingle = true;
    return this;
  }
  private writeError: { message: string } | null = null;
  private patch: Row | null = null;
  private inserted: Row | null = null;
  private run() {
    if (this.writeError) return { data: null, error: this.writeError };
    if (this.inserted) return { data: this.isSingle ? { ...this.inserted } : [{ ...this.inserted }], error: null };
    if (failing.has(this.table)) return { data: null, error: { message: `${this.table} read failed` } };
    let rows = (tables[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)));
    // update 는 맞는 행을 실제로 바꾼다 — 넘겨받기 뒤 반려처럼 이어지는 조건부 갱신을 끝까지 따라가려고.
    if (this.patch) for (const r of rows) Object.assign(r, this.patch);
    rows = rows.slice(this.from, this.to == null ? undefined : this.to + 1);
    if (this.isSingle) return { data: rows[0] ?? null, error: null };
    return { data: rows.map((r) => ({ ...r })), error: null };
  }
  then<T1, T2>(
    ok?: (v: { data: unknown; error: unknown }) => T1 | PromiseLike<T1>,
    bad?: (e: unknown) => T2 | PromiseLike<T2>,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.run()).then(ok, bad);
  }
}

const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
const writes: { table: string; op: string; values: unknown }[] = [];
const writeErrors = new Map<string, { message: string }>();
const rpcReplies: Record<string, { data: unknown; error: unknown }> = {};
const fakeClient = {
  from: (t: string) => new FakeQuery(t),
  rpc: async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    return rpcReplies[fn] ?? { data: null, error: { message: "no reply" } };
  },
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({ user: { id: "u-admin", role: "owner" }, organization: { id: "org-1" } }),
  hasOrganizationContext: () => true,
}));
// 0-G G1 D2(2026-12-09) — 남이 잡은 정정 넘겨받기는 `attendance.correction_takeover` 키. 테스트마다 켜고 끈다.
const deniedCaps = new Set<string>();
vi.mock("@/lib/attendance-review", () => ({
  attendanceCan: async (_s: unknown, _o: string, _u: string, cap: string) => !deniedCaps.has(cap),
}));
vi.mock("@/lib/notifications/create", () => ({ createNotification: async () => undefined }));
vi.mock("@/lib/db-write-guard", () => ({ bestEffortWrite: async () => undefined }));

import {
  createManualAttendanceSession,
  finalizeAttendanceMonth,
  invalidateAttendanceSession,
  reopenAttendanceMonth,
  approveCorrectionRequest,
  rejectCorrectionRequest,
  createAttendanceAllowance,
  updateAttendanceSessionAdmin,
  setEmploymentType,
  setHourlyRate,
} from "@/app/admin/attendance/actions";
import { tokyoToday } from "@/lib/tokyo-date";
import { isPayrollMonthLocked } from "@/lib/payroll-approval-server";

const ORG = "org-1";
const A = "u-a";
const SESSION = {
  id: "s1",
  organization_id: ORG,
  user_id: A,
  operating_date: "2026-09-02",
  clock_in_at: "2026-09-02T00:00:00.000Z",
  clock_out_at: "2026-09-02T09:00:00.000Z",
  clock_in_site_id: null,
  clock_out_site_id: null,
  status: "completed",
  review_state: "review_required",
  updated_at: "2026-09-02T09:00:00.000000+00:00",
  manual_created: false,
};

beforeEach(() => {
  deniedCaps.clear();
  for (const k of Object.keys(tables)) delete tables[k];
  for (const k of Object.keys(rpcReplies)) delete rpcReplies[k];
  failing.clear();
  rpcCalls.length = 0;
  writes.length = 0;
  writeErrors.clear();
  tables.memberships = [{ organization_id: ORG, user_id: A, status: "active", id: "m1" }];
  tables.attendance_sessions = [{ ...SESSION }];
  tables.attendance_month_snapshots = [];
  tables.attendance_correction_requests = [];
  tables.attendance_breaks = [];
  tables.attendance_pay_allowances = [];
  tables.hourly_rate_history = [{ organization_id: ORG, user_id: A, hourly_rate: 1200, effective_from: "2026-01-01", effective_to: null }];
  tables.employment_type_history = [{ organization_id: ORG, user_id: A, employment_type: "hourly", effective_from: "2026-01-01", effective_to: null }];
  tables.attendance_sites = [];
});

describe("수기 입력 — 오늘 이후 날짜는 거절 (M5)", () => {
  it("내일 날짜는 future_date, 쓰기 없음", async () => {
    const t = new Date(`${tokyoToday()}T12:00:00+09:00`);
    t.setUTCDate(t.getUTCDate() + 1);
    const tomorrow = t.toISOString().slice(0, 10);
    const res = await createManualAttendanceSession({
      userId: A,
      operatingDate: tomorrow,
      clockInTime: "09:00",
      clockOutTime: "18:00",
      manualLocation: "사무실",
      reason: "테스트",
    });
    expect(res).toEqual({ ok: false, reason: "future_date" });
    expect(rpcCalls).toHaveLength(0);
  });

  it("16시간 넘는 근무는 too_long", async () => {
    const res = await createManualAttendanceSession({
      userId: A,
      operatingDate: "2026-09-03",
      clockInTime: "06:00",
      clockOutTime: "22:30",
      manualLocation: "사무실",
      reason: "테스트",
    });
    expect(res).toEqual({ ok: false, reason: "too_long" });
  });

  it("넣기는 잠금 안 DB 함수로 — 겹침이면 overlap", async () => {
    rpcReplies.attendance_insert_session_checked = { data: { result: "overlap" }, error: null };
    const res = await createManualAttendanceSession({
      userId: A,
      operatingDate: "2026-09-02",
      clockInTime: "10:00",
      clockOutTime: "12:00",
      manualLocation: "사무실",
      reason: "테스트",
    });
    expect(res).toEqual({ ok: false, reason: "overlap" });
    expect(rpcCalls[0]?.fn).toBe("attendance_insert_session_checked");
  });
});

describe("직접 수정 — 검토 상태는 normal · review_required 만 (M3)", () => {
  it("approved_correction 은 거절", async () => {
    const res = await updateAttendanceSessionAdmin({ sessionId: "s1", reason: "x", reviewState: "approved_correction" });
    expect(res).toEqual({ ok: false, reason: "invalid" });
    expect(rpcCalls).toHaveLength(0);
  });

  it("normal 은 DB 함수로, 읽은 updated_at 을 넘긴다", async () => {
    rpcReplies.attendance_update_session_checked = { data: { result: "ok", updated_at: "2026-09-03T00:00:00+00:00" }, error: null };
    const res = await updateAttendanceSessionAdmin({ sessionId: "s1", reason: "x", reviewState: "normal" });
    expect(res).toMatchObject({ ok: true, updatedAt: "2026-09-03T00:00:00+00:00" });
    expect(rpcCalls[0]?.args).toMatchObject({ p_session_id: "s1", p_expected_updated_at: SESSION.updated_at });
  });
});

describe("무효 처리 — 읽은 행 그대로일 때만 (M1)", () => {
  it("그 사이 바뀌었으면 stale", async () => {
    rpcReplies.attendance_update_session_checked = { data: { result: "stale" }, error: null };
    await expect(invalidateAttendanceSession("s1", "중복")).resolves.toEqual({ ok: false, reason: "stale" });
    expect(rpcCalls[0]?.args).toMatchObject({ p_expected_updated_at: SESSION.updated_at, p_changes: { status: "invalid" } });
  });
});

describe("마감 — 지문 비교 (M1) · 읽기 실패 (H5)", () => {
  beforeEach(() => {
    tables.attendance_sessions = [{ ...SESSION, review_state: "normal" }];
    rpcReplies.attendance_month_fingerprint = { data: "fp-1", error: null };
  });

  it("계산 사이 기록이 바뀌면 stale", async () => {
    rpcReplies.finalize_attendance_month_checked = { data: { result: "stale" }, error: null };
    await expect(finalizeAttendanceMonth({ userId: A, ym: "2026-09" })).resolves.toEqual({ ok: false, reason: "stale" });
    const call = rpcCalls.find((c) => c.fn === "finalize_attendance_month_checked");
    expect(call?.args).toMatchObject({ p_expected_fingerprint: "fp-1", p_total_paid_minutes: 540, p_gross_amount: 10800 });
  });

  it("지문이 같으면 ok", async () => {
    rpcReplies.finalize_attendance_month_checked = { data: { result: "ok", id: "snap-1" }, error: null };
    await expect(finalizeAttendanceMonth({ userId: A, ym: "2026-09" })).resolves.toEqual({ ok: true, id: "snap-1" });
  });

  it("휴게 읽기 실패면 저장하지 않고 error", async () => {
    failing.add("attendance_breaks");
    await expect(finalizeAttendanceMonth({ userId: A, ym: "2026-09" })).resolves.toEqual({ ok: false, reason: "error" });
    expect(rpcCalls.some((c) => c.fn === "finalize_attendance_month_checked")).toBe(false);
  });

  it("「반려된 정정」 상태 근무는 마감을 막는다", async () => {
    tables.attendance_sessions = [{ ...SESSION, review_state: "rejected_correction" }];
    const res = await finalizeAttendanceMonth({ userId: A, ym: "2026-09" });
    expect(res).toMatchObject({ ok: false, reason: "blocked", blockers: { reviewRequired: 1 } });
    // 「검토 필요」 탭에 안 보이는 근무라 어느 날 · 왜 막는지 같이 돌려준다.
    expect(res.ok ? null : res.blockers?.sessions).toEqual([
      { sessionId: "s1", userId: A, date: "2026-09-02", reason: "rejected_correction" },
    ]);
  });
});

describe("급여 결재 잠금 읽기 실패는 잠금으로 본다 (fail-closed)", () => {
  it("isPayrollMonthLocked — 읽기 실패면 던진다", async () => {
    failing.add("payroll_month_approvals");
    await expect(isPayrollMonthLocked(fakeClient as never, ORG, "2026-09")).rejects.toThrow(/payroll_month_approvals/);
  });

  it("isPayrollMonthLocked — 행이 없으면 잠기지 않음, 요청 뒤면 잠김", async () => {
    tables.payroll_month_approvals = [];
    await expect(isPayrollMonthLocked(fakeClient as never, ORG, "2026-09")).resolves.toBe(false);
    tables.payroll_month_approvals = [{ organization_id: ORG, target_month: "2026-09-01", status: "approval_senmu" }];
    await expect(isPayrollMonthLocked(fakeClient as never, ORG, "2026-09")).resolves.toBe(true);
  });

  it("마감 풀기 — 결재 행 읽기 실패면 error, 스냅샷을 건드리지 않는다", async () => {
    failing.add("payroll_month_approvals");
    await expect(reopenAttendanceMonth({ userId: A, ym: "2026-09", reason: "x" })).resolves.toEqual({ ok: false, reason: "error" });
  });
});

describe("관리자 교통비 — 읽기 실패를 빈 목록으로 숨기지 않는다 (H5)", () => {
  const session = { user: { id: "u-admin" }, organization: { id: ORG } } as never;

  it("평소엔 loadError 없음", async () => {
    tables.transport_reimbursement_reports = [];
    tables.profiles = [{ id: A, name: "가나" }];
    const { getAdminAttendanceTransport } = await import("@/lib/admin-attendance");
    const res = await getAdminAttendanceTransport(session, "2026-09", "ko-KR");
    expect(res.loadError).toBe(false);
    expect(res.rows.map((r) => r.userId)).toEqual([A]);
  });

  it("신청서 읽기 실패면 loadError, 「미제출」 줄을 만들지 않는다", async () => {
    failing.add("transport_reimbursement_reports");
    const { getAdminAttendanceTransport } = await import("@/lib/admin-attendance");
    const res = await getAdminAttendanceTransport(session, "2026-09", "ko-KR");
    expect(res.loadError).toBe(true);
    expect(res.rows).toEqual([]);
  });

  it("구성원 읽기 실패도 loadError", async () => {
    tables.transport_reimbursement_reports = [];
    failing.add("memberships");
    const { getAdminAttendanceTransport } = await import("@/lib/admin-attendance");
    const res = await getAdminAttendanceTransport(session, "2026-09", "ko-KR");
    expect(res.loadError).toBe(true);
  });
});

describe("정정 승인 — 요청 상태와 근무 반영을 한 DB 함수에서 (리뷰 6)", () => {
  beforeEach(() => {
    tables.attendance_sessions = [{ ...SESSION, review_state: "pending_correction" }];
    tables.attendance_correction_requests = [
      {
        id: "r1",
        organization_id: ORG,
        session_id: "s1",
        requested_by_user_id: A,
        status: "in_review",
        reviewed_by_user_id: "u-admin",
        desired_clock_in_at: null,
        desired_clock_out_at: "2026-09-02T08:00:00.000Z",
        desired_clock_in_site_id: null,
        desired_clock_out_site_id: null,
      },
    ];
    tables.profiles = [{ id: A, name: "가나" }];
  });

  it("요청을 따로 approved 로 바꾸지 않고, 근무 함수에 승인 정보를 같이 넘긴다", async () => {
    rpcReplies.attendance_update_session_checked = { data: { result: "ok", updated_at: "2026-09-03T00:00:00+00:00" }, error: null };
    await expect(approveCorrectionRequest({ requestId: "r1", comment: "확인" })).resolves.toEqual({ ok: true });
    expect(writes.filter((w) => w.table === "attendance_correction_requests")).toEqual([]);
    expect(rpcCalls[0]?.args.p_approve_request).toMatchObject({ id: "r1", actor_user_id: "u-admin", comment: "확인" });
  });

  it("그 사이 요청이 바뀌었으면 invalid, 되돌리기 쓰기도 없다", async () => {
    rpcReplies.attendance_update_session_checked = { data: { result: "request_changed" }, error: null };
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "invalid" });
    expect(writes.filter((w) => w.table === "attendance_correction_requests")).toEqual([]);
  });
});

describe("수당 — 잠금 안 마감 확인(트리거) 결과를 finalized 로 (리뷰 7)", () => {
  it("트리거가 마감으로 거절하면 finalized", async () => {
    writeErrors.set("attendance_pay_allowances", { message: "attendance_month_finalized" });
    const res = await createAttendanceAllowance({
      targetDate: "2026-09-05",
      targetUserId: A,
      allowanceType: "daily_fixed",
      amountYen: 1000,
      category: "regular",
    });
    expect(res).toEqual({ ok: false, reason: "finalized" });
  });
});

describe("정정 넘겨받기 · 자기 요청 (0-G G1 D2, 2026-12-09)", () => {
  const OTHER = "u-other";
  function seed(over: Partial<Row> = {}) {
    tables.attendance_sessions = [{ ...SESSION, review_state: "pending_correction" }];
    tables.attendance_correction_requests = [
      {
        id: "r1",
        organization_id: ORG,
        session_id: "s1",
        requested_by_user_id: A,
        status: "in_review",
        reviewed_by_user_id: OTHER,
        desired_clock_in_at: null,
        desired_clock_out_at: "2026-09-02T08:00:00.000Z",
        desired_clock_in_site_id: null,
        desired_clock_out_site_id: null,
        ...over,
      },
    ];
    tables.profiles = [{ id: A, name: "가나" }];
    rpcReplies.attendance_update_session_checked = { data: { result: "ok", updated_at: "2026-09-03T00:00:00+00:00" }, error: null };
  }
  const takeoverWrites = () =>
    writes.filter(
      (w) => w.table === "attendance_correction_requests" && (w.values as Row | undefined)?.reviewed_by_user_id === "u-admin" && !("status" in ((w.values as Row) ?? {})),
    );

  it("잡은 사람 본인은 키 없이 승인", async () => {
    seed({ reviewed_by_user_id: "u-admin" });
    deniedCaps.add("attendance.correction_takeover");
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: true });
  });

  it("남이 잡은 요청 — 넘겨받기 키가 없으면 승인 · 반려 모두 forbidden, 넘겨받기 쓰기도 없다", async () => {
    seed();
    deniedCaps.add("attendance.correction_takeover");
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "forbidden" });
    await expect(rejectCorrectionRequest("r1", "아님")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(takeoverWrites()).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it("남이 잡은 요청 — 넘겨받기 키가 있으면 넘겨받아 승인 · 반려를 진행한다", async () => {
    seed();
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: true });
    expect(takeoverWrites()).toHaveLength(1);
    writes.length = 0;
    seed();
    await expect(rejectCorrectionRequest("r1", "아님")).resolves.toEqual({ ok: true });
    expect(takeoverWrites()).toHaveLength(1);
    expect(tables.attendance_correction_requests[0]).toMatchObject({ status: "rejected", reviewed_by_user_id: "u-admin" });
  });

  it("자기 요청은 승인 · 반려 · 넘겨받기 모두 거절", async () => {
    seed({ requested_by_user_id: "u-admin" });
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "forbidden" });
    await expect(rejectCorrectionRequest("r1", "아님")).resolves.toEqual({ ok: false, reason: "forbidden" });
    seed({ requested_by_user_id: "u-admin", status: "requested", reviewed_by_user_id: null });
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "forbidden" });
    await expect(rejectCorrectionRequest("r1", "아님")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(writes.filter((w) => w.table === "attendance_correction_requests")).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });
});

describe("근무가 없는 정정 요청 승인 — 거절 이유 (24 「이른 출근 막기」, 2026-12-17)", () => {
  const seed = (over: Partial<Row> = {}) => {
    tables.attendance_sessions = [];
    tables.profiles = [{ id: A, name: "가나" }];
    tables.attendance_correction_requests = [{
      id: "r1", organization_id: ORG, session_id: null, requested_by_user_id: A, status: "in_review", reviewed_by_user_id: "u-admin",
      desired_clock_in_at: "2026-09-02T00:00:00.000Z", desired_clock_out_at: "2026-09-02T08:00:00.000Z", desired_clock_in_site_id: null, desired_clock_out_site_id: null, ...over,
    }];
  };

  it("현장만 없으면 correction_site_required — 근무를 만들지 않는다", async () => {
    seed();
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "correction_site_required" });
    expect(rpcCalls).toEqual([]);
  });

  it.each([["출근", { desired_clock_in_at: null }], ["퇴근", { desired_clock_out_at: null }]])("%s 시각이 없으면 지금처럼 invalid", async (_name, over) => {
    seed(over);
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "invalid" });
  });

  it("시각 순서가 틀리면 현장이 없어도 invalid — 현장을 넣어도 승인되지 않는 요청이다", async () => {
    seed({ desired_clock_out_at: "2026-09-01T08:00:00.000Z" });
    await expect(approveCorrectionRequest({ requestId: "r1" })).resolves.toEqual({ ok: false, reason: "invalid" });
  });
});

describe("수동 정정 자동 닫기 — 승인 · 반려와 같은 판정 (0-G G1 리뷰, 2026-12-09)", () => {
  const OTHER = "u-other";
  function seed(over: Partial<Row> = {}, sessionOver: Partial<Row> = {}) {
    tables.attendance_sessions = [{ ...SESSION, review_state: "pending_correction", ...sessionOver }];
    tables.attendance_correction_requests = [
      {
        id: "r1",
        organization_id: ORG,
        session_id: "s1",
        requested_by_user_id: A,
        status: "requested",
        reviewed_by_user_id: null,
        target_date: SESSION.operating_date,
        desired_clock_in_at: null,
        desired_clock_out_at: "2026-09-02T08:00:00.000Z",
        desired_clock_in_site_id: null,
        desired_clock_out_site_id: null,
        ...over,
      },
    ];
    tables.profiles = [{ id: A, name: "가나" }];
    rpcReplies.attendance_update_session_checked = { data: { result: "ok", updated_at: "2026-09-03T00:00:00+00:00" }, error: null };
  }
  const fix = () => updateAttendanceSessionAdmin({ sessionId: "s1", reason: "고침", clockOutTime: "17:00" });
  const req = () => tables.attendance_correction_requests[0];

  it("자기 요청은 닫지 않는다 — 근무 수정은 그대로 저장", async () => {
    seed({ requested_by_user_id: "u-admin" }, { user_id: "u-admin" });
    const res = await fix();
    expect(res).toMatchObject({ ok: true });
    expect(rpcCalls[0]?.fn).toBe("attendance_update_session_checked");
    expect(req()).toMatchObject({ status: "requested", reviewed_by_user_id: null });
  });

  it("남이 잡은 요청은 넘겨받기 키가 없으면 닫지 않는다", async () => {
    seed({ status: "in_review", reviewed_by_user_id: OTHER });
    deniedCaps.add("attendance.correction_takeover");
    await expect(fix()).resolves.toMatchObject({ ok: true });
    expect(req()).toMatchObject({ status: "in_review", reviewed_by_user_id: OTHER });
  });

  it("남이 잡은 요청도 넘겨받기 키가 있으면 닫는다", async () => {
    seed({ status: "in_review", reviewed_by_user_id: OTHER });
    await expect(fix()).resolves.toMatchObject({ ok: true });
    expect(req()).toMatchObject({ status: "approved", reviewed_by_user_id: "u-admin" });
  });

  it("대기 중 남의 요청은 키 없이 닫는다", async () => {
    seed();
    deniedCaps.add("attendance.correction_takeover");
    await expect(fix()).resolves.toMatchObject({ ok: true });
    // 17:00 JST = 바란 퇴근 08:00Z 와 같아 승인으로 닫힌다.
    expect(req()).toMatchObject({ status: "approved", reviewed_by_user_id: "u-admin" });
  });

  it("수기 입력도 같은 판정 — 자기 요청은 열어 둔다", async () => {
    seed({ requested_by_user_id: "u-admin", session_id: null });
    tables.memberships.push({ organization_id: ORG, user_id: "u-admin", status: "active", id: "m2" });
    rpcReplies.attendance_insert_session_checked = { data: { result: "ok", id: "s9" }, error: null };
    const res = await createManualAttendanceSession({
      userId: "u-admin",
      operatingDate: SESSION.operating_date,
      clockInTime: "09:00",
      clockOutTime: "17:00",
      manualLocation: "사무실",
      reason: "고침",
    });
    expect(res).toMatchObject({ ok: true });
    expect(req()).toMatchObject({ status: "requested" });
  });
});

describe("고용 형태 미정인 사람의 첫 저장 (0-J J3d)", () => {
  it("이력 줄이 없는 사람에게 시급을 고르면 첫 employment_type_history 줄이 생긴다(한 거래 RPC — 0-J J5)", async () => {
    tables.employment_type_history = [];
    rpcReplies.apply_employment_type_change = { data: { result: "ok", id: "eth-1", deleted: 0, closed: 0 }, error: null };
    const today = tokyoToday();
    const res = await setEmploymentType({ userId: A, employmentType: "hourly", effectiveFrom: today, note: "first" });
    expect(res).toMatchObject({ ok: true, id: "eth-1" });
    // 쓰기는 직접 insert 가 아니라 RPC 하나(DB 트리거가 같은 거래에서 행위자 = 어드민을 확인)
    expect(tables.employment_type_history).toHaveLength(0);
    const call = rpcCalls.find((c) => c.fn === "apply_employment_type_change");
    expect(call?.args).toMatchObject({
      p_organization_id: ORG,
      p_user_id: A,
      p_employment_type: "hourly",
      p_effective_from: today,
      p_effective_to: null,
      p_delete_ids: [],
      p_close_ids: [],
      p_close_to: null,
    });
    expect(typeof call?.args.p_actor_user_id).toBe("string");
  });

  it("RPC 가 forbidden 이면 forbidden 으로 돌려준다(어드민 아님 — DB 판정)", async () => {
    tables.employment_type_history = [];
    rpcReplies.apply_employment_type_change = { data: { result: "forbidden" }, error: null };
    const res = await setEmploymentType({ userId: A, employmentType: "hourly", effectiveFrom: tokyoToday() });
    expect(res).toMatchObject({ ok: false, reason: "forbidden" });
  });

  it("RPC 가 stale 이면 stale 로 돌려준다(그사이 다른 사람이 바꿈 — 일반 오류로 뭉개지 않는다)", async () => {
    tables.employment_type_history = [];
    rpcReplies.apply_employment_type_change = { data: { result: "stale" }, error: null };
    const res = await setEmploymentType({ userId: A, employmentType: "hourly", effectiveFrom: tokyoToday() });
    expect(res).toEqual({ ok: false, reason: "stale" });
  });
});

describe("고용 형태 — DB 제약 위반은 stale (이력 겹침 금지, 2026-12-24)", () => {
  it.each(["23P01", "23505"])("RPC 오류 코드 %s 는 stale 로 돌려준다(다른 쓰기가 먼저 끝남)", async (code) => {
    tables.employment_type_history = [];
    rpcReplies.apply_employment_type_change = { data: null, error: { message: "conflict", code } };
    const res = await setEmploymentType({ userId: A, employmentType: "hourly", effectiveFrom: tokyoToday() });
    expect(res).toEqual({ ok: false, reason: "stale" });
    expect(writes.filter((w) => w.table === "audit_logs")).toHaveLength(0);
  });

  it("다른 RPC 오류는 그대로 error", async () => {
    tables.employment_type_history = [];
    rpcReplies.apply_employment_type_change = { data: null, error: { message: "boom", code: "XX000" } };
    const res = await setEmploymentType({ userId: A, employmentType: "hourly", effectiveFrom: tokyoToday() });
    expect(res).toEqual({ ok: false, reason: "error" });
  });
});

describe("시급 바꾸기 — 한 거래 RPC (apply_hourly_rate_change, 2026-12-24)", () => {
  const OPEN = "11111111-1111-4111-8111-111111111111";
  const NEW = "22222222-2222-4222-8222-222222222222";
  const rateWrites = () => writes.filter((w) => w.table === "hourly_rate_history");
  const logs = () => writes.filter((w) => w.table === "audit_logs");
  const call = () => rpcCalls.find((c) => c.fn === "apply_hourly_rate_change");
  const shift = (ymd: string, days: number) =>
    new Date(new Date(`${ymd}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);

  it("보통 바꾸기: 표에 직접 쓰지 않고 RPC 하나 — 화면이 본 열린 줄 id 를 넘긴다, 기록은 한 번", async () => {
    rpcReplies.apply_hourly_rate_change = { data: { result: "ok", id: NEW, deleted: 0, closed: 1 }, error: null };
    const today = tokyoToday();
    const res = await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today, note: " 인상 ", expectedOpenId: OPEN });
    expect(res).toEqual({ ok: true, id: NEW });
    expect(rateWrites()).toHaveLength(0);
    expect(rpcCalls.filter((c) => c.fn === "apply_hourly_rate_change")).toHaveLength(1);
    expect(call()?.args).toEqual({
      p_actor_user_id: "u-admin",
      p_organization_id: ORG,
      p_user_id: A,
      p_hourly_rate: 1300,
      p_effective_from: today,
      p_gap_fill: false,
      p_effective_to: null,
      p_check_open: true,
      p_expected_open_id: OPEN,
    });
    expect(logs()).toHaveLength(1);
    expect(logs()[0].values).toMatchObject({ target_id: NEW, target_type: "hourly_rate_history" });
  });

  it("화면이 「열린 줄 없음」을 봤으면 null 로 비교하고, 값을 안 넘기면 비교하지 않는다", async () => {
    rpcReplies.apply_hourly_rate_change = { data: { result: "ok", id: NEW }, error: null };
    await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: tokyoToday(), expectedOpenId: null });
    expect(call()?.args).toMatchObject({ p_check_open: true, p_expected_open_id: null });
    rpcCalls.length = 0;
    await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: tokyoToday() });
    expect(call()?.args).toMatchObject({ p_check_open: false, p_expected_open_id: null });
  });

  it("빈 날 채우기: 가장 이른 이력 전날까지의 닫힌 줄로 부른다(p_gap_fill)", async () => {
    const today = tokyoToday();
    tables.hourly_rate_history = [{ organization_id: ORG, user_id: A, hourly_rate: 1200, effective_from: today, effective_to: null }];
    rpcReplies.apply_hourly_rate_change = { data: { result: "ok", id: "hr-gap", deleted: 0, closed: 0 }, error: null };
    const from = shift(today, -2);
    const res = await setHourlyRate({ userId: A, hourlyRate: 1100, effectiveFrom: from, expectedOpenId: OPEN });
    expect(res).toEqual({ ok: true, id: "hr-gap" });
    expect(call()?.args).toMatchObject({ p_effective_from: from, p_gap_fill: true, p_effective_to: shift(today, -1) });
    expect(rateWrites()).toHaveLength(0);
  });

  it("RPC 가 stale 이면 stale — 기록을 남기지 않는다", async () => {
    rpcReplies.apply_hourly_rate_change = { data: { result: "stale" }, error: null };
    const res = await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: tokyoToday(), expectedOpenId: OPEN });
    expect(res).toEqual({ ok: false, reason: "stale" });
    expect(logs()).toHaveLength(0);
    expect(rateWrites()).toHaveLength(0);
  });

  it.each(["23P01", "23505"])("DB 제약 위반(%s)은 stale — 기록을 남기지 않는다", async (code) => {
    rpcReplies.apply_hourly_rate_change = { data: null, error: { message: "conflict", code } };
    const res = await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: tokyoToday(), expectedOpenId: OPEN });
    expect(res).toEqual({ ok: false, reason: "stale" });
    expect(logs()).toHaveLength(0);
  });

  it("실패(함수 없음 · forbidden · invalid)는 각각의 결과로 — 기록 없음, 되돌릴 쓰기도 없다", async () => {
    const today = tokyoToday();
    // 0101 전에 새 앱이 나간 경우: 함수가 없다
    rpcReplies.apply_hourly_rate_change = { data: null, error: { message: "function not found", code: "PGRST202" } };
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today })).toEqual({ ok: false, reason: "error" });
    rpcReplies.apply_hourly_rate_change = { data: { result: "forbidden" }, error: null };
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today })).toEqual({ ok: false, reason: "forbidden" });
    rpcReplies.apply_hourly_rate_change = { data: { result: "invalid" }, error: null };
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today })).toEqual({ ok: false, reason: "invalid" });
    rpcReplies.apply_hourly_rate_change = { data: { result: "ok" }, error: null }; // id 없음
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today })).toEqual({ ok: false, reason: "error" });
    expect(logs()).toHaveLength(0);
    expect(rateWrites()).toHaveLength(0);
  });

  it("기존 확인은 그대로 — 권한 · 금액 · 날짜 모양 · 대상 · 열린 줄 id 모양이 틀리면 RPC 를 부르지 않는다", async () => {
    const today = tokyoToday();
    rpcReplies.apply_hourly_rate_change = { data: { result: "ok", id: "x" }, error: null };
    deniedCaps.add("wages.manage");
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today })).toEqual({ ok: false, reason: "forbidden" });
    deniedCaps.clear();
    expect(await setHourlyRate({ userId: A, hourlyRate: 0, effectiveFrom: today })).toEqual({ ok: false, reason: "rate_required" });
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: "2026/01/01" })).toEqual({ ok: false, reason: "invalid" });
    expect(await setHourlyRate({ userId: "u-none", hourlyRate: 1300, effectiveFrom: today })).toEqual({ ok: false, reason: "target_invalid" });
    expect(await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: today, expectedOpenId: "nope" })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(rpcCalls).toHaveLength(0);
  });

  it("월급제인 사람은 막는다(RPC 를 부르지 않는다)", async () => {
    tables.employment_type_history = [
      { organization_id: ORG, user_id: A, employment_type: "salaried", effective_from: "2026-01-01", effective_to: null },
    ];
    rpcReplies.apply_hourly_rate_change = { data: { result: "ok", id: "x" }, error: null };
    const res = await setHourlyRate({ userId: A, hourlyRate: 1300, effectiveFrom: tokyoToday() });
    expect(res).toEqual({ ok: false, reason: "salaried_member" });
    expect(rpcCalls).toHaveLength(0);
  });
});
