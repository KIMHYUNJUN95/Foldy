import { canReadAllCleaningSessions } from "@/lib/cleaning";
import { canAccessOpsAdmin, canViewOpsCalendar } from "@/lib/ops-admin";
import type { AppSession } from "@/lib/session";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import type { YuraBundle, YuraSurface, YuraTool, YuraToolError, YuraToolResult } from "./types";

/**
 * 핵심 묶음 — 늘 실리는 읽기 도구(문서 51b §5-3 · 51c §2-3).
 *
 * - 도구는 **읽기만** 한다. 권한은 여기서 **먼저** 본다(묻는 사람의 세션 권한). 없으면 읽지도 않고 `no_permission` 만 돌려준다 — 모델에게 데이터가 가지 않는다.
 * - 숫자는 이미 있는 서버 계산(`loaders`)을 그대로 쓴다. 여기서 업무 계산을 다시 만들지 않는다.
 * - 근거는 가리키는 값만: 묻는 쪽 화면(admin ↔ mobile)의 주소 + 조건. 두 쪽을 섞지 않는다.
 * - 이 파일은 순수하다(DB · 네트워크 없음) — 실제 읽기는 `chat/chat-tool-loaders.ts` 가 넣어 준다.
 * - 도구의 순서 · 이름 · 설명을 바꾸면 모델에 보내는 앞부분이 달라져 캐시가 한 번 깨진다.
 */

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const QUERY_MAX = 100;
const SEARCH_RESULTS_MAX = 10;
const SEARCH_EVIDENCE_MAX = 3;

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const refuse = (error: YuraToolError): YuraToolResult => ({ error, ok: false });
const hrefs = {
  calendar: { admin: "/admin/calendar", mobile: "/mobile/calendar" },
  cleaning: { admin: "/admin/cleaning", mobile: "/mobile/cleaning" },
  handoffs: { admin: "/admin/handoffs", mobile: "/mobile/handoffs" },
  sales: { admin: "/admin/ops/calendar", mobile: "/mobile/ops/calendar" },
} as const;

/** 예약 한 건의 근거 — 모바일은 그 예약을 바로 연다. 대시보드에는 한 건을 여는 주소가 없어 그 날짜의 판매 캘린더를 연다. */
function reservationEvidence(surface: YuraSurface, item: { id: string; checkIn: string; checkOut: string }): YuraEvidenceRef {
  const label = `${item.checkIn} – ${item.checkOut}`;
  return surface === "mobile"
    ? { href: hrefs.calendar.mobile, id: item.id, kind: "reservation", label, params: { month: item.checkIn.slice(0, 7), reservationId: item.id } }
    : { href: hrefs.sales.admin, id: item.id, kind: "reservation", label, params: { start: item.checkIn } };
}

function canSeeHandoffs(session: AppSession): boolean {
  const caps: readonly string[] = session.capabilities;
  return caps.includes("guest_messages.view") && caps.includes("guest_messages.reply");
}

