import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// 회사를 바꿨는지의 확인은 `yura-company-guard.test.ts` 가 따로 본다.
vi.mock("@/lib/ai-yura/chat/company-guard", () => ({ sameCompany: async () => true }));

/**
 * 유라 Y5-3 청소 묶음 3개 — 객실 정비 · 객실 정비 배정 · 리넨 반납(문서 51c 「Y5-3 에서 정한 세부」).
 * 실제 로더 포장과 도구를 이어서 돌린다 — 화면이 읽는 본체만 가짜다.
 */

const mocks = vi.hoisted(() => ({
  adminLinen: vi.fn(),
  catalog: vi.fn(),
  catalogOrThrow: vi.fn(),
  dayBoard: vi.fn(),
  fieldMembers: vi.fn(),
  history: vi.fn(),
  ledger: vi.fn(),
  myShift: vi.fn(),
  openCounts: vi.fn(),
  personShift: vi.fn(),
  preview: vi.fn(),
  sessions: vi.fn(),
  today: vi.fn(),
}));
vi.mock("@/lib/admin-calendar-dashboard", () => ({ getAdminCalendarDashboardData: vi.fn(), toJstDateString: () => "2026-12-22" }));
vi.mock("@/lib/ops-calendar", () => ({ getOpsCalendarData: vi.fn(), getOpsRecentBookings: vi.fn(), getOpsRoomLines: vi.fn(), opsCalendarWindow: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ service: true }) }));
vi.mock("@/lib/home", () => ({ getHomeCheckInOutCounts: vi.fn() }));
vi.mock("@/lib/cleaning", () => ({
  canReadAllCleaningSessions: (session: { capabilities: string[] }) => session.capabilities.includes("cleaning.read_all"),
  getCleaningOperatingDateKey: () => "2026-12-22",
  getOrgCleaningSessionsFiltered: mocks.sessions,
}));
vi.mock("@/lib/ops-sales-summary-server", () => ({ getOpsSalesSummary: vi.fn() }));
vi.mock("@/actions/ops-calendar-search", () => ({ loadOpsReservationPlacement: vi.fn(), searchOpsReservations: vi.fn() }));
vi.mock("@/actions/ops-calendar", () => ({ loadOpsChangeHistory: vi.fn(), loadReservationDetail: vi.fn(), loadReservationMoveTargets: vi.fn(), loadRoomAvailability: vi.fn() }));
vi.mock("@/actions/ops-ota-links", () => ({ loadRoomOtaLinks: vi.fn() }));
vi.mock("@/lib/ai-handoffs/server", () => ({ loadHandoffQueue: vi.fn() }));
vi.mock("@/lib/ops-countries-server", () => ({ getOpsCountriesData: vi.fn(), resolveCountriesFilters: vi.fn() }));
vi.mock("@/lib/ops-revenue-server", () => ({ getOpsRevenueCompareData: vi.fn(), getOpsRevenueData: vi.fn() }));
vi.mock("@/lib/admin-cleaning", () => ({ getAdminCleaningHistory: mocks.history, getAdminCleaningToday: mocks.today }));
vi.mock("@/app/admin/cleaning-assign/actions", () => ({ loadOpenCountsForMonth: mocks.openCounts, loadPersonShiftForPanel: mocks.personShift, previewMonthSuggestions: mocks.preview }));
vi.mock("@/lib/cleaning-assign/data", () => ({ loadDayBoard: mocks.dayBoard, loadFieldMembers: mocks.fieldMembers, loadMyShift: mocks.myShift }));
vi.mock("@/lib/admin-linen-returns", () => ({ defaultRangeTokyo: () => ({ from: "2026-12-01", to: "2026-12-31" }), getAdminLinenReturns: mocks.adminLinen }));
vi.mock("@/lib/linen-returns", () => ({ getLinenLedgerRecordsByRange: mocks.ledger }));
vi.mock("@/lib/rooms", () => ({ getActiveRoomCatalogOrThrow: mocks.catalogOrThrow, getActiveRoomCatalogServer: mocks.catalog }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ server: true }) }));

import { yuraEvidenceHref } from "@/components/ai/yura-chat/yura-chat-model";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";
import { runYuraTool, type YuraToolContext } from "@/lib/ai-yura/chat/chat-tools";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { clockOf, inclusiveDays, monthBounds } from "@/lib/ai-yura/tools/cleaning-args";
import {
  ASSIGN_PEOPLE_MAX,
  CLEANING_MONTHS_AHEAD,
  CLEANING_MONTHS_BACK,
  CLEANING_RECORDS_MAX,
  CLEANING_ROOMS_MAX,
  LINEN_RECORDS_MAX,
  YURA_CLEANING_ASSIGN_BUNDLE,
  YURA_CLEANING_BUNDLE,
  YURA_LINEN_BUNDLE,
} from "@/lib/ai-yura/tools/cleaning-bundle";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { bundleDescriptionChars, BUNDLE_DESCRIPTION_CHARS_MAX } from "../yura-actions/action-coverage";

const TODAY = "2026-12-22";
const ME = "10000000-0000-4000-8000-000000000001";
const KIM_A = "20000000-0000-4000-8000-00000000000a";
const KIM_B = "20000000-0000-4000-8000-00000000000b";
const LEE = "20000000-0000-4000-8000-00000000000c";
const SECRET = "SECRET-DO-NOT-LEAK";
/** 객실 정비 화면의 담당 이름표(`data.staff`). */
const DIRECTORY = [{ id: KIM_A, name: "Kim" }, { id: KIM_B, name: "Kim" }, { id: LEE, name: "Lee" }];
const CATALOG = [{ propertyName: "South" }, { propertyName: "North" }, { propertyName: "North" }];

/** 역할 — 권한 묶음은 `src/config/capabilities` 의 단계 기본값을 줄인 것. */
const ADMIN = ["admin_web.access", "cleaning.work", "cleaning.read_all", "cleaning.assign"];
const MANAGER = ADMIN;
const STAFF = ["cleaning.work"];
/** 권한은 있지만 관리자 웹에 못 들어가는 사람. */
const NO_WEB = ["cleaning.work", "cleaning.read_all", "cleaning.assign"];

const TOOLS = [...YURA_CLEANING_BUNDLE.tools, ...YURA_CLEANING_ASSIGN_BUNDLE.tools, ...YURA_LINEN_BUNDLE.tools];

function ctx(capabilities: string[], surface: "admin" | "mobile" = "admin", over: Record<string, unknown> = {}): YuraToolContext {
  return { context: null, session: { capabilities, enabledFeatures: [], organization: { id: "org-1" }, supportMode: null, user: { id: ME }, ...over } as never, surface, today: TODAY };
}
const run = (name: string, input: Record<string, unknown>, context = ctx(ADMIN)) => runYuraTool(name, input, context, yuraToolLoaders, TOOLS);
const dataOf = (result: Awaited<ReturnType<typeof run>>) => {
  if (!result.ok) throw new Error(`tool failed: ${result.error}`);
  return result.data as Record<string, never>;
};
const evidenceOf = (result: Awaited<ReturnType<typeof run>>) => {
  if (!result.ok) throw new Error(`tool failed: ${result.error}`);
  return result.evidence;
};
const NO_PERMISSION = { error: "no_permission", ok: false };
const INVALID = { error: "invalid_input", ok: false };
const FAILED = { error: "failed", ok: false };
const everyMock = () => Object.values(mocks);
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const noRead = () => {
  for (const mock of everyMock()) expect(mock).not.toHaveBeenCalled();
};

