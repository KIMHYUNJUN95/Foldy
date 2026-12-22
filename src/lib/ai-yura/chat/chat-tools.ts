import { canReadAllCleaningSessions } from "@/lib/cleaning";
import { canAccessOpsAdmin, canViewOpsCalendar } from "@/lib/ops-admin";
import type { AppSession } from "@/lib/session";
import { isUuid, type YuraEvidenceRef, type YuraMessageContext } from "./chat-model";

/**
 * 「유라에게 묻기」 읽기 도구(Y2, 1단계) — 문서 51b §5-2.
 *
 * - 모델은 이 목록의 도구만 부른다. 도구는 **읽기만** 한다 — 쓰는 도구는 Y5(확인 카드) 전까지 없다.
 * - 권한은 여기서 **먼저** 본다(묻는 사람의 세션 권한). 없으면 읽지도 않고 `no_permission` 만 돌려준다 — 모델에게 데이터가 가지 않는다.
 * - 숫자는 이미 있는 서버 계산(`loaders`)을 그대로 쓴다. 여기서 업무 계산을 다시 만들지 않는다.
 * - 근거는 가리키는 값만: 묻는 쪽 화면(admin ↔ mobile)의 주소 + 조건. 두 쪽을 섞지 않는다.
 * - 이 파일은 순수하다(DB · 네트워크 없음) — 실제 읽기는 `chat-tool-loaders.ts` 가 넣어 준다.
 */

export type YuraSurface = "admin" | "mobile";

export type YuraToolContext = {
  session: AppSession;
  surface: YuraSurface;
  /** 질문할 때 보고 있던 화면 — 「이 예약」 풀이에만 쓴다. */
  context: YuraMessageContext | null;
  /** 회사 달력의 오늘(YYYY-MM-DD). */
  today: string;
};

export type YuraToolError = "no_permission" | "invalid_input" | "not_found" | "failed";
export type YuraToolResult = { ok: true; data: Record<string, unknown>; evidence: YuraEvidenceRef[] } | { ok: false; error: YuraToolError };

export type YuraSalesMetrics = {
  roomCount: number;
  revenue: number;
  commission: number;
  net: number;
  occupiedNights: number;
  availableNights: number;
  occupancyPct: number;
  adr: number;
  revpar: number;
};
export type YuraSalesSnapshot = {
  start: string;
  endExclusive: string;
  days: number;
  currencyCode: string;
  reservationCount: number;
  totals: YuraSalesMetrics;
  /** includedInTotals = false 인 건물은 회사가 합계에서 빼 둔 건물이다 — `totals` · `reservationCount` 에 들어 있지 않다. */
  byProperty: Array<{ propertyName: string; revenue: number; occupiedNights: number; availableNights: number; occupancyPct: number; adr: number; includedInTotals: boolean }>;
};
export type YuraReservationHit = {
  id: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  channel: string | null;
  isCancelled: boolean;
  propertyName: string;
  roomLabel: string;
};
export type YuraReservationDetail = {
  id: string;
  status: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  propertyName: string;
  roomLabel: string;
  channelName: string | null;
  numAdult: number | null;
  numChild: number | null;
  price: number | null;
  commission: number | null;
};
type Refusal<E extends string> = { ok: false; error: E };

/** 실제 읽기 — 모두 이미 있는 서버 함수의 얇은 포장이다. null · throw = 읽기 실패. */
export type YuraToolLoaders = {
  todayCounts(session: AppSession): Promise<{ date: string; checkIns: number; checkOuts: number } | null>;
  salesSummary(session: AppSession, filters: { mode: "monthly"; month: string } | { mode: "rolling"; start: string }): Promise<YuraSalesSnapshot | null>;
  searchReservations(query: string): Promise<{ ok: true; results: YuraReservationHit[] } | Refusal<"forbidden" | "failed">>;
  reservationDetail(reservationId: string): Promise<{ ok: true; detail: YuraReservationDetail } | Refusal<"forbidden" | "not_found" | "failed">>;
  cleaningDay(session: AppSession, date: string): Promise<{ date: string; tasks: Array<{ building: string; status: string }> } | null>;
  handoffCounts(session: AppSession): Promise<{ unclaimed: number; mine: number; others: number; overdue: number } | null>;
};

type ToolDefinition = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
};

/** 모델에게 보내는 도구 목록. 설명에 회사 이름 · 건물 이름 같은 고객 값을 넣지 않는다. */
export const YURA_TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    description: "Count of guest check-ins (arrivals) and check-outs (departures) for today, on the company's calendar. Use for questions like how many arrivals or departures there are today.",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "today_arrivals_departures",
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
  },
  {
    description: "Cleaning progress for one day: how many rooms are not started, in progress, done or cancelled, in total and per property. Defaults to today.",
    input_schema: {
      additionalProperties: false,
      properties: { date: { description: "Day as YYYY-MM-DD. Defaults to today.", type: "string" } },
      type: "object",
    },
    name: "cleaning_status",
  },
  {
    description: "How many guest conversations handed over to staff are still open: unclaimed, claimed by this person, claimed by others, and how many are overdue.",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "open_handoffs",
  },
];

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

type Handler = (input: Record<string, unknown>, ctx: YuraToolContext, loaders: YuraToolLoaders) => Promise<YuraToolResult>;

const HANDLERS: Record<string, Handler> = {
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
};

/** 도구 한 번 실행. 던지지 않는다 — 실패는 `failed`(원인은 기록에 이름만, 내용은 남기지 않는다). */
export async function runYuraTool(name: string, input: unknown, ctx: YuraToolContext, loaders: YuraToolLoaders): Promise<YuraToolResult> {
  const handler = Object.hasOwn(HANDLERS, name) ? HANDLERS[name] : undefined;
  if (!handler || !input || typeof input !== "object" || Array.isArray(input)) return refuse("invalid_input");
  try {
    return await handler(input as Record<string, unknown>, ctx, loaders);
  } catch (error) {
    console.error("[yura-chat] tool failed", name, error instanceof Error ? error.name : "unknown");
    return refuse("failed");
  }
}
