import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// 회사를 바꿨는지의 확인은 `yura-company-guard.test.ts` 가 따로 본다.
vi.mock("@/lib/ai-yura/chat/company-guard", () => ({ sameCompany: async () => true }));

/**
 * 유라 Y5-2 판매 캘린더 묶음 — `room_availability` · `reservation_move_targets` · `price_change_history` ·
 * `recent_bookings` · `room_ota_links`. 문서 51c §8-1.
 * 실제 로더 포장(`chat-tool-loaders.ts`)과 도구(`sales-calendar-bundle.ts`)를 이어서 돌린다 — 화면 함수 · 액션만 가짜다.
 */

const mocks = vi.hoisted(() => ({
  availability: vi.fn(),
  history: vi.fn(),
  lines: vi.fn(),
  links: vi.fn(),
  locale: vi.fn(),
  moveTargets: vi.fn(),
  ops: vi.fn(),
  placement: vi.fn(),
  recent: vi.fn(),
}));
vi.mock("@/lib/admin-calendar-dashboard", () => ({ getAdminCalendarDashboardData: vi.fn(), toJstDateString: () => "2026-12-22" }));
vi.mock("@/lib/ops-calendar", () => ({
  getOpsCalendarData: mocks.ops,
  getOpsRecentBookings: mocks.recent,
  getOpsRoomLines: mocks.lines,
  // 본체와 같은 식(순수) — 아래 「화면과 같은 식인가」가 본체 소스를 고정한다.
  opsCalendarWindow: (args: { mode: string; month: string; start: string }) => {
    if (args.mode === "monthly") {
      const [y, m] = args.month.split("-").map(Number);
      return { endExclusive: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), start: `${args.month}-01` };
    }
    const [y, m, d] = args.start.split("-").map(Number);
    return { endExclusive: new Date(Date.UTC(y, m - 1, d + 30)).toISOString().slice(0, 10), start: args.start };
  },
}));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: mocks.locale }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ service: true }) }));
vi.mock("@/lib/home", () => ({ getHomeCheckInOutCounts: vi.fn() }));
vi.mock("@/lib/cleaning", () => ({ canReadAllCleaningSessions: () => false, getCleaningOperatingDateKey: () => "2026-12-22" }));
vi.mock("@/lib/ops-sales-summary-server", () => ({ getOpsSalesSummary: vi.fn() }));
vi.mock("@/actions/ops-calendar-search", () => ({ loadOpsReservationPlacement: mocks.placement, searchOpsReservations: vi.fn() }));
vi.mock("@/actions/ops-calendar", () => ({
  loadOpsChangeHistory: mocks.history,
  loadReservationDetail: vi.fn(),
  loadReservationMoveTargets: mocks.moveTargets,
  loadRoomAvailability: mocks.availability,
}));
vi.mock("@/actions/ops-ota-links", () => ({ loadRoomOtaLinks: mocks.links }));
vi.mock("@/lib/admin-cleaning", () => ({ getAdminCleaningToday: vi.fn() }));
vi.mock("@/lib/ai-handoffs/server", () => ({ loadHandoffQueue: vi.fn() }));
vi.mock("@/lib/ops-countries-server", () => ({ getOpsCountriesData: vi.fn(), resolveCountriesFilters: vi.fn() }));
vi.mock("@/lib/ops-revenue-server", () => ({ getOpsRevenueCompareData: vi.fn(), getOpsRevenueData: vi.fn() }));

import { yuraEvidenceHref } from "@/components/ai/yura-chat/yura-chat-model";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";
import { runYuraTool, type YuraToolContext } from "@/lib/ai-yura/chat/chat-tools";
import { moveTargetsCall } from "@/lib/ai-yura/tools/sales-calendar-args";
import { AVAILABILITY_NIGHTS_MAX, CHANGE_GROUPS_MAX, MOVE_TARGETS_MAX, RECENT_BOOKINGS_MAX, RECENT_OUTSIDE_MAX, RECENT_OUTSIDE_STAY_DAYS, ROOM_NAMES_MAX, YURA_SALES_CALENDAR_BUNDLE, findOpsRoom } from "@/lib/ai-yura/tools/sales-calendar-bundle";
import type { YuraToolLoaders } from "@/lib/ai-yura/tools/types";
import { tokyoMs } from "@/lib/ops-recent-bookings-range";

const TODAY = "2026-12-22";
const addDaysKey = (key: string, days: number) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const NOW = Date.parse("2026-12-22T03:00:00.000Z"); // 도쿄 12:00
const VIEWER = ["ops_calendar.view", "admin_web.access"];
const LINKS = [...VIEWER, "room_links.access"];
const RES = "30000000-0000-4000-8000-000000000001";
const SECRET_PHONE = "+1-415-555-0142";
const SECRET_NOTE = "SECRET-NOTE";
const HOST_URL = "https://host.example/manage/SECRET-HOST";
const TOOLS = YURA_SALES_CALENDAR_BUNDLE.tools;

function ctx(capabilities: string[], surface: "admin" | "mobile" = "admin", context: YuraToolContext["context"] = null): YuraToolContext {
  return { context, session: { capabilities, organization: { id: "org-1" }, user: { id: "user-1" } } as never, surface, today: TODAY };
}
const run = (name: string, input: Record<string, unknown>, context = ctx(VIEWER), loaders: YuraToolLoaders = yuraToolLoaders) => runYuraTool(name, input, context, loaders, TOOLS);
const dataOf = (result: Awaited<ReturnType<typeof run>>) => {
  if (!result.ok) throw new Error(`tool failed: ${result.error}`);
  return result.data as Record<string, never>;
};