const task = (over: Record<string, unknown> = {}) => ({
  assigneeIds: [],
  buildingRaw: "North",
  closed: false,
  end: null,
  guestCount: 4,
  guestName: SECRET,
  hasArrivalToday: true,
  memo: SECRET,
  note: SECRET,
  partial: null,
  proxy: false,
  room: "201",
  staffId: KIM_A,
  staffName: "Kim",
  start: "10:00",
  status: "progress",
  type: "checkout",
  workers: [],
  ...over,
});
const historyItem = (over: Record<string, unknown> = {}) => ({
  buildingRaw: "North",
  closed: false,
  date: "2026-12-10",
  dur: 45,
  id: SECRET,
  note: SECRET,
  photoUrl: SECRET,
  proxy: false,
  room: "201",
  staffId: KIM_A,
  staffName: "Kim",
  start: "10:00",
  status: "done",
  type: "checkout",
  ...over,
});
const board = (over: Record<string, unknown> = {}) => ({
  counts: { applied: 2, assigned: 1, notApplied: 1, open: 1, rooms: 2, waiting: 1 },
  date: "2026-12-24",
  people: [{ applied: true, cancelReason: SECRET, cancelRequested: false, cancelled: false, load: 2, name: "Kim", notApplied: false, note: SECRET, phone: SECRET, rooms: [{ id: "r1" }], startMinutes: 570, trainee: true, userId: KIM_A }],
  rooms: [
    { cancelled: false, carryDays: 0, deferReason: SECRET, deferredUntil: null, guestName: SECRET, hasTurnover: true, memo: SECRET, people: [{ name: "Kim", phone: SECRET, userId: KIM_A }], propertyName: "North", resolvedHold: false, roomLabel: "201", status: "assigned" },
    { cancelled: false, carryDays: 1, deferredUntil: null, hasTurnover: false, people: [], propertyName: "South", resolvedHold: false, roomLabel: "301", status: "open" },
  ],
  ...over,
});
const myShift = (over: Record<string, unknown> = {}) => ({
  days: [
    { cancelRequested: false, date: "2026-12-23", rooms: 2, state: "assigned" },
    { cancelRequested: false, date: "2026-12-24", rooms: 0, state: "free" },
    { cancelRequested: false, date: "2026-12-25", rooms: 0, state: "waiting" },
  ],
  details: [{ cancelReason: SECRET, cancelRequested: false, cancelled: false, date: "2026-12-23", note: SECRET, rooms: [{ mates: ["Lee"], propertyName: "North", roomLabel: "201" }], startMinutes: 570, state: "assigned" }],
  summary: { applied: 2, assigned: 1 },
  upcoming: [{ cancelReason: SECRET, cancelRequested: false, cancelled: false, date: "2026-12-23", note: SECRET, rooms: [{ mates: ["Lee"], propertyName: "North", roomLabel: "201" }], startMinutes: 570, state: "assigned" }],
  ...over,
});
const personShift = () => ({
  data: {
    days: [{ cancelRequested: false, date: "2026-12-10", noRecord: false, rooms: 1, state: "worked" }],
    details: [
      {
        assignedAt: SECRET,
        assignedBy: SECRET,
        byAdmin: true,
        cancelReason: SECRET,
        cancelRequested: false,
        date: "2026-12-10",
        noRecord: false,
        openRooms: 0,
        rooms: [{ mates: [], propertyName: "North", roomLabel: "201", session: { completedAt: "2026-12-10T02:00:00Z", endUnknown: false, minutes: 60, startedAt: "2026-12-10T01:00:00Z" } }],
        startMinutes: 570,
        state: "worked",
      },
    ],
    person: { name: "Kim", phone: SECRET, startMinutes: 540, trainee: true, userId: KIM_A },
    summary: { applied: 3, assigned: 2, rooms: 4, worked: 1 },
  },
  ok: true,
});
const linenRecord = (buildingName: string, over: Record<string, unknown> = {}) => ({
  buildingName,
  id: SECRET,
  lines: [{ itemId: SECRET, name: "Sheet", quantity: 3 }, { itemId: SECRET, name: "Towel", quantity: 2 }],
  note: SECRET,
  photoPaths: [SECRET],
  registeredAt: "2026-12-10T01:00:00Z",
  registrantName: "Kim",
  totalQuantity: 5,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.catalog.mockResolvedValue([]);
  mocks.catalogOrThrow.mockResolvedValue([]);
});

describe("묶음 — 누구에게 실리나", () => {
  const keysFor = (capabilities: string[], surface: "admin" | "mobile", over: Record<string, unknown> = {}) =>
    loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { ok: false }), session: ctx(capabilities, surface, over).session, surface })
      .map((bundle) => bundle.key)
      .filter((key) => ["cleaning", "cleaning_assign", "linen"].includes(key));

  it("어드민 · 매니저: 대시보드에서 셋 다, 모바일에서는 배정 묶음이 없다(배정 화면은 대시보드에만 있다)", () => {
    expect(keysFor(ADMIN, "admin")).toEqual(["cleaning", "cleaning_assign", "linen"]);
    expect(keysFor(MANAGER, "mobile")).toEqual(["cleaning", "linen"]);
  });
  it("스태프: 청소 · 리넨만 — 배정 묶음은 이름도 없다. 스태프용 묶음은 관리자 웹 접근을 요구하지 않는다", () => {
    expect(keysFor(STAFF, "mobile")).toEqual(["cleaning", "linen"]);
    expect(YURA_CLEANING_BUNDLE.allCapability).toBeUndefined();
    expect(YURA_LINEN_BUNDLE.allCapability).toBeUndefined();
  });
  it("관리자 웹 접근이 없으면 배정 권한이 있어도 배정 묶음이 없다", () => {
    expect(keysFor(NO_WEB, "admin")).toEqual(["cleaning", "linen"]);
  });
  it("청소 권한이 하나도 없으면 청소 묶음이 없다 — 리넨은 회사 사람이면 누구나", () => {
    expect(keysFor(["admin_web.access"], "admin")).toEqual(["linen"]);
    expect(keysFor([], "mobile")).toEqual(["linen"]);
  });
  it("지원 보기 세션에는 하나도 없다", () => {
    expect(keysFor(ADMIN, "admin", { supportMode: { organizationId: "org-1" } })).toEqual([]);
  });
  it("세 묶음 모두 읽기 도구뿐이고 설명 합계가 상한 안이다", () => {
    for (const bundle of [YURA_CLEANING_BUNDLE, YURA_CLEANING_ASSIGN_BUNDLE, YURA_LINEN_BUNDLE]) {
      expect(bundle.tools.every((tool) => tool.risk === "read" && tool.outside === "none" && !tool.secretOutput)).toBe(true);
      expect(bundleDescriptionChars(bundle)).toBeLessThanOrEqual(BUNDLE_DESCRIPTION_CHARS_MAX);
    }
  });
});

describe("낱말 고르기", () => {
  const session = ctx([...ADMIN, "ops_admin.access", "ops_calendar.view"]).session;
  const pick = (question: string, surface: "admin" | "mobile" = "admin") =>
    pickYuraBundles({ context: null, question }, loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { ok: false }), session, surface }));

  it("청소 · 배정 · 리넨 질문이 제 묶음을 고른다(ko · ja · en)", () => {
    expect(pick("12월 청소 기록 보여줘")).toEqual(["cleaning"]);
    expect(pick("今月の清掃記録を見せて")).toEqual(["cleaning"]);
    expect(pick("who cleaned 201 last week?")).toEqual(["cleaning"]);
    expect(pick("내일 미배정 객실 몇 개야?")).toContain("cleaning_assign");
    expect(pick("明日の割り当てを教えて")).toContain("cleaning_assign");
    expect(pick("who is unassigned tomorrow?")).toContain("cleaning_assign");
    expect(pick("이번 달 린넨 반납")).toEqual(["linen"]);
    expect(pick("今月のリネン返却")).toEqual(["linen"]);
    expect(pick("linen returns this month")).toEqual(["linen"]);
  });
  it("모바일에서는 배정 묶음을 고르지 않는다", () => {
    expect(pick("내일 청소 배정 알려줘", "mobile")).toEqual(["cleaning"]);
  });
  it("앞선 묶음의 질문은 그대로다 — 청소 묶음이 끼어들지 않는다", () => {
    for (const question of ["오늘 빈방 알려줘", "객실 비었는지 봐줘", "지난달 매출 작년이랑 비교해줘", "손님 안내 방법 알려줘", "最近の予約を見せて", "is 201 available next week?"]) {
      const picked = pick(question);
      for (const key of ["cleaning", "cleaning_assign", "linen"]) expect(picked).not.toContain(key);
    }
  });
});

describe("cleaning_rooms — 객실별 청소", () => {
  it("화면과 같은 본체 · 같은 인자로 읽고, 방 기준 상태로 돌려준다(일부만 끝낸 방은 진행 중)", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task({ partial: { done: 1, need: 2 }, status: "done" }), task({ buildingRaw: "South", room: "301", status: "pending" })] });
    const context = ctx(MANAGER);
    const result = await run("cleaning_rooms", { date: "2026-12-24" }, context);
    expect(mocks.today).toHaveBeenCalledWith(context.session, "2026-12-24");
    const data = dataOf(result);
    expect(data.total).toBe(2);
    expect((data.rooms as Array<{ status: string }>).map((room) => room.status)).toEqual(["progress", "pending"]);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(evidenceOf(result)).toEqual([{ href: "/admin/cleaning", kind: "cleaning", label: "2026-12-24", params: { date: "2026-12-24" } }]);
  });
  it("날짜를 안 주면 오늘, 건물 · 상태로 좁힌다", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task(), task({ buildingRaw: "South", room: "301", status: "pending" })] });
    const data = dataOf(await run("cleaning_rooms", { property: "south", status: "pending" }));
    expect(mocks.today.mock.calls[0][1]).toBe(TODAY);
    expect(data).toMatchObject({ property: "South", total: 1 });
    expect(dataOf(await run("cleaning_rooms", { property: "West" }))).toMatchObject({ propertiesWithCleaning: ["North", "South"], propertyNotInList: true });
  });
  it("전체 보기 권한이 없으면(스태프) 읽지 않는다 — 대시보드에서는 관리자 웹 접근도 필요하다", async () => {
    expect(await run("cleaning_rooms", {}, ctx(STAFF, "mobile"))).toEqual(NO_PERMISSION);
    expect(await run("cleaning_rooms", {}, ctx(["admin_web.access", "cleaning.work"]))).toEqual(NO_PERMISSION);
    expect(await run("cleaning_rooms", {}, ctx(NO_WEB))).toEqual(NO_PERMISSION);
    noRead();
  });
  it("한 곳이라도 못 읽으면 0 이 아니라 failed, 청소가 없는 날은 따로 표시한다", async () => {
    mocks.today.mockResolvedValue({ loadError: true, tasks: [] });
    expect(await run("cleaning_rooms", {})).toEqual(FAILED);
    mocks.today.mockRejectedValue(new Error("db"));
    expect(await run("cleaning_rooms", {})).toEqual(FAILED);
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [] });
    expect(dataOf(await run("cleaning_rooms", {}))).toEqual({ date: TODAY, noCleaningThatDay: true, total: 0 });
  });
  it("목록은 상한까지, 나머지는 수로 알린다. 틀린 날짜 · 상태는 거절한다", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: Array.from({ length: CLEANING_ROOMS_MAX + 7 }, (_, index) => task({ room: String(index) })) });
    const data = dataOf(await run("cleaning_rooms", {}));
    expect(data.rooms).toHaveLength(CLEANING_ROOMS_MAX);
    expect(data).toMatchObject({ roomsOmitted: 7, total: CLEANING_ROOMS_MAX + 7 });
    for (const input of [{ date: "2026-13-01" }, { date: "12/24" }, { date: "2026-02-30" }, { status: "late" }, { property: 3 }]) expect(await run("cleaning_rooms", input)).toEqual(INVALID);
  });
});