const RUN = {
  async today_arrivals_departures(_input, ctx, loaders) {
    const counts = await loaders.todayCounts(ctx.session);
    if (!counts) return refuse("failed");
    return {
      data: { checkIns: counts.checkIns, checkOuts: counts.checkOuts, date: counts.date },
      evidence: [{ href: hrefs.calendar[ctx.surface], kind: "arrivals_departures", label: counts.date, params: { month: counts.date.slice(0, 7) } }],
      ok: true,
    };
  },

  async sales_summary(input, ctx, loaders) {
    if (!canAccessOpsAdmin(ctx.session)) return refuse("no_permission");
    const period = input.period ?? "month";
    if (period !== "month" && period !== "next_30_days") return refuse("invalid_input");
    const month = input.month ?? ctx.today.slice(0, 7);
    if (period === "month" && (typeof month !== "string" || !MONTH_KEY.test(month))) return refuse("invalid_input");
    const filters = period === "month" ? ({ mode: "monthly", month: month as string } as const) : ({ mode: "rolling", start: ctx.today } as const);
    const summary = await loaders.salesSummary(ctx.session, filters);
    if (!summary) return refuse("failed");
    const t = summary.totals;
    return {
      data: {
        byProperty: summary.byProperty.map((p) => ({
          adr: p.adr,
          availableNights: p.availableNights,
          includedInTotals: p.includedInTotals,
          occupancyPct: p.occupancyPct,
          occupiedNights: p.occupiedNights,
          property: p.propertyName,
          revenue: p.revenue,
        })),
        currencyCode: summary.currencyCode,
        period: { days: summary.days, endExclusive: summary.endExclusive, start: summary.start },
        reservationCount: summary.reservationCount,
        totals: {
          adr: t.adr,
          availableNights: t.availableNights,
          commission: t.commission,
          net: t.net,
          occupancyPct: t.occupancyPct,
          occupiedNights: t.occupiedNights,
          revenue: t.revenue,
          revpar: t.revpar,
          roomCount: t.roomCount,
        },
      },
      evidence: [
        filters.mode === "monthly"
          ? { href: hrefs.sales[ctx.surface], kind: "sales", label: filters.month, params: { mode: "monthly", ym: filters.month } }
          : { href: hrefs.sales[ctx.surface], kind: "sales", label: `${summary.start} – ${summary.endExclusive}`, params: { mode: "rolling", start: filters.start } },
      ],
      ok: true,
    };
  },

  async find_reservations(input, ctx, loaders) {
    if (!canViewOpsCalendar(ctx.session)) return refuse("no_permission");
    const query = typeof input.query === "string" ? input.query.trim() : "";
    if (!query || query.length > QUERY_MAX) return refuse("invalid_input");
    const found = await loaders.searchReservations(query);
    if (!found.ok) return refuse(found.error === "forbidden" ? "no_permission" : "failed");
    const top = found.results.slice(0, SEARCH_RESULTS_MAX);
    return {
      data: {
        reservations: top.map((r) => ({
          cancelled: r.isCancelled,
          channel: r.channel,
          checkIn: r.checkIn,
          checkOut: r.checkOut,
          guestName: r.guestName,
          id: r.id,
          property: r.propertyName,
          room: r.roomLabel,
        })),
        total: found.results.length,
      },
      evidence: top.slice(0, SEARCH_EVIDENCE_MAX).map((r) => reservationEvidence(ctx.surface, r)),
      ok: true,
    };
  },

  async reservation_detail(input, ctx, loaders) {
    if (!canViewOpsCalendar(ctx.session)) return refuse("no_permission");
    const fromScreen = ctx.context?.kind === "reservation" ? ctx.context.id : undefined;
    const reservationId = input.reservationId ?? fromScreen;
    if (!isUuid(reservationId)) return refuse("invalid_input");
    const found = await loaders.reservationDetail(reservationId);
    if (!found.ok) return refuse(found.error === "forbidden" ? "no_permission" : found.error);
    const d = found.detail;
    // 아는 칸만 고른다 — 연락처 · 주소 · 메모는 모델에게 보내지 않는다. 금액은 매출을 볼 수 있는 사람에게만.
    const money = canAccessOpsAdmin(ctx.session) ? { commission: d.commission, price: d.price } : {};
    return {
      data: {
        adults: d.numAdult,
        channel: d.channelName,
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        children: d.numChild,
        guestName: d.guestName,
        id: d.id,
        property: d.propertyName,
        room: d.roomLabel,
        status: d.status,
        ...money,
      },
      evidence: [reservationEvidence(ctx.surface, d)],
      ok: true,
    };
  },

  async cleaning_status(input, ctx, loaders) {
    if (!canReadAllCleaningSessions(ctx.session)) return refuse("no_permission");
    const date = input.date ?? ctx.today;
    if (!isDateKey(date)) return refuse("invalid_input");
    const day = await loaders.cleaningDay(ctx.session, date);
    if (!day) return refuse("failed");
    const blank = () => ({ done: 0, inProgress: 0, notStarted: 0, total: 0 });
    const totals = blank();
    const buildings = new Map<string, ReturnType<typeof blank>>();
    let cancelled = 0;
    for (const task of day.tasks) {
      if (task.status === "cancelled") {
        cancelled += 1;
        continue;
      }
      const key = task.status === "done" ? "done" : task.status === "progress" ? "inProgress" : "notStarted";
      const row = buildings.get(task.building) ?? blank();
      buildings.set(task.building, row);
      for (const target of [totals, row]) {
        target[key] += 1;
        target.total += 1;
      }
    }
    return {
      data: { byBuilding: [...buildings].map(([building, row]) => ({ building, ...row })), cancelled, date: day.date, ...totals },
      evidence: [{ href: hrefs.cleaning[ctx.surface], kind: "cleaning", label: day.date, params: { date: day.date } }],
      ok: true,
    };
  },

  async open_handoffs(_input, ctx, loaders) {
    if (!canSeeHandoffs(ctx.session)) return refuse("no_permission");
    const counts = await loaders.handoffCounts(ctx.session);
    if (!counts) return refuse("failed");
    return {
      data: { claimedByOthers: counts.others, mine: counts.mine, open: counts.unclaimed + counts.mine + counts.others, overdue: counts.overdue, unclaimed: counts.unclaimed },
      evidence: [{ href: hrefs.handoffs[ctx.surface], kind: "handoffs", label: ctx.today }],
      ok: true,
    };
  },
} satisfies Record<string, YuraTool["run"]>;

