import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { YURA_TOOL_DEFINITIONS, runYuraTool, type YuraToolContext, type YuraToolLoaders } from "@/lib/ai-yura/chat/chat-tools";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";

/** 「유라에게 묻기」 Y2 — 읽기 도구. 권한은 서버가 먼저 보고, 없으면 데이터를 읽지도 돌려주지도 않는다. 문서 51b §5-2. */

const ORG = "00000000-0000-4000-8000-00000000000a";
const USER = "10000000-0000-4000-8000-000000000001";
const RES = "30000000-0000-4000-8000-000000000001";
const SECRET = "SECRET-DATA";

function ctx(capabilities: string[], surface: "admin" | "mobile" = "admin", context: YuraToolContext["context"] = null): YuraToolContext {
  return { context, session: { capabilities, organization: { id: ORG }, user: { id: USER } } as never, surface, today: "2026-12-22" };
}
function loaders(over: Partial<YuraToolLoaders> = {}) {
  const calls: string[] = [];
  // 핵심 묶음 밖(Y5-2)의 읽기 — 이 파일의 도구는 부르지 않는다. 불리면 실패로 드러난다.
  const unused = async (): Promise<never> => {
    throw new Error("unused loader");
  };
  const base: YuraToolLoaders = {
    assignDay: unused,
    autoMessageRules: unused,
    autoMessageUpcoming: unused,
    conversationOfReservation: unused,
    findGuestConversations: unused,
    guestConversation: unused,
    guestConversations: unused,
    handoffDetail: unused,
    handoffList: unused,
    savedReplies: unused,
    conversationAiState: unused,
    conversationReplySources: unused,
    equipmentGrid: unused,
    knowledgeAnswer: unused,
    knowledgeAnswers: unused,
    knowledgeExcludedReplies: unused,
    knowledgeImportRun: unused,
    knowledgeImportRuns: unused,
    knowledgeImportStatus: unused,
    knowledgeReviewQueue: unused,
    referenceSource: unused,
    referenceSources: unused,
    replyCandidates: unused,
    replyEvidenceText: unused,
    roomCodeStatus: unused,
    complaint: unused,
    complaints: unused,
    guestReview: unused,
    guestReviews: unused,
    lostItem: unused,
    lostItems: unused,
    maintenanceReport: unused,
    maintenanceReports: unused,
    myAttendanceRecords: unused,
    myAttendanceToday: unused,
    myCorrectionRequests: unused,
    myLeaveRequests: unused,
    myLeaveSummary: unused,
    myResidenceCard: unused,
    myTransport: unused,
    newsAnnouncement: unused,
    newsAnnouncements: unused,
    newsBoardPost: unused,
    newsBoardPosts: unused,
    newsMyBoardReports: unused,
    newsNotifications: unused,
    suggestionsList: unused,
    suggestionsOne: unused,
    attendanceReview: unused,
    attendanceToday: unused,
    requestStaff: unused,
    attendanceRoster: unused,
    attendanceStaff: unused,
    leaveBalances: unused,
    leaveQueue: unused,
    leaveRequest: unused,
    pendingCorrections: unused,
    recordHistory: unused,
    staffAttendanceMonth: unused,
    transportClaim: unused,
    transportMonth: unused,
    announcementReaders: unused,
    announcementReadList: unused,
    inviteCodes: unused,
    jobApplications: unused,
    myPay: unused,
    aiSettingsStatus: unused,
    automationStatus: unused,
    activityLog: unused,
    autoReplyStatus: unused,
    buildingGuestGuide: unused,
    checkinArrivals: unused,
    checkinDevices: unused,
    checkinSettings: unused,
    checkinStay: unused,
    ringingStaffCalls: unused,
    connectionUsage: unused,
    integrationStatus: unused,
    notificationChannels: unused,
    webhookStatus: unused,
    payAllowances: unused,
    payrollCarryOver: unused,
    payrollStatus: unused,
    staffDirectory: unused,
    staffDocuments: unused,
    tasksMine: unused,
    tasksProject: unused,
    tasksProjects: unused,
    tasksReportSchedule: unused,
    tasksTask: unused,
    orderRequest: unused,
    orderRequests: unused,
    reviewScores: unused,
    assignOpenCounts: unused,
    assignSuggestPreview: unused,
    changeHistory: unused,
    cleaningRecords: unused,
    cleaningRooms: unused,
    fieldStaff: unused,
    linenReturns: unused,
    myShift: unused,
    personShift: unused,
    countries: unused,
    moveTargets: unused,
    opsRooms: unused,
    recentBookings: unused,
    revenueCompare: unused,
    revenueMonth: unused,
    roomAvailability: unused,
    roomOtaLinks: unused,
    cleaningDay: async (_s, date) => {
      calls.push(`cleaningDay:${date}`);
      return {
        date,
        tasks: [
          { building: "North House", status: "done" },
          { building: "North House", status: "pending" },
          { building: "South House", status: "progress" },
          { building: "South House", status: "cancelled" },
        ],
      };
    },
    handoffCounts: async () => {
      calls.push("handoffCounts");
      return { mine: 1, others: 2, overdue: 1, unclaimed: 3 };
    },
    reservationDetail: async (id) => {
      calls.push(`reservationDetail:${id}`);
      return {
        detail: { channelName: "Airbnb", checkIn: "2026-12-24", checkOut: "2026-12-26", commission: 1500, guestName: SECRET, id, numAdult: 2, numChild: 0, price: 30000, propertyName: "North House", roomLabel: "201", status: "confirmed" },
        ok: true,
      };
    },
    salesSummary: async (_s, filters) => {
      calls.push(`salesSummary:${filters.mode}:${filters.mode === "monthly" ? filters.month : filters.start}`);
      return {
        byProperty: [
          { adr: 10000, availableNights: 62, includedInTotals: true, occupancyPct: 50, occupiedNights: 31, propertyName: "North House", revenue: 310000 },
          { adr: 20000, availableNights: 31, includedInTotals: false, occupancyPct: 100, occupiedNights: 31, propertyName: "Owner Flat", revenue: 620000 },
        ],
        currencyCode: "USD",
        days: 31,
        endExclusive: "2027-01-01",
        reservationCount: 12,
        start: "2026-12-01",
        totals: { adr: 10000, availableNights: 62, commission: 31000, net: 279000, occupancyPct: 50, occupiedNights: 31, revenue: 310000, revpar: 5000, roomCount: 2 },
      };
    },
    searchReservations: async (query) => {
      calls.push(`searchReservations:${query}`);
      return {
        ok: true,
        results: Array.from({ length: 14 }, (_, i) => ({ channel: "Airbnb", checkIn: "2026-12-24", checkOut: "2026-12-26", guestName: `Guest ${i}`, id: `r-${i}`, isCancelled: false, propertyName: "North House", roomLabel: "201" })),
      };
    },
    todayCounts: async () => {
      calls.push("todayCounts");
      return { checkIns: 3, checkOuts: 5, date: "2026-12-22" };
    },
    vacantGaps: async () => {
      calls.push("vacantGaps");
      return {
        currencyCode: "USD",
        gaps: [{ averagePrice: 120, checkOut: "2026-12-24", minStay: 2, nights: 2, openEnded: false, roomKey: "North House::201", start: "2026-12-22" }],
        lastNight: "2027-01-20",
        rooms: [{ key: "North House::201", propertyName: "North House", roomLabel: "201" }],
        roomsWithoutRates: [],
        start: "2026-12-22",
        today: "2026-12-22",
        urgent: [{ date: "2026-12-22", roomKey: "North House::201" }],
        urgentDays: 3,
        urgentExcluded: [],
      };
    },
    vacantRooms: async () => {
      calls.push("vacantRooms");
      return {
        blocks: [],
        endExclusive: "2027-02-01",
        from: "2026-12-01",
        rooms: [{ key: "North House::201", propertyName: "North House", roomLabel: "201" }],
        stays: [],
        today: "2026-12-22",
      };
    },
    ...over,
  };
  return { calls, loaders: base };
}
const MANAGER = ["admin_web.access", "ops_admin.access", "ops_calendar.view", "cleaning.read_all", "guest_messages.view", "guest_messages.reply"];
const STAFF: string[] = [];