describe("화면 맞추기 — 경로 경계", () => {
  const session = ctx([...ADMIN, "ops_admin.access", "ops_calendar.view", "ops_revenue.view"]).session;
  const loadable = (surface: "admin" | "mobile") => loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { ok: false }), session, surface });
  const onScreen = (path: string, surface: "admin" | "mobile" = "admin") => pickYuraBundles({ context: { kind: "screen", path }, question: "이 화면 설명해 줘" }, loadable(surface));

  it("이름이 앞부분만 같은 다른 화면에는 맞지 않는다(/admin/cleaning ↔ /admin/cleaning-assign)", () => {
    expect(onScreen("/admin/cleaning-assign")).toEqual(["cleaning_assign"]);
    expect(onScreen("/admin/cleaning")).toEqual(["cleaning"]);
    expect(onScreen("/admin/cleaning?date=2026-12-24")).toEqual(["cleaning"]);
    expect(onScreen("/admin/linen-returns-old")).toEqual([]);
  });
  it("하위 화면은 그대로 맞는다 — 앞선 묶음도 같다", () => {
    expect(onScreen("/mobile/cleaning/records", "mobile")).toEqual(["cleaning"]);
    expect(onScreen("/mobile/linen-return/ledger", "mobile")).toEqual(["linen"]);
    const reports = YURA_BUNDLES.find((bundle) => bundle.screens?.includes("/admin/ops/revenue"))!;
    expect(loadable("admin").map((bundle) => bundle.key)).toContain(reports.key);
    expect(onScreen("/admin/ops/revenue/compare")).toEqual([reports.key]);
    expect(onScreen("/admin/ops/revenue")).toEqual([reports.key]);
  });
});

describe("고친 동작 — 검사에서 나온 것", () => {
  it("담당: 화면의 담당 칸과 같은 사람을 모두 싣고, 기록이 있는 사람과 배정만 된 사람을 가른다", async () => {
    const GONE = "20000000-0000-4000-8000-0000000000ff";
    mocks.today.mockResolvedValue({
      loadError: false,
      staff: DIRECTORY,
      tasks: [
        // 배정만 되고 아직 아무도 시작하지 않은 방.
        task({ assigneeIds: [LEE, GONE], room: "201", staffId: null, staffName: "", start: null, status: "pending" }),
        // 2인 방 — 한 사람은 끝냈고 한 사람은 하는 중, 배정된 세 번째 사람은 기록이 없다.
        task({ assigneeIds: [LEE, KIM_B], room: "202", staffId: KIM_A, workers: [{ staffId: KIM_A, status: "done" }, { staffId: LEE, status: "progress" }] }),
        task({ assigneeIds: [], room: "203", staffId: null, staffName: "", status: "pending" }),
      ],
    });
    const result = await run("cleaning_rooms", {});
    const rooms = dataOf(result).rooms as Array<{ people: unknown; peopleUnnamed: number }>;
    expect(rooms[0]).toMatchObject({ people: [{ name: "Lee", role: "assignedOnly" }], peopleUnnamed: 1 });
    expect(rooms[1]).toMatchObject({ people: [{ name: "Kim", role: "recorded" }, { name: "Lee", role: "recorded" }, { name: "Kim", role: "assignedOnly" }], peopleUnnamed: 0 });
    expect(rooms[2]).toMatchObject({ people: [], peopleUnnamed: 0 });
    for (const id of [KIM_A, KIM_B, LEE, GONE]) expect(JSON.stringify(result)).not.toContain(id);
  });
  it("cleaning_rooms 의 total 은 화면 · cleaning_status 처럼 취소를 빼고, 취소는 따로 센다", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task(), task({ room: "202", status: "pending" }), task({ room: "203", status: "cancelled" })] });
    const data = dataOf(await run("cleaning_rooms", {}));
    expect(data).toMatchObject({ cancelled: 1, total: 2 });
    expect(data.rooms).toHaveLength(3);
    expect(dataOf(await run("cleaning_rooms", { status: "cancelled" }))).toMatchObject({ cancelled: 1, total: 0 });
  });
  it("모바일의 cleaning_rooms 링크: 오늘이면 date 를 붙이지 않는다(붙이면 현황판이 아니라 예전 목록이 열린다)", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task()] });
    expect(evidenceOf(await run("cleaning_rooms", {}, ctx(MANAGER, "mobile")))).toEqual([{ href: "/mobile/cleaning", kind: "cleaning", label: TODAY }]);
    expect(evidenceOf(await run("cleaning_rooms", { date: "2026-12-24" }, ctx(MANAGER, "mobile")))).toEqual([{ href: "/mobile/cleaning", kind: "cleaning", label: "2026-12-24", params: { date: "2026-12-24" } }]);
    expect(read("src/app/mobile/cleaning/page.tsx")).toContain('if (session.capabilities.includes("cleaning.assign") && !showsWorkList) {');
    // 대시보드 화면은 오늘도 date 를 읽는다.
    expect(evidenceOf(await run("cleaning_rooms", {}))[0].params).toEqual({ date: TODAY });
  });
  it("소요 시간은 화면 규칙 그대로 — 취소 · 진행 중 기록은 분이 남아 있어도 비운다(대시보드 · 모바일)", async () => {
    mocks.history.mockResolvedValue([historyItem(), historyItem({ status: "cancelled" }), historyItem({ status: "progress" }), historyItem({ closed: true }), historyItem({ dur: 0 })]);
    expect((dataOf(await run("cleaning_records", {})).records as Array<{ minutes: number | null }>).map((row) => row.minutes)).toEqual([45, null, null, null, null]);
    const row = { cleaning_date: "2026-12-10", completed_by_admin: false, duration_seconds: 2700, room_label: "North 201", staff_name: "Me", staff_user_id: ME, started_at: "2026-12-10T01:00:00Z", task_label: "checkout" };
    mocks.sessions.mockResolvedValue([{ ...row, status: "completed" }, { ...row, status: "cancelled" }, { ...row, status: "in_progress" }]);
    expect((dataOf(await run("cleaning_records", {}, ctx(STAFF, "mobile"))).records as Array<{ minutes: number | null }>).map((item) => item.minutes)).toEqual([45, null, null]);
  });
  it("본인 기록만: 전체 보기가 없으면 본인 id 로 좁혀 읽고, 남의 줄이 섞여 와도 내보내지 않는다", async () => {
    const mine = { cleaning_date: "2026-12-10", completed_by_admin: false, duration_seconds: 600, room_label: "North 201", staff_name: "Me", staff_user_id: ME, started_at: null, status: "completed", task_label: "checkout" };
    mocks.sessions.mockResolvedValue([mine, { ...mine, staff_name: "Lee", staff_user_id: LEE }]);
    const result = await run("cleaning_records", {}, ctx(STAFF, "mobile"));
    expect(mocks.sessions.mock.calls[0][1]).toMatchObject({ staffUserId: ME });
    expect(dataOf(result)).toMatchObject({ onlyMine: true, total: 1 });
    expect(JSON.stringify(result)).not.toContain("Lee");
    // 대시보드에 들어올 수 있지만 전체 보기가 없는 사람도 같다.
    mocks.history.mockResolvedValue([historyItem({ staffId: ME, staffName: "Me" }), historyItem({ staffId: LEE, staffName: "Lee" })]);
    const context = ctx(["admin_web.access", "cleaning.work"], "admin");
    const onPc = await run("cleaning_records", {}, context);
    expect(mocks.history).toHaveBeenCalledWith(context.session, { endDate: "2026-12-31", staffUserId: ME, startDate: "2026-12-01" }, []);
    expect(dataOf(onPc)).toMatchObject({ onlyMine: true, total: 1 });
    expect(JSON.stringify(onPc)).not.toContain("Lee");
    // 전체 보기가 있으면 사람으로 좁히지 않는다(화면과 같은 인자).
    mocks.sessions.mockClear();
    await run("cleaning_records", {}, ctx(MANAGER, "mobile"));
    expect(mocks.sessions).toHaveBeenCalledWith(expect.anything(), { endDate: "2026-12-31", staffUserId: undefined, startDate: "2026-12-01" }, undefined);
  });
  it("방 목록을 못 읽으면 기록을 건물 없이 내보내지 않고 failed — 대시보드 · 모바일", async () => {
    mocks.catalogOrThrow.mockRejectedValue(new Error("room_catalog_read_failed"));
    expect(await run("cleaning_records", {}, ctx(STAFF, "mobile"))).toEqual(FAILED);
    expect(await run("cleaning_records", {})).toEqual(FAILED);
    expect(mocks.sessions).not.toHaveBeenCalled();
    expect(mocks.history).not.toHaveBeenCalled();
    mocks.catalogOrThrow.mockResolvedValue(CATALOG);
    mocks.sessions.mockResolvedValue([]);
    await run("cleaning_records", {}, ctx(STAFF, "mobile"));
    expect(mocks.sessions.mock.calls[0][2]).toBe(CATALOG);
  });
  it("지난달의 미배정 수 · 제안은 0 이 아니라 「세지 않음」으로 답한다", async () => {
    mocks.openCounts.mockResolvedValue({ counts: {}, ok: true });
    const counts = dataOf(await run("cleaning_open_counts", { month: "2026-11" }));
    expect(counts).toEqual({ countedFrom: TODAY, month: "2026-11", notCounted: true });
    mocks.preview.mockResolvedValue({ board: { people: [] }, leftTotal: 0, ok: true, openTotal: 0, proposals: [], shortDays: [] });
    const preview = dataOf(await run("cleaning_suggestion_preview", { month: "2026-11" }));
    expect(preview).toEqual({ countedFrom: TODAY, isProposalOnly: true, month: "2026-11", notCounted: true });
    // 아직 안 온 달은 처음부터 센다.
    expect(dataOf(await run("cleaning_suggestion_preview", { month: "2027-01" }))).toMatchObject({ openRooms: 0, pastDaysNotCounted: false });
  });
  it("배정 하루: 취소된 방은 counts.rooms 에 없으므로 따로 센다", async () => {
    const [first, second] = board().rooms;
    mocks.dayBoard.mockResolvedValue(board({ counts: { applied: 2, assigned: 1, notApplied: 1, open: 0, rooms: 1, waiting: 1 }, rooms: [first, { ...second, cancelled: true }] }));
    const data = dataOf(await run("cleaning_assignments", {}));
    expect(data).toMatchObject({ cancelledRooms: 1, counts: { rooms: 1 }, noRoomsThatDay: false });
    expect((data.rooms as Array<{ cancelled: boolean }>).map((room) => room.cancelled)).toEqual([false, true]);
    const description = YURA_CLEANING_ASSIGN_BUNDLE.tools.find((tool) => tool.name === "cleaning_assignments")!.description;
    for (const word of ["nobody assigned", "not started", "not postponed", "cancelledRooms"]) expect(description).toContain(word);
  });
  it("달 · 날짜는 오늘 앞뒤 상한 안에서만 — 넘으면 읽기 전에 거절한다", async () => {
    expect({ ahead: CLEANING_MONTHS_AHEAD, back: CLEANING_MONTHS_BACK }).toEqual({ ahead: 12, back: 36 });
    for (const name of ["cleaning_records", "my_work_schedule", "cleaning_open_counts", "cleaning_suggestion_preview", "staff_work_schedule"]) {
      for (const month of ["2028-01", "2023-11", "1999-01", "9999-12"]) expect(await run(name, { month, staff: "Kim" })).toEqual(INVALID);
    }
    for (const name of ["cleaning_rooms", "cleaning_assignments", "cleaning_records"]) {
      for (const date of ["2028-01-01", "2023-11-30"]) expect(await run(name, { date })).toEqual(INVALID);
    }
    for (const input of [{ from: "2023-11-30", to: "2023-12-05" }, { from: "2027-12-30", to: "2028-01-02" }]) expect(await run("linen_returns", input)).toEqual(INVALID);
    noRead();
    // 양 끝 달은 받는다.
    mocks.history.mockResolvedValue([]);
    expect((await run("cleaning_records", { month: "2027-12" })).ok).toBe(true);
    expect((await run("cleaning_records", { date: "2023-12-01" })).ok).toBe(true);
  });
});