/** 설명에 회사 이름 · 건물 이름 같은 고객 값을 넣지 않는다. */
const CORE_TOOLS: readonly YuraTool[] = [
  {
    description: "Count of guest check-ins (arrivals) and check-outs (departures) for today, on the company's calendar. Use for questions like how many arrivals or departures there are today.",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "today_arrivals_departures",
    action: "src/lib/home.ts#getHomeCheckInOutCounts",
    capability: "member",
    guard: "in-lib",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.today_arrivals_departures,
    secretOutput: false,
  },
  {
    description:
      "Sales and occupancy summary for one calendar month or for the next 30 days starting today: revenue, channel commission, net, occupied and available room-nights, occupancy percent, ADR, RevPAR, with a per-property breakdown. Use for revenue, sales, occupancy or vacancy questions. Amounts are in the company's currency (currencyCode). The totals and reservationCount follow the company's own summary: a property with includedInTotals false is one the company keeps out of its totals, so it is listed but not added in. Quote the totals as returned and, if such a property exists, mention that it is not included.",
    input_schema: {
      additionalProperties: false,
      properties: {
        month: { description: "Target month as YYYY-MM. Defaults to the current month. Ignored when period is next_30_days.", type: "string" },
        period: { description: "month (default) or next_30_days.", enum: ["month", "next_30_days"], type: "string" },
      },
      type: "object",
    },
    name: "sales_summary",
    action: "src/lib/ops-sales-summary-server.ts#getOpsSalesSummary",
    capability: ["ops_admin.access"],
    guard: "loader",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.sales_summary,
    secretOutput: false,
  },
  {
    description:
      "Find reservations by guest name, booking number, or channel reference. Returns up to 10 matches with stay dates, property, room and channel, plus the total match count. Use before reservation_detail when the person names a guest or a booking number.",
    input_schema: {
      additionalProperties: false,
      properties: { query: { description: "Guest name or booking number, as the person wrote it.", type: "string" } },
      required: ["query"],
      type: "object",
    },
    name: "find_reservations",
    action: "src/actions/ops-calendar-search.ts#searchOpsReservations",
    capability: ["ops_calendar.view", "ops_admin.access"],
    guard: "in-action",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.find_reservations,
    secretOutput: false,
  },
  {
    description:
      "Details of one reservation: status, stay dates, property, room, channel, guest counts, and (when the person may see money) price and commission. Omit reservationId when the person says 'this reservation' — the reservation on their current screen is used.",
    input_schema: {
      additionalProperties: false,
      properties: { reservationId: { description: "Reservation id from find_reservations.", type: "string" } },
      type: "object",
    },
    name: "reservation_detail",
    action: "src/actions/ops-calendar.ts#loadReservationDetail",
    capability: ["ops_calendar.view", "ops_admin.access"],
    guard: "in-action",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.reservation_detail,
    secretOutput: false,
  },
  {
    description: "Cleaning progress for one day: how many rooms are not started, in progress, done or cancelled, in total and per property. Defaults to today.",
    input_schema: {
      additionalProperties: false,
      properties: { date: { description: "Day as YYYY-MM-DD. Defaults to today.", type: "string" } },
      type: "object",
    },
    name: "cleaning_status",
    action: "src/lib/admin-cleaning.ts#getAdminCleaningToday",
    capability: ["cleaning.read_all"],
    guard: "loader",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.cleaning_status,
    secretOutput: false,
  },
  {
    description: "How many guest conversations handed over to staff are still open: unclaimed, claimed by this person, claimed by others, and how many are overdue.",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "open_handoffs",
    action: "src/lib/ai-handoffs/server.ts#loadHandoffQueue",
    capability: ["guest_messages.view", "guest_messages.reply"],
    capabilityMode: "all",
    guard: "loader",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.open_handoffs,
    secretOutput: false,
  },
];

/** 핵심 묶음은 고르지 않는다(늘 실린다) — 낱말은 등록부 검사(세 언어 모두)에 맞춰 두는 것이다. */
export const YURA_CORE_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  key: "core",
  keywords: {
    en: ["arrival", "departure", "check-in", "check-out", "reservation", "booking", "sales", "revenue", "occupancy", "cleaning", "handoff"],
    ja: ["チェックイン", "チェックアウト", "予約", "売上", "稼働率", "清掃", "引き継ぎ"],
    ko: ["입실", "퇴실", "체크인", "체크아웃", "예약", "매출", "가동률", "청소", "넘긴 일"],
  },
  summary: "Today's arrivals and departures, reservation lookup, sales and occupancy summary, cleaning progress, open handoffs.",
  surfaces: ["admin", "mobile"],
  tools: CORE_TOOLS,
};