describe("도구 목록", () => {
  it("읽기 도구 8개 — 이름 · 설명 · 입력 모양이 있다", () => {
    expect(YURA_TOOL_DEFINITIONS.map((t) => t.name).sort()).toEqual(
      ["cleaning_status", "find_reservations", "open_handoffs", "reservation_detail", "sales_summary", "today_arrivals_departures", "vacant_gaps", "vacant_rooms"].sort(),
    );
    for (const tool of YURA_TOOL_DEFINITIONS) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.input_schema.type).toBe("object");
    }
  });
});

describe("권한 — 서버가 먼저 본다", () => {
  it.each([
    ["sales_summary", {}],
    ["find_reservations", { query: "kim" }],
    ["reservation_detail", { reservationId: RES }],
    ["cleaning_status", {}],
    ["open_handoffs", {}],
    ["vacant_rooms", {}],
    ["vacant_gaps", {}],
  ])("권한 없는 사람의 %s 는 no_permission — 읽지도 않고 데이터도 없다", async (name, input) => {
    const { calls, loaders: l } = loaders();
    const result = await runYuraTool(name, input, ctx(STAFF, "mobile"), l);
    expect(result).toEqual({ error: "no_permission", ok: false });
    expect(calls).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("같은 질문이라도 매니저는 숫자를 받는다", async () => {
    const { loaders: l } = loaders();
    const staff = await runYuraTool("sales_summary", {}, ctx(STAFF), l);
    const manager = await runYuraTool("sales_summary", {}, ctx(MANAGER), l);
    expect(staff.ok).toBe(false);
    expect(manager.ok && (manager.data as { totals: { revenue: number } }).totals.revenue).toBe(310000);
  });

  it("오늘 체크인 · 체크아웃 수는 멤버면 본다", async () => {
    const { loaders: l } = loaders();
    const result = await runYuraTool("today_arrivals_departures", {}, ctx(STAFF, "mobile"), l);
    expect(result).toEqual({
      data: { checkIns: 3, checkOuts: 5, date: "2026-12-22" },
      evidence: [{ href: "/mobile/calendar", kind: "arrivals_departures", label: "2026-12-22", params: { month: "2026-12" } }],
      ok: true,
    });
  });

  it("예약 화면 권한만 있으면 예약은 보되 금액은 받지 못한다", async () => {
    const { loaders: l } = loaders();
    const viewer = await runYuraTool("reservation_detail", { reservationId: RES }, ctx(["ops_calendar.view"]), l);
    expect(viewer.ok).toBe(true);
    expect(viewer.ok && viewer.data).not.toHaveProperty("price");
    expect(viewer.ok && viewer.data).not.toHaveProperty("commission");
    const admin = await runYuraTool("reservation_detail", { reservationId: RES }, ctx(MANAGER), l);
    expect(admin.ok && admin.data).toMatchObject({ commission: 1500, price: 30000 });
  });

  it("아래 층(화면 액션)이 거절하면 그대로 no_permission", async () => {
    const { loaders: l } = loaders({ searchReservations: async () => ({ error: "forbidden", ok: false }), reservationDetail: async () => ({ error: "forbidden", ok: false }) });
    expect(await runYuraTool("find_reservations", { query: "kim" }, ctx(MANAGER), l)).toEqual({ error: "no_permission", ok: false });
    expect(await runYuraTool("reservation_detail", { reservationId: RES }, ctx(MANAGER), l)).toEqual({ error: "no_permission", ok: false });
  });
});

describe("근거 — 묻는 화면 쪽 주소만", () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ["today_arrivals_departures", {}, "/admin/calendar", "/mobile/calendar"],
    ["sales_summary", {}, "/admin/ops/calendar", "/mobile/ops/calendar"],
    ["find_reservations", { query: "kim" }, "/admin/ops/calendar", "/mobile/calendar"],
    ["reservation_detail", { reservationId: RES }, "/admin/ops/calendar", "/mobile/calendar"],
    ["cleaning_status", {}, "/admin/cleaning", "/mobile/cleaning"],
    ["open_handoffs", {}, "/admin/handoffs", "/mobile/handoffs"],
    ["vacant_rooms", {}, "/admin/calendar", "/mobile/calendar"],
    ["vacant_gaps", {}, "/admin/ops/calendar", "/mobile/ops/calendar"],
  ];
  it.each(cases)("%s", async (name, input, adminHref, mobileHref) => {
    const { loaders: l } = loaders();
    for (const [surface, href, other] of [["admin", adminHref, "/mobile"], ["mobile", mobileHref, "/admin"]] as const) {
      const result = await runYuraTool(name, input, ctx(MANAGER, surface), l);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.evidence.length).toBeGreaterThan(0);
      for (const item of result.evidence) {
        expect(item.href).toBe(href);
        expect(item.href?.startsWith(other)).toBe(false);
      }
      // 저장 층이 받는 모양이어야 한다.
      expect(normalizeYuraEvidence(result.evidence)).toEqual(result.evidence);
    }
  });
});