describe("cleaning_records — 청소 기록", () => {
  it("대시보드: 기록 표의 본체를 그달 1일 ~ 말일로 읽는다(월 경계)", async () => {
    mocks.history.mockResolvedValue([historyItem(), historyItem({ staffId: LEE, staffName: "Lee", status: "progress" }), historyItem({ status: "cancelled" })]);
    const context = ctx(MANAGER);
    const result = await run("cleaning_records", { month: "2024-02" }, context);
    expect(mocks.history).toHaveBeenCalledWith(context.session, { endDate: "2024-02-29", startDate: "2024-02-01" }, []);
    expect(dataOf(result)).toMatchObject({ cancelled: 1, done: 1, inProgress: 1, month: "2024-02", onlyMine: false, total: 3 });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(KIM_A);
    expect(evidenceOf(result)).toEqual([{ href: "/admin/cleaning", kind: "cleaning_records", label: "2024-02", params: { from: "2024-02-01", to: "2024-02-29" } }]);
    await run("cleaning_records", {}, context);
    expect(mocks.history).toHaveBeenLastCalledWith(context.session, { endDate: "2026-12-31", startDate: "2026-12-01" }, []);
  });
  it("하루만 물으면 그달을 읽어 그날만 남기고, 링크도 그날이다", async () => {
    mocks.history.mockResolvedValue([historyItem(), historyItem({ date: "2026-12-11" })]);
    const result = await run("cleaning_records", { date: "2026-12-11" });
    expect(dataOf(result)).toMatchObject({ date: "2026-12-11", total: 1 });
    expect(evidenceOf(result)[0].params).toEqual({ from: "2026-12-11", to: "2026-12-11" });
  });
  it("모바일: 청소 기록 화면과 같은 읽기 · 같은 인자, 링크는 모바일 화면", async () => {
    mocks.sessions.mockResolvedValue([
      { cleaning_date: "2026-12-10", completed_by_admin: false, duration_seconds: 2700, note: SECRET, room_label: "North 201", staff_name: "Me", staff_user_id: ME, started_at: "2026-12-10T01:00:00Z", status: "completed", task_label: "checkout" },
      { cleaning_date: "2026-12-11", completed_by_admin: false, duration_seconds: null, room_label: "North 202", staff_name: "Me", staff_user_id: ME, started_at: null, status: "in_progress", task_label: "checkout" },
    ]);
    const context = ctx(STAFF, "mobile");
    const result = await run("cleaning_records", { month: "2026-12" }, context);
    expect(mocks.catalogOrThrow).toHaveBeenCalledWith("org-1", { server: true });
    // 방이 없는 회사는 화면처럼 방 목록 없이 읽는다. 전체 보기가 없으면 본인 id 로 좁혀 읽는다.
    expect(mocks.sessions).toHaveBeenCalledWith(context.session, { endDate: "2026-12-31", staffUserId: ME, startDate: "2026-12-01" }, undefined);
    expect(mocks.history).not.toHaveBeenCalled();
    expect(dataOf(result)).toMatchObject({ done: 1, inProgress: 1, onlyMine: true, total: 2 });
    expect((dataOf(result).records as Array<{ minutes: number | null }>).map((row) => row.minutes)).toEqual([45, null]);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(evidenceOf(result)).toEqual([{ href: "/mobile/cleaning/records", kind: "cleaning_records", label: "2026-12", params: { month: "2026-12" } }]);
  });
  it("스태프는 남의 기록을 고를 수 없다 — 읽지 않고 no_permission", async () => {
    expect(await run("cleaning_records", { staff: "Lee" }, ctx(STAFF, "mobile"))).toEqual(NO_PERMISSION);
    expect(await run("cleaning_records", { staffId: LEE }, ctx(STAFF, "mobile"))).toEqual(NO_PERMISSION);
    expect(await run("cleaning_records", { staffId: LEE }, ctx(["admin_web.access", "cleaning.work"], "admin"))).toEqual(NO_PERMISSION);
    noRead();
  });
  it("문은 화면 쪽마다 다르다: 대시보드 = 관리자 웹 접근, 모바일 = 청소 권한", async () => {
    expect(await run("cleaning_records", {}, ctx(STAFF, "admin"))).toEqual(NO_PERMISSION);
    expect(await run("cleaning_records", {}, ctx(["admin_web.access"], "mobile"))).toEqual(NO_PERMISSION);
    expect(await run("cleaning_records", {}, ctx([], "mobile"))).toEqual(NO_PERMISSION);
    noRead();
  });
  it("이름으로 한 사람만 좁힌다 — 같은 이름이 둘이면 단정하지 않는다", async () => {
    mocks.history.mockResolvedValue([historyItem(), historyItem({ staffId: KIM_B }), historyItem({ staffId: LEE, staffName: "Lee" })]);
    expect(dataOf(await run("cleaning_records", { staff: "lee" }))).toMatchObject({ total: 1 });
    const twice = await run("cleaning_records", { staff: "Kim" });
    expect(dataOf(twice)).toMatchObject({ candidates: [{ name: "Kim", records: 1, staffId: KIM_A }, { name: "Kim", records: 1, staffId: KIM_B }], candidatesOmitted: 0, staffAmbiguous: true });
    expect(dataOf(twice).records).toBeUndefined();
    // 후보의 id 로 다시 물으면 그 사람만 — 기록 줄에는 id 가 없다.
    const picked = dataOf(await run("cleaning_records", { staffId: KIM_B }));
    expect(picked).toMatchObject({ staffName: "Kim", total: 1 });
    expect(JSON.stringify(picked)).not.toContain(KIM_B);
    // 이 기간의 기록에 없는 id 는 인정하지 않는다. 모양이 틀린 id 는 읽기 전에 거절한다.
    expect(dataOf(await run("cleaning_records", { staffId: ME }))).toMatchObject({ staffNotInRecords: true, staffWithRecords: ["Kim", "Lee"] });
    mocks.history.mockClear();
    expect(await run("cleaning_records", { staffId: "not-a-uuid" })).toEqual(INVALID);
    expect(await run("cleaning_records", { staff: "Kim", staffId: KIM_B })).toEqual(INVALID);
    expect(mocks.history).not.toHaveBeenCalled();
    mocks.history.mockResolvedValue([historyItem(), historyItem({ staffId: KIM_B }), historyItem({ staffId: LEE, staffName: "Lee" })]);
    expect(dataOf(await run("cleaning_records", { staff: "Park" }))).toMatchObject({ staffNotInRecords: true, staffWithRecords: ["Kim", "Lee"] });
  });
  it("읽기 실패는 failed, 기록이 없으면 따로 표시한다. 목록은 상한까지", async () => {
    mocks.history.mockRejectedValue(new Error("db"));
    expect(await run("cleaning_records", {})).toEqual(FAILED);
    mocks.sessions.mockRejectedValue(new Error("db"));
    expect(await run("cleaning_records", {}, ctx(STAFF, "mobile"))).toEqual(FAILED);
    mocks.history.mockResolvedValue([]);
    expect(dataOf(await run("cleaning_records", {}))).toMatchObject({ noRecords: true, total: 0 });
    mocks.history.mockResolvedValue(Array.from({ length: CLEANING_RECORDS_MAX + 4 }, () => historyItem()));
    const data = dataOf(await run("cleaning_records", {}));
    expect(data.records).toHaveLength(CLEANING_RECORDS_MAX);
    expect(data).toMatchObject({ done: CLEANING_RECORDS_MAX + 4, recordsOmitted: 4 });
  });
  it("틀린 달 · 날짜, 날짜와 달을 함께 주면 거절한다", async () => {
    for (const input of [{ month: "2026-13" }, { month: "12" }, { date: "2026-12-32" }, { date: "2026-12-10", month: "2026-12" }, { staff: "" }]) expect(await run("cleaning_records", input)).toEqual(INVALID);
    noRead();
  });
});