const row = (propertyName: string, label: string, roomIds = [`unit-${propertyName}-${label}`]) => ({
  room: { displayRoomLabel: label, key: `${propertyName}::${label}`, propertyName, roomIds },
});
const ROWS = [row("North House", "101"), row("North House", "102"), row("North House", "103"), row("North House", "Annex", []), row("South House", "201")];
const LINES = ROWS.map((item) => item.room);
const bar = (over: Record<string, unknown> = {}) => ({
  channel: "airbnb",
  checkIn: "2026-12-24",
  checkOut: "2026-12-27",
  guestName: "Dana Guest",
  id: RES,
  isCancelled: false,
  kind: "confirmed",
  roomKey: "North House::101",
  ...over,
});
const placement = (over: Record<string, unknown> = {}) => ({ ok: true, placement: { bar: bar(over), propertyName: "North House", roomIds: ["unit-North House-101"], roomLabel: "101" } });
const booking = (index: number, over: Record<string, unknown> = {}) => ({
  amount: 30_000 + index,
  bookedAt: "2026-12-21T10:00:00.000Z",
  channel: "airbnb",
  checkIn: "2026-12-28",
  checkOut: "2026-12-30",
  guestName: `Guest ${index}`,
  // 화면 자료에 없는 칸이 섞여 와도 모델로 나가면 안 된다.
  guestPhone: SECRET_PHONE,
  notes: SECRET_NOTE,
  priceWin: null,
  propertyName: "North House",
  reservationId: `30000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  roomKey: "North House::101",
  roomLabel: "101",
  ...over,
});
const group = (index: number, over: Record<string, unknown> = {}) => ({
  at: "2026-12-21T01:00:00.000Z",
  by: "Sam Staff",
  cellCount: 4,
  cells: [{ date: "2026-12-24", field: "price", from: 100, roomKey: "North House::101", to: 120 }],
  dateFrom: "2026-12-24",
  dateTo: "2026-12-27",
  fields: [{ cells: 4, field: "price", from: { max: 100, min: 100 }, to: { max: 120, min: 120 } }],
  id: `g-${index}`,
  rooms: ["North House 101"],
  source: "app",
  ...over,
});

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  mocks.lines.mockResolvedValue(LINES);
  mocks.locale.mockResolvedValue({ currencyCode: "USD", timezone: "America/New_York" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("권한 — 화면의 문과 같다(판매 캘린더 권한 + 관리자 웹 접근), 읽기 전에 거절", () => {
  const inputs: Record<string, Record<string, unknown>> = {
    price_change_history: {},
    recent_bookings: {},
    reservation_move_targets: { reservationId: RES },
    room_availability: { property: "North House", room: "101" },
    room_ota_links: { property: "North House", room: "101" },
  };
  it.each([
    ["권한 없음", []],
    ["관리자 웹 접근만", ["admin_web.access"]],
    ["판매 캘린더 권한만(관리자 웹 접근 없음)", ["ops_calendar.view"]],
    ["매출 권한만(관리자 웹 접근 없음)", ["ops_admin.access"]],
  ])("%s → 도구 5개 모두 no_permission, 아무것도 읽지 않는다", async (_name, capabilities) => {
    for (const tool of TOOLS) {
      for (const surface of ["admin", "mobile"] as const) {
        expect(await run(tool.name, inputs[tool.name], ctx(capabilities, surface))).toEqual({ error: "no_permission", ok: false });
      }
    }
    for (const mock of Object.values(mocks)) expect(mock).not.toHaveBeenCalled();
  });
  it("객실 링크는 객실 링크 권한도 있어야 한다", async () => {
    expect(await run("room_ota_links", inputs.room_ota_links, ctx(VIEWER))).toEqual({ error: "no_permission", ok: false });
    expect(await run("room_ota_links", inputs.room_ota_links, ctx(["room_links.access", "admin_web.access"]))).toEqual({ error: "no_permission", ok: false });
    expect(mocks.ops).not.toHaveBeenCalled();
    expect(mocks.links).not.toHaveBeenCalled();
  });
  it("액션이 거절하면(forbidden) no_permission 으로 전한다", async () => {
    mocks.availability.mockResolvedValue({ error: "forbidden", ok: false });
    mocks.history.mockResolvedValue({ error: "forbidden", ok: false });
    mocks.placement.mockResolvedValue({ error: "forbidden", ok: false });
    mocks.links.mockResolvedValue({ error: "forbidden", ok: false });
    expect(await run("room_availability", inputs.room_availability)).toEqual({ error: "no_permission", ok: false });
    expect(await run("price_change_history", {})).toEqual({ error: "no_permission", ok: false });
    expect(await run("reservation_move_targets", inputs.reservation_move_targets)).toEqual({ error: "no_permission", ok: false });
    expect(await run("room_ota_links", inputs.room_ota_links, ctx(LINKS))).toEqual({ error: "no_permission", ok: false });
  });
});

describe("findOpsRoom — 사람이 말한 이름 → 판매 캘린더의 줄", () => {
  const rooms = ROWS.map(({ room }) => ({ key: room.key, propertyName: room.propertyName, roomIds: room.roomIds, roomLabel: room.displayRoomLabel }));
  it("대소문자를 가리지 않고 찾는다", () => {
    expect(findOpsRoom(rooms, "north house", "annex")).toMatchObject({ room: { key: "North House::Annex" } });
  });
  it("건물을 못 찾으면 건물 이름 목록", () => {
    expect(findOpsRoom(rooms, "West House", "101")).toEqual({ miss: { properties: ["North House", "South House"], propertyNotFound: true } });
  });
  it("객실을 못 찾으면 그 건물의 객실 이름 목록(상한 + 나머지 수)", () => {
    expect(findOpsRoom(rooms, "North House", "999")).toEqual({ miss: { property: "North House", roomNotFound: true, rooms: ["101", "102", "103", "Annex"], roomsOmitted: 0 } });
    const many = Array.from({ length: ROOM_NAMES_MAX + 10 }, (_, i) => ({ key: `k-${i}`, propertyName: "North House", roomIds: [`u-${i}`], roomLabel: `R${i}` }));
    const miss = findOpsRoom(many, "North House", "none");
    expect("miss" in miss && miss.miss).toMatchObject({ roomNotFound: true, roomsOmitted: 10 });
    expect("miss" in miss && (miss.miss.rooms as string[]).length).toBe(ROOM_NAMES_MAX);
  });
  it("같은 이름이 여럿이면 고르지 않고 후보를 돌려준다", () => {
    const twins = [...rooms, { key: "North House::101-b", propertyName: "North House", roomIds: ["u-b"], roomLabel: "101" }];
    expect(findOpsRoom(twins, "North House", "101")).toEqual({ miss: { property: "North House", roomAmbiguous: true, rooms: ["101", "101"], roomsOmitted: 0 } });
  });
});

describe("room_availability — 그 객실이 그 기간에 비었나", () => {
  it.each([
    ["객실 없음", { property: "North House" }],
    ["건물 없음", { room: "101" }],
    ["빈 이름", { property: " ", room: "101" }],
    ["날짜 모양", { property: "North House", room: "101", start: "12/24" }],
    ["끝이 시작보다 앞", { lastNight: "2026-12-23", property: "North House", room: "101", start: "2026-12-24" }],
    ["63밤", { lastNight: "2027-02-22", property: "North House", room: "101", start: TODAY }],
  ])("잘못된 입력(%s) → invalid_input, 액션을 부르지 않는다", async (_name, input) => {
    expect(await run("room_availability", input)).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.availability).not.toHaveBeenCalled();
  });

  it("화면이 넘기는 줄 키 · 유닛으로 액션을 부르고, 마지막 밤 다음 날을 배타 끝으로 넘긴다", async () => {
    mocks.availability.mockResolvedValue({ booked: ["2026-12-23"], ok: true, unsellable: ["2026-12-25"] });
    const result = await run("room_availability", { lastNight: "2026-12-26", property: "north house", room: "101", start: TODAY });
    // 방 줄만 읽는다 — 판매 캘린더 30일치(예약 · 요금 · 차단)는 읽지 않는다.
    expect(mocks.lines).toHaveBeenCalledTimes(1);
    expect(mocks.ops).not.toHaveBeenCalled();
    expect(mocks.availability).toHaveBeenCalledWith({ from: TODAY, roomIds: ["unit-North House-101"], roomKey: "North House::101", toExclusive: "2026-12-27" });
    expect(dataOf(result)).toEqual({
      allFree: false,
      booked: ["2026-12-23"],
      // 막은 밤인지 요금을 아직 못 받은 밤인지 본체가 나눠 주지 않는다 — 「판매 막힘」이라고 단정하는 이름을 쓰지 않는다.
      closedOrNoRate: ["2026-12-25"],
      free: [TODAY, "2026-12-24", "2026-12-26"],
      nights: 5,
      period: { lastNight: "2026-12-26", start: TODAY },
      property: "North House",
      room: "101",
    });
    expect(TOOLS.find((tool) => tool.name === "room_availability")?.description).toMatch(/closedOrNoRate[^.]*no rate information[^.]*not known/);
    // 줄 키 · 유닛 id 는 결과에 없다.
    expect(JSON.stringify(result)).not.toMatch(/unit-|::/);
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
    expect(result.ok && yuraEvidenceHref("admin", result.evidence[0])).toBe(`/admin/ops/calendar?mode=rolling&start=${TODAY}`);
  });

  it("기간을 안 주면 오늘부터 30밤, 62밤까지 받는다", async () => {
    mocks.availability.mockResolvedValue({ booked: [], ok: true, unsellable: [] });
    const result = dataOf(await run("room_availability", { property: "North House", room: "101" }));
    expect(mocks.availability.mock.calls[0][0]).toMatchObject({ from: TODAY, toExclusive: "2027-01-21" });
    expect(result).toMatchObject({ allFree: true, nights: 30, period: { lastNight: "2027-01-20", start: TODAY } });
    expect((await run("room_availability", { lastNight: "2027-02-21", property: "North House", room: "101", start: TODAY })).ok).toBe(true);
  });

  it("건물 · 객실을 못 찾으면 숫자 대신 후보 이름 — 액션을 부르지 않는다", async () => {
    expect(dataOf(await run("room_availability", { property: "West House", room: "101" }))).toEqual({ properties: ["North House", "South House"], propertyNotFound: true });
    expect(dataOf(await run("room_availability", { property: "North House", room: "999" }))).toMatchObject({ roomNotFound: true, rooms: ["101", "102", "103", "Annex"] });
    expect(mocks.availability).not.toHaveBeenCalled();
  });

  it("방 목록을 못 읽었거나 액션이 실패하면 failed — 「비었다」고 하지 않는다", async () => {
    mocks.lines.mockResolvedValue(null);
    expect(await run("room_availability", { property: "North House", room: "101" })).toEqual({ error: "failed", ok: false });
    mocks.lines.mockResolvedValue(LINES);
    mocks.availability.mockResolvedValue({ error: "read_failed", ok: false });
    expect(await run("room_availability", { property: "North House", room: "101" })).toEqual({ error: "failed", ok: false });
    mocks.lines.mockRejectedValue(new Error("db down"));
    expect(await run("room_availability", { property: "North House", room: "101" })).toEqual({ error: "failed", ok: false });
  });

  it("방이 없는 새 회사 → 오류 없이 noRooms", async () => {
    mocks.lines.mockResolvedValue([]);
    expect(await run("room_availability", { property: "North House", room: "101" })).toEqual({ data: { noRooms: true }, evidence: [], ok: true });
  });

  it("액션이 bad_range 를 돌려줘도(기간은 이미 확인했다) 입력 잘못이라고 하지 않는다", async () => {
    mocks.availability.mockResolvedValue({ error: "bad_range", ok: false });
    expect(await run("room_availability", { property: "North House", room: "101" })).toEqual({ error: "failed", ok: false });
  });
});

describe("reservation_move_targets — 옮길 수 있는 객실", () => {
  const targets = [
    { clashGuest: null, roomKey: "North House::101", state: "current" },
    { clashGuest: null, roomKey: "North House::102", state: "free" },
    { clashGuest: "Blake Other", roomKey: "North House::103", state: "booked" },
  ];
  beforeEach(() => {
    mocks.placement.mockResolvedValue(placement());
    mocks.moveTargets.mockResolvedValue({ ok: true, targets });
  });

  it.each([
    ["예약 id 없음", {}],
    ["예약 id 모양", { reservationId: "HM123" }],
    ["날짜 모양", { arrival: "tomorrow", reservationId: RES }],
  ])("잘못된 입력(%s) → invalid_input, 아무것도 읽지 않는다", async (_name, input) => {
    expect(await run("reservation_move_targets", input)).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.placement).not.toHaveBeenCalled();
  });

  it("옮기기 패널과 같은 인자로 액션을 부른다 — 같은 건물의 유닛 있는 줄 · 예약의 날짜 · 지금 줄", async () => {
    const result = await run("reservation_move_targets", { reservationId: RES });
    expect(mocks.placement).toHaveBeenCalledWith(RES);
    expect(mocks.moveTargets).toHaveBeenCalledWith({
      arrival: "2026-12-24",
      currentRoomKey: "North House::101",
      departure: "2026-12-27",
      reservationId: RES,
      rows: [
        { roomIds: ["unit-North House-101"], roomKey: "North House::101" },
        { roomIds: ["unit-North House-102"], roomKey: "North House::102" },
        { roomIds: ["unit-North House-103"], roomKey: "North House::103" },
      ],
    });
    expect(dataOf(result)).toEqual({
      asked: { checkIn: "2026-12-24", checkOut: "2026-12-27", datesChanged: false, lastNight: "2026-12-26" },
      counts: { booked: 1, free: 1, unsellable: 0 },
      reservation: { checkIn: "2026-12-24", checkOut: "2026-12-27", id: RES, isCancelled: false, property: "North House", room: "101" },
      rooms: [
        { clashGuest: null, room: "101", state: "current" },
        { clashGuest: null, room: "102", state: "free" },
        { clashGuest: "Blake Other", room: "103", state: "booked" },
      ],
      roomsOmitted: 0,
      roomsTotal: 3,
    });
    expect(JSON.stringify(result)).not.toMatch(/unit-|::/);
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
  });

  it("날짜를 옮겨 물으면 박수는 그대로, 지금 줄로 묶지 않는다", async () => {
    const result = dataOf(await run("reservation_move_targets", { arrival: "2026-12-28", reservationId: RES }));
    expect(mocks.moveTargets.mock.calls[0][0]).toMatchObject({ arrival: "2026-12-28", currentRoomKey: "", departure: "2026-12-31" });
    expect(result.asked).toEqual({ checkIn: "2026-12-28", checkOut: "2026-12-31", datesChanged: true, lastNight: "2026-12-30" });
  });

  it("지난 날짜로 옮기는 것은 화면처럼 받지 않는다", async () => {
    expect(await run("reservation_move_targets", { arrival: "2026-12-01", reservationId: RES })).toEqual({ error: "invalid_input", ok: false });
  });

  it("id 를 안 주면 화면에 열린 예약을 쓴다", async () => {
    await run("reservation_move_targets", {}, ctx(VIEWER, "admin", { id: RES, kind: "reservation" }));
    expect(mocks.placement).toHaveBeenCalledWith(RES);
  });

  const RESERVATION = { checkIn: "2026-12-24", checkOut: "2026-12-27", id: RES, isCancelled: false, property: "North House", room: "101" };
  const ASKED = { checkIn: "2026-12-24", checkOut: "2026-12-27", datesChanged: false, lastNight: "2026-12-26" };

  it.each([
    ["취소된 예약", { isCancelled: true }, "cancelled"],
    ["문의", { isCancelled: false, kind: "inquiry" }, "inquiry_or_request"],
    ["예약 요청", { isCancelled: false, kind: "request" }, "inquiry_or_request"],
  ])("화면이 옮기기를 내지 않는 예약(%s) → 방 목록 대신 사유, 액션을 부르지 않는다", async (_name, over, reason) => {
    mocks.placement.mockResolvedValue(placement(over));
    const result = await run("reservation_move_targets", { reservationId: RES });
    expect(dataOf(result)).toEqual({ asked: ASKED, cannotMove: reason, reservation: { ...RESERVATION, isCancelled: over.isCancelled } });
    expect(mocks.moveTargets).not.toHaveBeenCalled();
    expect(result.ok && result.evidence).toHaveLength(1);
    // 날짜를 바꿔 물어도 같다.
    expect(dataOf(await run("reservation_move_targets", { arrival: "2026-12-28", reservationId: RES }))).toMatchObject({ cannotMove: reason });
    expect(mocks.moveTargets).not.toHaveBeenCalled();
  });

  it.each([
    ["체크아웃이 지난 예약", { checkIn: "2026-12-10", checkOut: "2026-12-13" }],
    ["오늘 체크아웃", { checkIn: "2026-12-19", checkOut: TODAY }],
  ])("끝난 숙박(%s) → 전부 「빈 방」 대신 stay_ended, 액션을 부르지 않는다", async (_name, over) => {
    mocks.placement.mockResolvedValue(placement(over));
    expect(dataOf(await run("reservation_move_targets", { reservationId: RES }))).toMatchObject({ cannotMove: "stay_ended", reservation: over });
    expect(dataOf(await run("reservation_move_targets", { reservationId: RES }))).not.toHaveProperty("rooms");
    expect(mocks.moveTargets).not.toHaveBeenCalled();
  });

  it("묵는 중인 예약(체크아웃이 내일 이후)은 그대로 후보를 읽는다", async () => {
    mocks.placement.mockResolvedValue(placement({ checkIn: "2026-12-20", checkOut: "2026-12-23" }));
    expect(dataOf(await run("reservation_move_targets", { reservationId: RES }))).toHaveProperty("rooms");
    expect(mocks.moveTargets).toHaveBeenCalledTimes(1);
  });

  it("끝난 예약을 앞날로 옮겨 물으면 후보를 읽는다(화면도 그 날짜는 받는다)", async () => {
    mocks.placement.mockResolvedValue(placement({ checkIn: "2026-12-10", checkOut: "2026-12-13" }));
    expect(dataOf(await run("reservation_move_targets", { arrival: "2026-12-28", reservationId: RES }))).toHaveProperty("rooms");
  });

  it("같은 건물의 방 줄이 액션 상한(80)을 넘으면 입력 잘못이 아니라 too_many_rooms — 액션을 부르지 않는다", async () => {
    mocks.lines.mockResolvedValue(Array.from({ length: MOVE_TARGETS_MAX + 1 }, (_, i) => row("North House", `R${i}`).room));
    mocks.placement.mockResolvedValue(placement({ roomKey: "North House::R0" }));
    expect(dataOf(await run("reservation_move_targets", { reservationId: RES }))).toMatchObject({ cannotMove: "too_many_rooms", max: MOVE_TARGETS_MAX, roomsTotal: MOVE_TARGETS_MAX + 1 });
    expect(mocks.moveTargets).not.toHaveBeenCalled();
  });

  it("62박을 넘는 예약은 입력 잘못이 아니라 stay_too_long", async () => {
    mocks.placement.mockResolvedValue(placement({ checkIn: "2026-12-24", checkOut: "2027-02-25" }));
    expect(dataOf(await run("reservation_move_targets", { reservationId: RES }))).toMatchObject({ cannotMove: "stay_too_long", maxNights: 62 });
    expect(mocks.moveTargets).not.toHaveBeenCalled();
  });

  it("예약을 못 찾으면 not_found, 읽기 실패 · 액션의 bad_range 는 failed(입력 잘못이 아니다)", async () => {
    mocks.placement.mockResolvedValue({ error: "not_found", ok: false });
    expect(await run("reservation_move_targets", { reservationId: RES })).toEqual({ error: "not_found", ok: false });
    expect(mocks.moveTargets).not.toHaveBeenCalled();
    mocks.placement.mockResolvedValue(placement());
    mocks.moveTargets.mockResolvedValue({ error: "bad_range", ok: false });
    expect(await run("reservation_move_targets", { reservationId: RES })).toEqual({ error: "failed", ok: false });
    mocks.moveTargets.mockResolvedValue({ error: "read_failed", ok: false });
    expect(await run("reservation_move_targets", { reservationId: RES })).toEqual({ error: "failed", ok: false });
    mocks.lines.mockResolvedValue(null);
    expect(await run("reservation_move_targets", { reservationId: RES })).toEqual({ error: "failed", ok: false });
  });

  it("목록 상한 — 나머지 수와 전체 수", async () => {
    const many = Array.from({ length: MOVE_TARGETS_MAX + 5 }, (_, i) => ({ clashGuest: null, propertyName: "North House", roomLabel: `R${i}`, state: "free" as const }));
    const loaders = {
      ...yuraToolLoaders,
      moveTargets: async () => ({ arrival: "2026-12-24", datesChanged: false, departure: "2026-12-27", ok: true as const, reservation: { checkIn: "2026-12-24", checkOut: "2026-12-27", id: RES, isCancelled: false, propertyName: "North House", roomLabel: "101" }, targets: many }),
    };
    const result = dataOf(await run("reservation_move_targets", { reservationId: RES }, ctx(VIEWER), loaders));
    expect((result.rooms as unknown[]).length).toBe(MOVE_TARGETS_MAX);
    expect(result).toMatchObject({ counts: { free: MOVE_TARGETS_MAX + 5 }, roomsOmitted: 5, roomsTotal: MOVE_TARGETS_MAX + 5 });
  });
});

describe("price_change_history — 가격 · 최소 숙박 · 차단 바꾼 기록", () => {
  const history = (groups: unknown[], over: Record<string, unknown> = {}) => ({ groups, nextBefore: null, ok: true, truncated: false, windowFrom: "2026-12-15T03:00:00.000Z", ...over });

  it("화면처럼 인자 없이(최근 7일) 읽고, 칸 하나하나는 넘기지 않는다", async () => {
    mocks.history.mockResolvedValue(history([group(1)]));
    const result = await run("price_change_history", {});
    expect(mocks.history).toHaveBeenCalledWith({});
    expect(dataOf(result)).toEqual({
      changes: [
        {
          // 화면(변경 이력)이 보여 주는 시간대의 현지 시각 — UTC 01:00 은 화면에서 10:00 이다.
          at: "2026-12-21T10:00+09:00",
          by: "Sam Staff",
          cells: 4,
          dates: { from: "2026-12-24", to: "2026-12-27" },
          fields: [{ cells: 4, field: "price", from: { max: 100, min: 100 }, to: { max: 120, min: 120 } }],
          rooms: ["North House 101"],
          roomsOmitted: 0,
          source: "app",
        },
      ],
      changesOmitted: 0,
      changesTotal: 1,
      hasOlder: false,
      incomplete: false,
      window: { from: "2026-12-15T12:00+09:00", to: "now" },
    });
    expect(JSON.stringify(result)).not.toMatch(/::|g-1/);
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
  });

  it("목록 상한 + 나머지 수 + 전체 수, 더 오래된 기록 · 다 못 읽은 표시를 전한다", async () => {
    mocks.history.mockResolvedValue(history(Array.from({ length: CHANGE_GROUPS_MAX + 3 }, (_, i) => group(i, { rooms: Array.from({ length: 11 }, (_, r) => `Room ${r}`) })), { nextBefore: "2026-12-15T03:00:00.000Z", truncated: true }));
    const result = dataOf(await run("price_change_history", {}));
    expect((result.changes as unknown[]).length).toBe(CHANGE_GROUPS_MAX);
    expect(result).toMatchObject({ changesOmitted: 3, changesTotal: CHANGE_GROUPS_MAX + 3, hasOlder: true, incomplete: true });
    expect((result.changes as Array<{ rooms: string[]; roomsOmitted: number }>)[0]).toMatchObject({ roomsOmitted: 3 });
  });

  it("읽기 실패는 「기록 없음」이 아니라 failed, 기록이 없는 새 회사는 빈 목록", async () => {
    mocks.history.mockResolvedValue({ error: "failed", ok: false });
    expect(await run("price_change_history", {})).toEqual({ error: "failed", ok: false });
    mocks.history.mockRejectedValue(new Error("db down"));
    expect(await run("price_change_history", {})).toEqual({ error: "failed", ok: false });
    mocks.history.mockResolvedValue(history([]));
    expect(dataOf(await run("price_change_history", {}))).toMatchObject({ changes: [], changesTotal: 0, incomplete: false });
  });
});

describe("recent_bookings — 최근 들어온 예약", () => {
  beforeEach(() => {
    mocks.recent.mockResolvedValue([booking(1), booking(2, { priceWin: { hoursToBooking: 5, newAverage: 90, oldAverage: 100, percent: -10 } })]);
  });

  it.each([
    ["시작만", { bookedFrom: "2026-12-01" }],
    ["끝만", { bookedTo: "2026-12-10" }],
    ["거꾸로", { bookedFrom: "2026-12-10", bookedTo: "2026-12-01" }],
    ["32일", { bookedFrom: "2026-11-01", bookedTo: "2026-12-02" }],
    ["앞날", { bookedFrom: "2026-12-23", bookedTo: "2026-12-24" }],
    ["날짜 모양", { bookedFrom: "12/01", bookedTo: "12/10" }],
    ["달 모양", { stayMonth: "2026-13" }],
    ["건물 모양", { property: 3 }],
  ])("잘못된 입력(%s) → invalid_input, 읽지 않는다", async (_name, input) => {
    expect(await run("recent_bookings", input)).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.recent).not.toHaveBeenCalled();
  });

  it("기본: 화면처럼 오늘부터 30일 창 × 전체 건물 × 최근 48시간", async () => {
    const result = await run("recent_bookings", {});
    // 방 목록(달력 전체)은 읽지 않는다 — 건물을 고를 때만 읽는다.
    expect(mocks.lines).not.toHaveBeenCalled();
    expect(mocks.recent).toHaveBeenCalledWith(expect.anything(), { end: "2027-01-20", fromMs: NOW - 48 * 3_600_000, properties: [], start: TODAY, toMs: NOW });
    expect(dataOf(result)).toMatchObject({
      booked: { defaultLast48Hours: true, from: "2026-12-20T12:00+09:00", to: "2026-12-22T12:00+09:00" },
      bookingsOmitted: 0,
      bookingsTotal: 2,
      currencyCode: "USD",
      stayWindow: { lastNight: "2027-01-20", start: TODAY },
    });
    expect((dataOf(result).bookings as unknown[])[1]).toEqual({
      amount: 30_002,
      bookedAt: "2026-12-21T19:00+09:00",
      channel: "airbnb",
      checkIn: "2026-12-28",
      checkOut: "2026-12-30",
      guestName: "Guest 2",
      id: "30000000-0000-4000-8000-000000000002",
      priceWin: { hoursToBooking: 5, newAverage: 90, oldAverage: 100, percent: -10 },
      property: "North House",
      room: "101",
    });
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
    expect(result.ok && yuraEvidenceHref("admin", result.evidence[0])).toBe(`/admin/ops/calendar?mode=rolling&start=${TODAY}`);
  });

  it("UTC 로는 전날인 시각도 화면과 같은 날짜로 나간다", async () => {
    mocks.recent.mockResolvedValue([booking(1, { bookedAt: "2026-12-21T16:30:00.000Z" })]);
    expect((dataOf(await run("recent_bookings", {})).bookings as Array<{ bookedAt: string }>)[0].bookedAt).toBe("2026-12-22T01:30+09:00");
  });

  describe("창 밖 숙박 — 같은 시간대에 들어왔지만 화면 목록에는 없는 예약", () => {
    const far = booking(9, { checkIn: "2027-03-20", checkOut: "2027-03-23", priceWin: { hoursToBooking: 1, newAverage: 1, oldAverage: 2, percent: -50 } });
    const wideCall = () => mocks.recent.mock.calls.find((call) => call[1].end === addDaysKey(TODAY, RECENT_OUTSIDE_STAY_DAYS - 1))?.[1];

    it("오늘 체크아웃한 예약(어제 들어온 1박)도 잡힌다 — 넓은 읽기의 시작은 물어본 예약 시각 기간의 시작 날짜", async () => {
      const ended = booking(7, { checkIn: addDaysKey(TODAY, -1), checkOut: TODAY });
      // 본체처럼 「체크아웃 > 시작」으로 거른다.
      mocks.recent.mockImplementation(async (_session, args: { end: string; start: string }) => [booking(1), ended].filter((item) => item.checkOut > args.start && item.checkIn <= args.end));
      const result = dataOf(await run("recent_bookings", {}));
      // 기본 48시간: 지금 = 12-22 12:00 → 시작 = 12-20.
      expect(wideCall()).toMatchObject({ start: "2026-12-20" });
      expect(result).toMatchObject({ bookingsTotal: 1 });
      const outside = result.bookedOutsideStayWindow as { count: number; list: Array<{ id: string }>; staysChecked: unknown };
      // 화면 목록의 예약은 겹쳐 세지 않는다.
      expect(outside.list.map((item) => item.id)).toEqual([ended.reservationId]);
      expect(outside.count).toBe(1);
      expect(outside.staysChecked).toEqual({ lastNight: addDaysKey(TODAY, RECENT_OUTSIDE_STAY_DAYS - 1), start: "2026-12-20" });
    });

    it("넓은 읽기에서만 가격 개입 계산을 건너뛴다 — 화면 범위 읽기는 화면과 같은 인자 그대로", async () => {
      mocks.recent.mockResolvedValue([]);
      await run("recent_bookings", {});
      expect(wideCall()).toMatchObject({ skipPriceWins: true });
      const screenCall = mocks.recent.mock.calls.find((call) => call[1].end === "2027-01-20")?.[1];
      expect(screenCall).toEqual({ end: "2027-01-20", fromMs: NOW - 48 * 3_600_000, properties: [], start: TODAY, toMs: NOW });
    });

    it("같은 본체를 넓은 숙박 기간(오늘부터 365일)으로 한 번 더 읽고, 화면 목록에 없는 것만 따로 싣는다", async () => {
      mocks.recent.mockImplementation(async (_session, args: { end: string }) => (args.end === "2027-01-20" ? [booking(1)] : [booking(1), far]));
      const result = dataOf(await run("recent_bookings", {}));
      expect(mocks.recent).toHaveBeenCalledTimes(2);
      expect(wideCall()).toEqual({ end: addDaysKey(TODAY, RECENT_OUTSIDE_STAY_DAYS - 1), fromMs: NOW - 48 * 3_600_000, properties: [], skipPriceWins: true, start: "2026-12-20", toMs: NOW });
      // 화면 숫자는 그대로다.
      expect(result).toMatchObject({ bookingsOmitted: 0, bookingsTotal: 1 });
      expect(result.bookedOutsideStayWindow).toEqual({
        count: 1,
        list: [{ amount: 30_009, bookedAt: "2026-12-21T19:00+09:00", channel: "airbnb", checkIn: "2027-03-20", checkOut: "2027-03-23", guestName: "Guest 9", id: far.reservationId, property: "North House", room: "101" }],
        listOmitted: 0,
        staysChecked: { lastNight: "2027-12-21", start: "2026-12-20" },
      });
      const text = JSON.stringify(result);
      expect(text).not.toContain(SECRET_PHONE);
      expect(text).not.toContain("::");
    });

    it("건물 · 예약 들어온 날짜를 골라도 같은 조건으로 읽고, 숙박 달을 고르면 그 달 밖을 본다", async () => {
      mocks.recent.mockResolvedValue([]);
      await run("recent_bookings", { bookedFrom: "2026-12-01", bookedTo: "2026-12-10", property: "South House", stayMonth: "2027-02" });
      expect(wideCall()).toMatchObject({ fromMs: tokyoMs("2026-12-01"), properties: ["South House"], start: "2026-12-01", toMs: tokyoMs("2026-12-10") + 86_400_000 });
    });

    it("목록 상한 + 나머지 수 + 전체 수", async () => {
      mocks.recent.mockImplementation(async (_session, args: { end: string }) => (args.end === "2027-01-20" ? [] : Array.from({ length: RECENT_OUTSIDE_MAX + 4 }, (_, i) => booking(100 + i, { checkIn: "2027-04-01", checkOut: "2027-04-03" }))));
      const outside = dataOf(await run("recent_bookings", {})).bookedOutsideStayWindow as { count: number; list: unknown[]; listOmitted: number };
      expect(outside.list).toHaveLength(RECENT_OUTSIDE_MAX);
      expect(outside).toMatchObject({ count: RECENT_OUTSIDE_MAX + 4, listOmitted: 4 });
    });

    it("이 읽기만 실패하면 화면 목록은 그대로, 창 밖은 0 이 아니라 「모름」", async () => {
      mocks.recent.mockImplementation(async (_session, args: { end: string }) => {
        if (args.end !== "2027-01-20") throw new Error("db down");
        return [booking(1)];
      });
      const result = dataOf(await run("recent_bookings", {}));
      expect(result).toMatchObject({ bookedOutsideStayWindow: { unknown: true }, bookingsTotal: 1 });
    });

    it("설명에 화면 숫자와 섞지 말 것 · 본 범위 밖은 모른다는 것이 있다", () => {
      const description = TOOLS.find((tool) => tool.name === "recent_bookings")?.description ?? "";
      expect(description).toMatch(/bookedOutsideStayWindow/);
      expect(description).toMatch(/never add it into bookings/);
      expect(description).toMatch(/staysChecked[^.]*unknown/);
    });
  });

  it("손님 전화 · 메모 · 줄 키는 모델로 나가지 않는다", async () => {
    const text = JSON.stringify(await run("recent_bookings", {}));
    expect(text).not.toContain(SECRET_PHONE);
    expect(text).not.toContain(SECRET_NOTE);
    expect(text).not.toContain("::");
  });

  it("예약 들어온 날짜를 고르면 화면 패널과 같은 변환(시작일 0시 ~ 끝날 24시)", async () => {
    const result = dataOf(await run("recent_bookings", { bookedFrom: "2026-12-01", bookedTo: "2026-12-10" }));
    expect(mocks.recent.mock.calls[0][1]).toMatchObject({ fromMs: tokyoMs("2026-12-01"), toMs: tokyoMs("2026-12-10") + 86_400_000 });
    expect(result.booked).toMatchObject({ defaultLast48Hours: false, from: "2026-12-01T00:00+09:00", to: "2026-12-11T00:00+09:00" });
  });

  it("고른 기간을 쓸 수 없어 기본으로 돌아가면, 다른 기간 목록을 답하지 않는다", async () => {
    const loaders = { ...yuraToolLoaders, recentBookings: async () => ({ bookedFrom: "", bookedTo: "", bookings: [], currencyCode: "USD", isDefault: true, outsideStayWindow: null, stayLastNight: "2027-01-20", stayStart: TODAY }) };
    expect(await run("recent_bookings", { bookedFrom: "2026-12-01", bookedTo: "2026-12-10" }, ctx(VIEWER), loaders)).toEqual({ error: "invalid_input", ok: false });
  });

  it("숙박 달을 고르면 그 달 창(1일 ~ 말일), 근거도 그 달을 연다", async () => {
    const result = await run("recent_bookings", { stayMonth: "2027-02" });
    expect(mocks.recent.mock.calls[0][1]).toMatchObject({ end: "2027-02-28", start: "2027-02-01" });
    expect(result.ok && yuraEvidenceHref("admin", result.evidence[0])).toBe("/admin/ops/calendar?mode=monthly&ym=2027-02");
  });

  it("건물을 고르면 이 회사 건물 이름으로 풀어 화면처럼 본체에 넘긴다 — 못 찾으면 후보 이름", async () => {
    const result = dataOf(await run("recent_bookings", { property: "south house" }));
    expect(mocks.recent.mock.calls[0][1]).toMatchObject({ properties: ["South House"] });
    expect(result.property).toBe("South House");
    mocks.recent.mockClear();
    expect(dataOf(await run("recent_bookings", { property: "West House" }))).toEqual({ properties: ["North House", "South House"], propertyNotFound: true });
    expect(mocks.recent).not.toHaveBeenCalled();
  });

  it("읽기 실패는 「없음」이 아니라 failed, 예약이 없는 새 회사는 빈 목록", async () => {
    mocks.recent.mockRejectedValue(new Error("db down"));
    expect(await run("recent_bookings", {})).toEqual({ error: "failed", ok: false });
    mocks.recent.mockResolvedValue([]);
    mocks.lines.mockResolvedValue(null);
    expect(await run("recent_bookings", { property: "North House" })).toEqual({ error: "failed", ok: false });
    expect(dataOf(await run("recent_bookings", {}))).toMatchObject({ bookings: [], bookingsOmitted: 0, bookingsTotal: 0 });
  });

  it("목록 상한 + 나머지 수 + 전체 수, 근거는 화면 하나 + 예약 3건", async () => {
    mocks.recent.mockResolvedValue(Array.from({ length: RECENT_BOOKINGS_MAX + 5 }, (_, i) => booking(i + 1)));
    const result = await run("recent_bookings", {}, ctx(VIEWER, "mobile"));
    expect((dataOf(result).bookings as unknown[]).length).toBe(RECENT_BOOKINGS_MAX);
    expect(dataOf(result)).toMatchObject({ bookingsOmitted: 5, bookingsTotal: RECENT_BOOKINGS_MAX + 5 });
    expect(result.ok && result.evidence.map((item) => item.kind)).toEqual(["sales", "reservation", "reservation", "reservation"]);
    expect(result.ok && result.evidence.every((item) => yuraEvidenceHref("mobile", item)?.startsWith("/mobile/"))).toBe(true);
  });
});

describe("room_ota_links — 객실의 예약 사이트 링크", () => {
  const links = (over: Record<string, unknown> = {}) => ({
    links: { airbnb: { guestUrl: "https://www.airbnb.com/rooms/12345", hostUrl: HOST_URL }, booking: { guestUrl: null, hostUrl: HOST_URL }, ...over },
    ok: true,
  });

  it("잘못된 입력 → invalid_input", async () => {
    expect(await run("room_ota_links", { property: "North House" }, ctx(LINKS))).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.links).not.toHaveBeenCalled();
  });

  it("손님이 보는 주소만 — 관리 화면(호스트) 주소는 모델로 나가지 않는다", async () => {
    mocks.links.mockResolvedValue(links());
    const result = await run("room_ota_links", { property: "North House", room: "101" }, ctx(LINKS));
    expect(mocks.links).toHaveBeenCalledWith({ roomKey: "North House::101" });
    expect(dataOf(result)).toEqual({
      airbnb: { connected: true, guestUrl: "https://www.airbnb.com/rooms/12345" },
      booking: { connected: true, guestUrl: null },
      property: "North House",
      room: "101",
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain("SECRET-HOST");
    expect(text).not.toContain("host.example");
    expect(text).not.toMatch(/unit-|::/);
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
  });

  it("연결 안 된 사이트는 connected false", async () => {
    mocks.links.mockResolvedValue(links({ booking: null }));
    expect(dataOf(await run("room_ota_links", { property: "North House", room: "101" }, ctx(LINKS))).booking).toEqual({ connected: false, guestUrl: null });
  });

  it("못 찾으면 후보 이름, 읽기 실패는 failed, 방이 없는 새 회사는 noRooms", async () => {
    expect(dataOf(await run("room_ota_links", { property: "North House", room: "999" }, ctx(LINKS)))).toMatchObject({ roomNotFound: true });
    expect(mocks.links).not.toHaveBeenCalled();
    mocks.links.mockResolvedValue({ error: "load_failed", ok: false });
    expect(await run("room_ota_links", { property: "North House", room: "101" }, ctx(LINKS))).toEqual({ error: "failed", ok: false });
    mocks.links.mockResolvedValue({ error: "not_found", ok: false });
    expect(await run("room_ota_links", { property: "North House", room: "101" }, ctx(LINKS))).toEqual({ error: "not_found", ok: false });
    mocks.lines.mockResolvedValue([]);
    expect(dataOf(await run("room_ota_links", { property: "North House", room: "101" }, ctx(LINKS)))).toEqual({ noRooms: true });
  });
});

describe("화면과 같은 식인가 — 화면이 바뀌면 여기서 잡힌다", () => {
  const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

  it("옮길 후보 줄: PC · 모바일 모두 같은 건물의 유닛 있는 줄", () => {
    const filter = /\.filter\(\(room\) => room\.propertyName === \w+(\.propertyName)? && room\.roomIds\.length > 0\)\s*\.map\(\(room\) => \(\{ label: room\.displayRoomLabel, roomIds: room\.roomIds, roomKey: room\.key \}\)\)/;
    expect(source("src/components/admin/ops/ops-calendar-grid.tsx")).toMatch(filter);
    expect(source("src/components/mobile/ops/mobile-ops-calendar.tsx")).toMatch(filter);
  });

  it("옮기기 패널이 액션에 넣는 인자: 박수 그대로 · 날짜를 옮기면 지금 줄 없음", () => {
    const pc = source("src/components/admin/ops/ops-reservation-move.tsx");
    expect(pc).toContain("const nights = stayNights(bar.checkIn, bar.checkOut).length;");
    expect(pc).toContain("const departure = addDays(arrival, nights);");
    const mobile = source("src/components/mobile/ops/mobile-ops-reservation-sheet.tsx");
    expect(mobile).toContain("const departure = addDaysKey(arrival, nights);");
    for (const text of [pc, mobile]) {
      expect(text).toContain("const datesChanged = arrival !== bar.checkIn;");
      expect(text).toMatch(/loadReservationMoveTargets\(\{\s*arrival,\s*currentRoomKey: datesChanged \? "" : currentRoom\.roomKey,\s*departure,\s*reservationId: bar\.id,\s*rows: rooms\.map\(\(room\) => \(\{ roomIds: room\.roomIds, roomKey: room\.roomKey \}\)\),\s*\}\)/);
    }
  });

  it("moveTargetsCall 은 그 식 그대로다", () => {
    const serverRooms = ROWS.map((item) => item.room);
    const same = moveTargetsCall({ arrival: "2026-12-24", bar: bar() as never, propertyName: "North House", serverRooms });
    expect(same.args).toEqual({
      arrival: "2026-12-24",
      currentRoomKey: "North House::101",
      departure: "2026-12-27",
      reservationId: RES,
      rows: [
        { roomIds: ["unit-North House-101"], roomKey: "North House::101" },
        { roomIds: ["unit-North House-102"], roomKey: "North House::102" },
        { roomIds: ["unit-North House-103"], roomKey: "North House::103" },
      ],
    });
    const moved = moveTargetsCall({ arrival: "2026-12-30", bar: bar() as never, propertyName: "North House", serverRooms });
    expect(moved.args).toMatchObject({ currentRoomKey: "", departure: "2027-01-02" });
    expect(moved.datesChanged).toBe(true);
  });

  it("최근 예약: 화면의 읽기가 창 끝 · 시간대 · 건물을 본체에 넘기는 식", () => {
    const reads = source("src/app/api/ops/calendar/reads.ts");
    expect(reads).toContain("const end = new Date(Date.UTC(y, m - 1, d + days - 1)).toISOString().slice(0, 10);");
    expect(reads).toContain("const range = resolveRecentRange(Date.now(), {");
    expect(reads).toContain("const bookings = await getOpsRecentBookings(session, { end, fromMs: range.fromMs, properties, start, toMs: range.toMs });");
    const panel = source("src/components/admin/ops/ops-recent-bookings-panel.tsx");
    expect(panel).toContain("const fromMs = tokyoMs(fromDate);");
    expect(panel).toContain("const toMs = tokyoMs(toDate) + 86_400_000;");
    // 창 계산(본체) — 이 테스트의 대역이 같은 식이다.
    const lib = source("src/lib/ops-calendar.ts");
    expect(lib).toContain("export const OPS_CALENDAR_ROLLING_DAYS = 30;");
    expect(lib).toContain("return { start: args.start, endExclusive: addDays(args.start, OPS_CALENDAR_ROLLING_DAYS) };");
  });

  it("옮기기 버튼 조건 · 끝난 숙박 · 액션 상한 — 미리 판정하는 사유가 화면 · 액션과 같다", () => {
    expect(source("src/components/admin/ops/ops-reservation-panel.tsx")).toContain("{bar.isCancelled || isPendingBarKind(bar.kind) || !canWrite ? (");
    expect(source("src/lib/ops-booking-move.ts")).toContain('if (next.departure <= args.today) return "past_stay";');
    const action = source("src/actions/ops-calendar.ts");
    expect(action).toContain(`if (stayNights(args.arrival, args.departure).length > AVAILABILITY_MAX_DAYS || args.rows.length > ${MOVE_TARGETS_MAX}) {`);
    expect(action).toContain(`const AVAILABILITY_MAX_DAYS = ${AVAILABILITY_NIGHTS_MAX};`);
  });

  it("시각: 화면 두 곳이 쓰는 시간대와 같은 도우미로 만든다", () => {
    expect(source("src/components/admin/ops/ops-recent-bookings-panel.tsx")).toMatch(/timeZone: "Asia\/Tokyo"/);
    expect(source("src/lib/ops-price-history.ts")).toMatch(/timeZone: "Asia\/Tokyo"/);
    // 로더는 시간대 값을 따로 적지 않는다.
    expect(source("src/lib/ai-yura/chat/chat-tool-loaders.ts")).not.toMatch(/Asia\/|\+09:00"/);
  });

  it("화면의 문: 판매 캘린더 권한 + 관리자 웹 접근(PC · 모바일)", () => {
    expect(source("src/app/mobile/ops/calendar/page.tsx")).toMatch(/canViewOpsCalendar\(session\)[\s\S]{0,80}hasAdminWebAccess\(session\)/);
  });
});