describe("도구별 결과", () => {
  it("매출 — 달을 주지 않으면 오늘이 든 달, 통화는 회사 값", async () => {
    const { calls, loaders: l } = loaders();
    const result = await runYuraTool("sales_summary", {}, ctx(MANAGER), l);
    expect(calls).toEqual(["salesSummary:monthly:2026-12"]);
    expect(result.ok && result.data).toMatchObject({ currencyCode: "USD", period: { days: 31, endExclusive: "2027-01-01", start: "2026-12-01" }, reservationCount: 12 });
    expect(result.ok && result.evidence).toEqual([{ href: "/admin/ops/calendar", kind: "sales", label: "2026-12", params: { mode: "monthly", ym: "2026-12" } }]);
    // 합계에서 빠진 건물은 모델이 알 수 있게 표시가 간다 — 합계와 건물 줄의 합이 달라도 설명할 수 있다.
    const byProperty = (result.ok ? (result.data as { byProperty: Array<{ property: string; includedInTotals: boolean }> }).byProperty : []).map((p) => [p.property, p.includedInTotals]);
    expect(byProperty).toEqual([["North House", true], ["Owner Flat", false]]);
    expect(YURA_TOOL_DEFINITIONS.find((tool) => tool.name === "sales_summary")?.description).toMatch(/includedInTotals/);
    await runYuraTool("sales_summary", { month: "2026-11" }, ctx(MANAGER), l);
    await runYuraTool("sales_summary", { period: "next_30_days" }, ctx(MANAGER), l);
    expect(calls.slice(1)).toEqual(["salesSummary:monthly:2026-11", "salesSummary:rolling:2026-12-22"]);
  });

  it("예약 찾기 — 10건까지, 연락처 없이, 전체 건수는 따로", async () => {
    const { loaders: l } = loaders();
    const result = await runYuraTool("find_reservations", { query: "  kim " }, ctx(MANAGER, "mobile"), l);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { total: number; reservations: Array<Record<string, unknown>> };
    expect(data.total).toBe(14);
    expect(data.reservations).toHaveLength(10);
    expect(Object.keys(data.reservations[0]).sort()).toEqual(["cancelled", "channel", "checkIn", "checkOut", "guestName", "id", "property", "room"]);
    expect(result.evidence[0]).toEqual({ href: "/mobile/calendar", id: "r-0", kind: "reservation", label: "2026-12-24 – 2026-12-26", params: { month: "2026-12", reservationId: "r-0" } });
    expect(result.evidence.length).toBeLessThanOrEqual(3);
  });

  it("「이 예약」 — id 를 주지 않으면 지금 보고 있는 예약", async () => {
    const { calls, loaders: l } = loaders();
    const result = await runYuraTool("reservation_detail", {}, ctx(MANAGER, "admin", { id: RES, kind: "reservation" }), l);
    expect(calls).toEqual([`reservationDetail:${RES}`]);
    expect(result.ok && result.evidence[0]).toEqual({ href: "/admin/ops/calendar", id: RES, kind: "reservation", label: "2026-12-24 – 2026-12-26", params: { start: "2026-12-24" } });
    expect(await runYuraTool("reservation_detail", {}, ctx(MANAGER), l)).toEqual({ error: "invalid_input", ok: false });
    expect(await runYuraTool("reservation_detail", {}, ctx(MANAGER, "admin", { id: RES, kind: "cleaning" }), l)).toEqual({ error: "invalid_input", ok: false });
  });

  it("예약 상세 — 연락처 · 주소 · 메모 같은 칸은 나가지 않는다", async () => {
    const { loaders: l } = loaders({
      reservationDetail: async (id) => ({
        detail: { address: SECRET, channelName: "Airbnb", checkIn: "2026-12-24", checkOut: "2026-12-26", commission: 1, email: SECRET, guestComments: SECRET, guestName: "Kim", id, internalNotes: SECRET, numAdult: 2, numChild: 0, phone: SECRET, price: 1, propertyName: "North House", roomLabel: "201", status: "confirmed" } as never,
        ok: true,
      }),
    });
    const result = await runYuraTool("reservation_detail", { reservationId: RES }, ctx(MANAGER), l);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("청소 — 상태별 · 건물별 수(건물 이름은 데이터 그대로)", async () => {
    const { calls, loaders: l } = loaders();
    const result = await runYuraTool("cleaning_status", { date: "2026-12-23" }, ctx(MANAGER), l);
    expect(calls).toEqual(["cleaningDay:2026-12-23"]);
    expect(result.ok && result.data).toEqual({
      byBuilding: [
        { building: "North House", done: 1, inProgress: 0, notStarted: 1, total: 2 },
        { building: "South House", done: 0, inProgress: 1, notStarted: 0, total: 1 },
      ],
      cancelled: 1,
      date: "2026-12-23",
      done: 1,
      inProgress: 1,
      notStarted: 1,
      total: 3,
    });
    expect(result.ok && result.evidence).toEqual([{ href: "/admin/cleaning", kind: "cleaning", label: "2026-12-23", params: { date: "2026-12-23" } }]);
  });

  it("넘긴 일 — 수만", async () => {
    const { loaders: l } = loaders();
    const result = await runYuraTool("open_handoffs", {}, ctx(MANAGER, "mobile"), l);
    expect(result.ok && result.data).toEqual({ claimedByOthers: 2, mine: 1, open: 6, overdue: 1, unclaimed: 3 });
  });
});

describe("입력 · 실패", () => {
  it("모르는 도구 · 틀린 입력은 invalid_input — 읽지 않는다", async () => {
    const { calls, loaders: l } = loaders();
    for (const [name, input] of [
      ["drop_tables", {}],
      ["sales_summary", { month: "2026-13" }],
      ["sales_summary", { month: "12월" }],
      ["sales_summary", { period: "forever" }],
      ["find_reservations", {}],
      ["find_reservations", { query: " " }],
      ["find_reservations", { query: "x".repeat(101) }],
      ["reservation_detail", { reservationId: "1 or 1=1" }],
      ["cleaning_status", { date: "tomorrow" }],
      ["cleaning_status", { date: "2026-02-31" }],
      ["sales_summary", "not-an-object"],
    ] as Array<[string, unknown]>) {
      expect(await runYuraTool(name, input, ctx(MANAGER), l)).toEqual({ error: "invalid_input", ok: false });
    }
    expect(calls).toEqual([]);
  });

  it("읽기가 실패하면 failed — 지어낸 숫자를 주지 않는다", async () => {
    const boom = async () => {
      throw new Error("db down with " + SECRET);
    };
    const { loaders: l } = loaders({ cleaningDay: async () => null, handoffCounts: boom, salesSummary: boom, todayCounts: async () => null, vacantGaps: async () => null, vacantRooms: boom });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const name of ["cleaning_status", "open_handoffs", "sales_summary", "today_arrivals_departures", "vacant_gaps", "vacant_rooms"]) {
      const result = await runYuraTool(name, {}, ctx(MANAGER), l);
      expect(result).toEqual({ error: "failed", ok: false });
    }
  });

  it("없는 예약은 not_found", async () => {
    const { loaders: l } = loaders({ reservationDetail: async () => ({ error: "not_found", ok: false }) });
    expect(await runYuraTool("reservation_detail", { reservationId: RES }, ctx(MANAGER), l)).toEqual({ error: "not_found", ok: false });
  });
});