describe("my_work_schedule — 내 근무 일정", () => {
  it("모바일 「근무 일정」과 같은 인자 — 사람은 늘 세션의 본인", async () => {
    mocks.myShift.mockResolvedValue(myShift());
    const result = await run("my_work_schedule", { month: "2026-12" }, ctx(STAFF, "mobile"));
    expect(mocks.myShift).toHaveBeenCalledWith({ service: true }, "org-1", ME, "2026-12", TODAY);
    const data = dataOf(result);
    expect((data.days as Array<{ date: string }>).map((day) => day.date)).toEqual(["2026-12-23", "2026-12-25"]);
    expect(data.details).toEqual([{ cancelRequested: false, cancelledByManager: false, date: "2026-12-23", rooms: [{ mates: ["Lee"], property: "North", room: "201" }], start: "09:30", state: "assigned" }]);
    expect(data).toMatchObject({ nothingThisMonth: false, summary: { applied: 2, assigned: 1 } });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(data.upcoming).toEqual(data.details);
    expect(evidenceOf(result)).toEqual([{ href: "/mobile/shift", kind: "work_schedule", label: "2026-12", params: { ym: "2026-12" } }]);
  });
  it("다른 달을 물으면 그 달의 것만 details 에 — 오늘부터 7일은 upcoming 에 따로, nothingThisMonth 는 그 달만으로", async () => {
    // 본체의 `details` 에는 물은 달의 날 + 오늘부터 7일이 섞여 온다.
    const soon = myShift().details[0];
    mocks.myShift.mockResolvedValue(myShift({ days: [{ cancelRequested: false, date: "2027-02-03", rooms: 0, state: "free" }], details: [soon], summary: { applied: 0, assigned: 0 } }));
    const empty = dataOf(await run("my_work_schedule", { month: "2027-02" }, ctx(STAFF, "mobile")));
    expect(empty).toMatchObject({ days: [], details: [], month: "2027-02", nothingThisMonth: true });
    expect((empty.upcoming as Array<{ date: string }>).map((detail) => detail.date)).toEqual(["2026-12-23"]);
    const inMonth = { ...soon, date: "2027-02-03" };
    mocks.myShift.mockResolvedValue(myShift({ days: [{ cancelRequested: false, date: "2027-02-03", rooms: 1, state: "assigned" }], details: [soon, inMonth] }));
    const busy = dataOf(await run("my_work_schedule", { month: "2027-02" }, ctx(STAFF, "mobile")));
    expect((busy.details as Array<{ date: string }>).map((detail) => detail.date)).toEqual(["2027-02-03"]);
    expect(busy.nothingThisMonth).toBe(false);
  });
  it("남의 것을 얻을 입력이 없다 — 사람을 넣어도 본인 것만 읽는다", async () => {
    expect(Object.keys(YURA_CLEANING_BUNDLE.tools.find((tool) => tool.name === "my_work_schedule")!.input_schema.properties ?? {})).toEqual(["month"]);
    // 모델이 사람을 끼워 넣어도 읽는 사람은 바뀌지 않는다.
    mocks.myShift.mockResolvedValue(myShift());
    for (const input of [{ staff: "Lee" }, { staffId: LEE }, { userId: LEE }]) {
      await run("my_work_schedule", input, ctx(STAFF, "mobile"));
      expect(mocks.myShift).toHaveBeenLastCalledWith({ service: true }, "org-1", ME, "2026-12", TODAY);
    }
  });
  it("대시보드에는 여는 화면이 없어 링크하지 않는다. 청소 권한이 없으면 읽지 않는다", async () => {
    mocks.myShift.mockResolvedValue(myShift({ days: [], details: [], summary: { applied: 0, assigned: 0 }, upcoming: [] }));
    const result = await run("my_work_schedule", {}, ctx(MANAGER, "admin"));
    expect(evidenceOf(result)).toEqual([]);
    expect(dataOf(result)).toMatchObject({ month: "2026-12", nothingThisMonth: true });
    mocks.myShift.mockClear();
    expect(await run("my_work_schedule", {}, ctx(["admin_web.access", "cleaning.read_all"], "mobile"))).toEqual(NO_PERMISSION);
    expect(mocks.myShift).not.toHaveBeenCalled();
    mocks.myShift.mockRejectedValue(new Error("db"));
    expect(await run("my_work_schedule", {}, ctx(STAFF, "mobile"))).toEqual(FAILED);
  });
});

describe("객실 정비 배정 묶음", () => {
  const ASSIGN_TOOLS = ["cleaning_assignments", "cleaning_open_counts", "cleaning_suggestion_preview", "staff_work_schedule"];
  it("배정 권한 + 관리자 웹 접근이 모두 있어야 한다 — 스태프 · 웹 접근 없는 사람은 읽지 않는다", async () => {
    for (const name of ASSIGN_TOOLS) {
      for (const capabilities of [STAFF, NO_WEB, ["admin_web.access", "cleaning.work", "cleaning.read_all"], []]) {
        expect(await run(name, { staff: "Kim" }, ctx(capabilities))).toEqual(NO_PERMISSION);
      }
      // 배정 화면은 대시보드에만 있다 — 모바일에서는 권한이 다 있어도 읽지 않는다.
      expect(await run(name, { staff: "Kim" }, ctx(ADMIN, "mobile"))).toEqual(NO_PERMISSION);
    }
    noRead();
  });
  it("하루 보기: 화면과 같은 인자로 읽고, 전화 · 메모 · 사유 · 손님 이름은 내보내지 않는다", async () => {
    mocks.dayBoard.mockResolvedValue(board());
    const result = await run("cleaning_assignments", { date: "2026-12-24" });
    expect(mocks.dayBoard).toHaveBeenCalledWith({ service: true }, "org-1", "2026-12-24", ME);
    const data = dataOf(result);
    expect(data.counts).toEqual({ applied: 2, assigned: 1, notApplied: 1, open: 1, rooms: 2, waiting: 1 });
    expect(data.people).toEqual([{ applied: true, cancelRequested: false, cancelled: false, load: 2, name: "Kim", notApplied: false, rooms: 1, start: "09:30" }]);
    expect((data.rooms as Array<{ people: string[] }>)[0].people).toEqual(["Kim"]);
    expect(data.cancelledRooms).toBe(0);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(KIM_A);
    expect(evidenceOf(result)).toEqual([{ href: "/admin/cleaning-assign", kind: "cleaning_assign", label: "2026-12-24", params: { date: "2026-12-24" } }]);
  });
  it("하루 보기: 방이 없는 날은 따로 표시, 사람 목록은 상한까지, 읽기 실패는 failed", async () => {
    mocks.dayBoard.mockResolvedValue(board({ counts: { applied: 0, assigned: 0, notApplied: 0, open: 0, rooms: 0, waiting: 0 }, people: [], rooms: [] }));
    expect(dataOf(await run("cleaning_assignments", {}))).toMatchObject({ noRoomsThatDay: true });
    expect(mocks.dayBoard.mock.calls[0][2]).toBe(TODAY);
    const person = board().people[0];
    mocks.dayBoard.mockResolvedValue(board({ people: Array.from({ length: ASSIGN_PEOPLE_MAX + 3 }, () => person) }));
    const data = dataOf(await run("cleaning_assignments", {}));
    expect(data.people).toHaveLength(ASSIGN_PEOPLE_MAX);
    expect(data.peopleOmitted).toBe(3);
    mocks.dayBoard.mockRejectedValue(new Error("db"));
    expect(await run("cleaning_assignments", {})).toEqual(FAILED);
    expect(await run("cleaning_assignments", { date: "tomorrow" })).toEqual(INVALID);
  });
  it("미배정 수: 화면의 액션을 같은 인자로 부르고, 오늘부터 센다는 것을 알린다", async () => {
    mocks.openCounts.mockResolvedValue({ counts: { "2026-12-28": 2, "2026-12-24": 1 }, ok: true });
    const result = await run("cleaning_open_counts", {});
    expect(mocks.openCounts).toHaveBeenCalledWith({ ym: "2026-12" });
    expect(dataOf(result)).toEqual({ countedFrom: TODAY, days: [{ date: "2026-12-24", open: 1 }, { date: "2026-12-28", open: 2 }], month: "2026-12", noOpenRooms: false, openTotal: 3, pastDaysNotCounted: true });
    expect(evidenceOf(result)[0].params).toEqual({ date: "2026-12-24" });
    mocks.openCounts.mockResolvedValue({ counts: {}, ok: true });
    const none = await run("cleaning_open_counts", { month: "2027-01" });
    expect(dataOf(none)).toMatchObject({ noOpenRooms: true, openTotal: 0, pastDaysNotCounted: false });
    expect(evidenceOf(none)[0].params).toEqual({ date: "2027-01-01" });
  });
  it("미배정 수 · 제안 · 사람 근무: 액션이 막으면 no_permission, 못 읽으면 0 이 아니라 failed", async () => {
    mocks.fieldMembers.mockResolvedValue([{ name: "Kim", phone: SECRET, userId: KIM_A }]);
    for (const [name, mock] of [["cleaning_open_counts", mocks.openCounts], ["cleaning_suggestion_preview", mocks.preview], ["staff_work_schedule", mocks.personShift]] as const) {
      mock.mockResolvedValue({ ok: false, reason: "forbidden" });
      expect(await run(name, { staff: "Kim" })).toEqual(NO_PERMISSION);
      mock.mockResolvedValue({ ok: false, reason: "error" });
      expect(await run(name, { staff: "Kim" })).toEqual(FAILED);
      mock.mockResolvedValue({ ok: false, reason: "invalid" });
      expect(await run(name, { staff: "Kim" })).toEqual(FAILED);
      mock.mockRejectedValue(new Error("db"));
      expect(await run(name, { staff: "Kim" })).toEqual(FAILED);
      expect(await run(name, { month: "2026-1", staff: "Kim" })).toEqual(INVALID);
    }
  });
  it("제안 미리 보기: 제안일 뿐 아직 배정되지 않았음을 드러내고, 넣는 액션은 부르지 않는다", async () => {
    mocks.preview.mockResolvedValue({
      board: { people: [{ name: "Kim", phone: SECRET, userId: KIM_A }] },
      leftTotal: 1,
      ok: true,
      openTotal: 4,
      proposals: [
        { roomId: SECRET, userId: KIM_A, workDate: "2026-12-24" },
        { roomId: SECRET, userId: KIM_A, workDate: "2026-12-25" },
        { roomId: SECRET, userId: LEE, workDate: "2026-12-24" },
      ],
      shortDays: ["2026-12-26"],
    });
    const result = await run("cleaning_suggestion_preview", { month: "2026-12" });
    expect(mocks.preview).toHaveBeenCalledWith({ ym: "2026-12" });
    expect(dataOf(result)).toEqual({
      byDate: [{ date: "2026-12-24", rooms: 2 }, { date: "2026-12-25", rooms: 1 }],
      byStaff: [{ days: 2, rooms: 2, staffName: "Kim" }, { days: 1, rooms: 1, staffName: null }],
      byStaffOmitted: 0,
      countedFrom: TODAY,
      isProposalOnly: true,
      leftAfterProposal: 1,
      month: "2026-12",
      nothingAssignedYet: true,
      openRooms: 4,
      pastDaysNotCounted: true,
      proposedPlacements: 3,
      shortDays: ["2026-12-26"],
    });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(KIM_A);
    expect(evidenceOf(result)[0].params).toEqual({ view: "month", ym: "2026-12" });
    // 로더가 부르는 배정 액션은 읽기 3개뿐이다 — 넣기 · 바꾸기 액션을 import 하지 않는다.
    const source = readFileSync(join(process.cwd(), "src/lib/ai-yura/chat/chat-tool-loaders.ts"), "utf8");
    expect(source).toContain('import { loadOpenCountsForMonth, loadPersonShiftForPanel, previewMonthSuggestions } from "@/app/admin/cleaning-assign/actions";');
    expect(source.match(/cleaning-assign\/actions/g)).toHaveLength(1);
    expect(source).not.toContain("applyMonthSuggestions");
  });
  it("한 사람의 달 근무: 이름을 세션 회사의 현장 인원에서 찾아 그 사람만 읽는다", async () => {
    mocks.fieldMembers.mockResolvedValue([{ name: "Kim", phone: SECRET, userId: KIM_A }, { name: "Lee", phone: SECRET, userId: LEE }]);
    mocks.personShift.mockResolvedValue(personShift());
    const result = await run("staff_work_schedule", { month: "2026-12", staff: "kim" });
    expect(mocks.fieldMembers).toHaveBeenCalledWith({ service: true }, "org-1");
    expect(mocks.personShift).toHaveBeenCalledWith({ userId: KIM_A, ym: "2026-12" });
    const data = dataOf(result);
    expect(data).toMatchObject({ month: "2026-12", staffName: "Kim", summary: { applied: 3, assigned: 2, rooms: 4, worked: 1 }, usualStart: "09:00" });
    const detail = (data.details as Array<Record<string, unknown>>)[0];
    expect(detail.start).toBe("09:30");
    expect((detail.rooms as Array<{ record: Record<string, unknown> }>)[0].record).toMatchObject({ endUnknown: false, minutes: 60 });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(KIM_A);
  });
  it("같은 이름이 둘이면 단정하지 않고 후보를 돌려준다 — 후보의 id 로 다시 물으면 그 사람만", async () => {
    mocks.fieldMembers.mockResolvedValue([{ name: "Kim", userId: KIM_A }, { name: "Kim", userId: KIM_B }, { name: "Lee", userId: LEE }]);
    mocks.personShift.mockResolvedValue(personShift());
    expect(dataOf(await run("staff_work_schedule", { staff: "Kim" }))).toEqual({ candidates: [{ name: "Kim", staffId: KIM_A }, { name: "Kim", staffId: KIM_B }], candidatesOmitted: 0, staffAmbiguous: true });
    expect(mocks.personShift).not.toHaveBeenCalled();
    dataOf(await run("staff_work_schedule", { staffId: KIM_B }));
    expect(mocks.personShift).toHaveBeenCalledWith({ userId: KIM_B, ym: "2026-12" });
  });
  it("없는 이름 · 이 회사 현장 인원이 아닌 id 는 읽지 않는다. 현장 인원이 없는 회사는 따로 표시한다", async () => {
    mocks.fieldMembers.mockResolvedValue([{ name: "Kim", userId: KIM_A }, { name: "Lee", userId: LEE }]);
    expect(dataOf(await run("staff_work_schedule", { staff: "Park" }))).toEqual({ candidates: [{ name: "Kim" }, { name: "Lee" }], candidatesOmitted: 0, staffNotFound: true });
    expect(dataOf(await run("staff_work_schedule", { staffId: "30000000-0000-4000-8000-000000000009" }))).toMatchObject({ staffNotFound: true });
    expect(await run("staff_work_schedule", { staffId: "not-a-uuid" })).toEqual(INVALID);
    expect(await run("staff_work_schedule", {})).toEqual(INVALID);
    mocks.fieldMembers.mockResolvedValue([]);
    expect(dataOf(await run("staff_work_schedule", { staff: "Kim" }))).toEqual({ noFieldStaff: true });
    expect(mocks.personShift).not.toHaveBeenCalled();
  });
});

describe("linen_returns — 리넨 반납", () => {
  const adminData = (over: Record<string, unknown> = {}) => ({ buildings: [{ id: "b1", name: "North" }, { id: "b2", name: "South" }], loadError: false, records: [linenRecord("North"), linenRecord("South", { totalQuantity: 5 })], ...over });

  it("대시보드: 화면과 같은 본체 · 화면 기본 기간으로 읽는다. 메모 · 사진은 내보내지 않는다", async () => {
    mocks.adminLinen.mockResolvedValue(adminData());
    const context = ctx(MANAGER);
    const result = await run("linen_returns", {}, context);
    expect(mocks.adminLinen).toHaveBeenCalledWith(context.session, "2026-12-01", "2026-12-31", {});
    expect(dataOf(result)).toMatchObject({ byItem: [{ name: "Sheet", quantity: 6 }, { name: "Towel", quantity: 4 }], noRecords: false, period: { from: "2026-12-01", to: "2026-12-31" }, total: 2, totalQuantity: 10 });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(evidenceOf(result)).toEqual([{ href: "/admin/linen-return", kind: "linen", label: "2026-12-01 – 2026-12-31", params: { from: "2026-12-01", to: "2026-12-31" } }]);
  });
  it("대시보드: 건물로 좁히고, 없는 건물은 후보를 돌려준다", async () => {
    mocks.adminLinen.mockResolvedValue(adminData());
    expect(dataOf(await run("linen_returns", { from: "2026-11-01", property: "south", to: "2026-11-30" }))).toMatchObject({ period: { from: "2026-11-01", to: "2026-11-30" }, property: "South", total: 1 });
    expect(dataOf(await run("linen_returns", { property: "West" }))).toEqual({ period: { from: "2026-12-01", to: "2026-12-31" }, properties: ["North", "South"], propertyNotFound: true });
  });
  it("못 읽으면 failed, 건물이 없는 회사 · 기록이 없는 기간은 따로 표시한다", async () => {
    mocks.adminLinen.mockResolvedValue(adminData({ loadError: true, records: [] }));
    expect(await run("linen_returns", {})).toEqual(FAILED);
    mocks.adminLinen.mockResolvedValue(adminData({ buildings: [], records: [] }));
    expect(dataOf(await run("linen_returns", {}))).toEqual({ noProperties: true, period: { from: "2026-12-01", to: "2026-12-31" } });
    mocks.adminLinen.mockResolvedValue(adminData({ records: [] }));
    expect(dataOf(await run("linen_returns", {}))).toMatchObject({ noRecords: true, total: 0, totalQuantity: 0 });
  });
  it("기간은 함께 · 바른 순서 · 366일까지 — 어긋나면 조용히 고치지 않고 거절한다", async () => {
    for (const input of [{ from: "2026-12-01" }, { to: "2026-12-01" }, { from: "2026-12-10", to: "2026-12-01" }, { from: "2025-12-01", to: "2026-12-02" }, { from: "2026-02-30", to: "2026-03-01" }]) {
      expect(await run("linen_returns", input)).toEqual(INVALID);
    }
    noRead();
    mocks.adminLinen.mockResolvedValue(adminData());
    expect((await run("linen_returns", { from: "2025-12-02", to: "2026-12-02" })).ok).toBe(true);
  });
  it("대시보드는 관리자 웹 접근이 필요하다 — 모바일은 회사 사람이면 누구나", async () => {
    expect(await run("linen_returns", {}, ctx(STAFF, "admin"))).toEqual(NO_PERMISSION);
    noRead();
  });
  it("모바일 장부: 건물을 받아야 읽는다 — 회사 건물 목록에 있는 건물만, 화면과 같은 인자로", async () => {
    mocks.catalogOrThrow.mockResolvedValue(CATALOG);
    mocks.ledger.mockResolvedValue([linenRecord("North")]);
    const context = ctx(STAFF, "mobile");
    expect(dataOf(await run("linen_returns", {}, context))).toEqual({ period: { from: "2026-12-01", to: "2026-12-31" }, properties: ["North", "South"], propertyRequired: true });
    expect(dataOf(await run("linen_returns", { property: "West" }, context))).toMatchObject({ propertyNotFound: true });
    expect(mocks.ledger).not.toHaveBeenCalled();
    const result = await run("linen_returns", { property: "north" }, context);
    expect(mocks.ledger).toHaveBeenCalledWith(context.session, "North", "2026-12-01", "2026-12-31");
    expect(mocks.adminLinen).not.toHaveBeenCalled();
    expect(dataOf(result)).toMatchObject({ property: "North", total: 1, totalQuantity: 5 });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(evidenceOf(result)).toEqual([{ href: "/mobile/linen-return/ledger", kind: "linen", label: "2026-12-01 – 2026-12-31", params: { building: "North", endDate: "2026-12-31", startDate: "2026-12-01" } }]);
    expect(mocks.catalogOrThrow).toHaveBeenCalledWith("org-1", { server: true });
    // 등록 시각은 대시보드와 같은 꼴(화면의 현지 시각).
    expect((dataOf(result).records as Array<{ registeredAt: string }>)[0].registeredAt).toBe("2026-12-10 10:00");
    // 방이 없는 새 회사와 방 목록 읽기 실패를 가른다.
    mocks.catalogOrThrow.mockResolvedValue([]);
    expect(dataOf(await run("linen_returns", {}, context))).toMatchObject({ noProperties: true });
    mocks.catalogOrThrow.mockRejectedValue(new Error("room_catalog_read_failed"));
    expect(await run("linen_returns", {}, context)).toEqual(FAILED);
    expect(await run("linen_returns", { property: "North" }, context)).toEqual(FAILED);
  });
  it("목록은 상한까지 — 합계는 전체로 센다", async () => {
    mocks.adminLinen.mockResolvedValue(adminData({ records: Array.from({ length: LINEN_RECORDS_MAX + 2 }, () => linenRecord("North")) }));
    const data = dataOf(await run("linen_returns", {}));
    expect(data.records).toHaveLength(LINEN_RECORDS_MAX);
    expect(data).toMatchObject({ recordsOmitted: 2, total: LINEN_RECORDS_MAX + 2, totalQuantity: (LINEN_RECORDS_MAX + 2) * 5 });
  });
});

describe("근거 링크", () => {
  it("모든 링크가 그 화면 쪽 주소로만 만들어진다(대시보드 ↔ 모바일을 섞지 않는다)", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task()] });
    mocks.history.mockResolvedValue([historyItem()]);
    mocks.sessions.mockResolvedValue([]);
    mocks.myShift.mockResolvedValue(myShift());
    mocks.dayBoard.mockResolvedValue(board());
    mocks.openCounts.mockResolvedValue({ counts: {}, ok: true });
    mocks.adminLinen.mockResolvedValue({ buildings: [{ name: "North" }], loadError: false, records: [linenRecord("North")] });
    mocks.catalogOrThrow.mockResolvedValue(CATALOG);
    mocks.ledger.mockResolvedValue([]);
    for (const surface of ["admin", "mobile"] as const) {
      for (const [name, input] of [["cleaning_rooms", {}], ["cleaning_records", {}], ["my_work_schedule", {}], ["cleaning_assignments", {}], ["cleaning_open_counts", {}], ["linen_returns", { property: "North" }]] as const) {
        const result = await run(name, input, ctx(ADMIN, surface));
        if (!result.ok) continue;
        for (const ref of result.evidence) {
          expect(ref.href?.startsWith(`/${surface}/`)).toBe(true);
          const [normalized] = normalizeYuraEvidence([ref]) ?? [];
          expect(yuraEvidenceHref(surface, normalized)).toContain(ref.href);
          expect(yuraEvidenceHref(surface === "admin" ? "mobile" : "admin", normalized)).toBeNull();
        }
      }
    }
  });
});

describe("화면과 같은 인자 — 화면이 바뀌면 깨진다", () => {

  it("달의 범위: 모바일 청소 기록 화면의 식과 같다(2월 · 윤년 · 12월)", () => {
    const screen = read("src/app/mobile/cleaning/records/page.tsx");
    expect(screen).toContain("const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();");
    expect(screen).toContain('return { start: `${monthKey}-01`, end: `${monthKey}-${String(lastDay).padStart(2, "0")}` };');
    expect(monthBounds("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthBounds("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthBounds("2027-04")).toEqual({ from: "2027-04-01", to: "2027-04-30" });
    expect(inclusiveDays("2026-12-31", "2027-01-01")).toBe(2);
    expect(clockOf(545)).toBe("09:05");
  });
  it("방 기준 상태: 객실 정비 화면의 `roomStatusOf` 와 같은 식이다", () => {
    expect(read("src/components/admin/cleaning/cleaning-console-shared.tsx")).toContain('return task.partial ? "progress" : task.status;');
    const loader = read("src/lib/ai-yura/chat/chat-tool-loaders.ts");
    expect(loader.match(/status: task\.partial \? "progress" : task\.status/g)).toHaveLength(2);
  });
  it("화면이 부르는 본체와 인자가 그대로다", () => {
    expect(read("src/app/admin/cleaning/page.tsx")).toContain("getAdminCleaningToday(session, viewDate)");
    expect(read("src/app/admin/cleaning/actions.ts")).toContain("getAdminCleaningHistory(session, { startDate: from, endDate: to })");
    expect(read("src/app/mobile/shift/page.tsx")).toContain("loadMyShift(getSupabaseServiceClient(), session.organization.id, session.user.id, ym, today)");
    expect(read("src/app/admin/cleaning-assign/page.tsx")).toContain("loadDayBoard(supabase, organizationId, date, session.user.id)");
    expect(read("src/app/mobile/linen-return/ledger/page.tsx")).toContain("getLinenLedgerRecordsByRange(session, building, s, e)");
    expect(read("src/app/mobile/cleaning/records/page.tsx")).toContain("getActiveRoomCatalogServer(session.organization.id).catch(() => undefined)");
    expect(read("src/app/mobile/cleaning/records/page.tsx")).toContain("staffUserId: staffFilter,");
    // 모바일 리넨의 건물 목록 — 로더가 같은 식을 쓴다(읽기 실패를 가르려고 던지는 판으로 읽는다).
    expect(read("src/lib/linen-returns.ts")).toContain('return Array.from(new Set(catalog.map((item) => item.propertyName))).sort((a, b) =>\n    a.localeCompare(b, "ko"),');
    expect(read("src/lib/rooms.ts")).toContain("const supabase = await getSupabaseServerClient();\n  return getActiveRoomCatalog(organizationId, supabase);");
    // 담당 칸 · 소요 시간 · 미배정의 화면 규칙을 그대로 가져다 쓴다.
    const loader = read("src/lib/ai-yura/chat/chat-tool-loaders.ts");
    expect(read("src/components/admin/cleaning/cleaning-today-board.tsx")).toContain("consoleWhoIds(task)");
    expect(loader).toContain("consoleWhoIds(task)");
    expect(loader.match(/countedCleaningMinutes\(/g)).toHaveLength(2);
    expect(read("src/lib/cleaning-assign/room-rules.ts")).toContain('return assignedCount === 0 && room.status === "pending" && !room.deferredUntil && !room.resolvedHold;');
  });
  it("화면의 문이 그대로다 — 도구의 문이 이것을 따른다", () => {
    expect(read("src/app/admin/cleaning-assign/page.tsx")).toContain('if (!session.capabilities.includes("cleaning.assign")) redirect("/admin");');
    expect(read("src/app/mobile/shift/page.tsx")).toContain('if (!session.capabilities.includes("cleaning.work")) redirect("/mobile");');
    expect(read("src/app/mobile/cleaning/records/page.tsx")).toContain('const canViewOthers = session.capabilities.includes("cleaning.read_all");');
  });
});

describe("다시 검사에서 나온 것", () => {
  const OWN = { user: { id: ME, name: "Kim" } };
  const WEB_STAFF = ["admin_web.access", "cleaning.work"];

  it("cleaning_records: 전체 보기가 없어도 본인 이름 · 본인 id 로 물으면 본인 것만 답한다", async () => {
    mocks.catalogOrThrow.mockResolvedValue(CATALOG);
    // 이름이 같은 다른 직원의 줄이 섞여 와도 본인 id 의 줄만 나간다.
    mocks.history.mockResolvedValue([historyItem({ staffId: ME, staffName: "Kim" }), historyItem({ staffId: KIM_A, staffName: "Kim" })]);
    for (const input of [{ staff: "Kim" }, { staffId: ME }, { staff: "Kim", staffId: ME }]) {
      const data = dataOf(await run("cleaning_records", input, ctx(WEB_STAFF, "admin", OWN)));
      expect(data).toMatchObject({ onlyMine: true, total: 1 });
      expect(data).not.toHaveProperty("staffAmbiguous");
      expect(data).not.toHaveProperty("candidates");
    }
    for (const call of mocks.history.mock.calls) expect(call[1]).toMatchObject({ staffUserId: ME });
  });
  it("cleaning_records: 남의 이름 · id 는 읽기 전에 거절하고, 그 사람이 있는지 드러내지 않는다", async () => {
    for (const input of [{ staff: "Lee" }, { staff: "Nobody" }, { staff: "kim" }, { staff: "Kim Lee" }, { staffId: LEE }, { staffId: "not-a-uuid" }, { staff: "Kim", staffId: LEE }, { staff: "Lee", staffId: ME }]) {
      expect(await run("cleaning_records", input, ctx(WEB_STAFF, "admin", OWN))).toEqual(NO_PERMISSION);
      expect(await run("cleaning_records", input, ctx(STAFF, "mobile", OWN))).toEqual(NO_PERMISSION);
    }
    noRead();
  });
  it("미배정 수 · 제안: 달 전체가 지났으면 본체를 부르지 않고 「세지 않음」, 권한 확인은 그보다 먼저", async () => {
    expect(dataOf(await run("cleaning_open_counts", { month: "2026-11" }))).toEqual({ countedFrom: TODAY, month: "2026-11", notCounted: true });
    expect(dataOf(await run("cleaning_suggestion_preview", { month: "2026-11" }))).toEqual({ countedFrom: TODAY, isProposalOnly: true, month: "2026-11", notCounted: true });
    expect(mocks.openCounts).not.toHaveBeenCalled();
    expect(mocks.preview).not.toHaveBeenCalled();
    for (const name of ["cleaning_open_counts", "cleaning_suggestion_preview"]) {
      expect(await run(name, { month: "2026-11" }, ctx(STAFF))).toEqual(NO_PERMISSION);
      expect(await run(name, { month: "2026-11" }, ctx(ADMIN, "mobile"))).toEqual(NO_PERMISSION);
    }
    // 기준일은 본체가 쓰는 운영일 함수다.
    const loaders = read("src/lib/ai-yura/chat/chat-tool-loaders.ts");
    expect(loaders.split("monthBounds(month).to < getCleaningOperatingDateKey()").length - 1).toBe(2);
    expect(read("src/app/admin/cleaning-assign/actions.ts")).toContain("const today = getCleaningOperatingDateKey();");
  });
  it("cleaning_rooms 설명: 취소된 방의 recorded 는 취소된 기록의 사람이다", () => {
    expect(TOOLS.find((tool) => tool.name === "cleaning_rooms")?.description).toContain("on a cancelled room, recorded is whoever holds the cancelled record");
    for (const bundle of [YURA_CLEANING_BUNDLE, YURA_CLEANING_ASSIGN_BUNDLE, YURA_LINEN_BUNDLE]) expect(bundleDescriptionChars(bundle)).toBeLessThanOrEqual(BUNDLE_DESCRIPTION_CHARS_MAX);
  });
  it("cleaning_rooms · cleaning_status: 방 목록 읽기 실패는 failed, 방 없는 새 회사는 정상 답", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task()] });
    mocks.catalogOrThrow.mockRejectedValue(new Error("db"));
    expect(await run("cleaning_rooms", {})).toEqual(FAILED);
    await expect(yuraToolLoaders.cleaningDay(ctx(ADMIN).session, TODAY)).rejects.toThrow();
    mocks.catalogOrThrow.mockResolvedValue([]);
    mocks.today.mockResolvedValue({ loadError: false, staff: [], tasks: [] });
    expect(dataOf(await run("cleaning_rooms", {}))).toMatchObject({ noCleaningThatDay: true, total: 0 });
    expect(await yuraToolLoaders.cleaningDay(ctx(ADMIN).session, TODAY)).toEqual({ date: TODAY, tasks: [] });
    expect(mocks.catalogOrThrow).toHaveBeenCalledWith("org-1", { server: true });
  });
  it("모바일 cleaning_rooms 의 「오늘」 링크는 화면의 운영일과 비교한다(회사 시간대의 오늘이 아니다)", async () => {
    mocks.today.mockResolvedValue({ loadError: false, staff: DIRECTORY, tasks: [task()] });
    // 회사 시간대로는 이미 다음 날이지만 화면의 운영일은 아직 22일이다.
    const later = { ...ctx(MANAGER, "mobile"), today: "2026-12-23" };
    expect(evidenceOf(await run("cleaning_rooms", { date: "2026-12-22" }, later))).toEqual([{ href: "/mobile/cleaning", kind: "cleaning", label: "2026-12-22" }]);
    expect(evidenceOf(await run("cleaning_rooms", {}, later))[0].params).toEqual({ date: "2026-12-23" });
    expect(read("src/app/mobile/cleaning/page.tsx")).toContain("const operatingToday = getCleaningOperatingDateKey();");
  });
});
