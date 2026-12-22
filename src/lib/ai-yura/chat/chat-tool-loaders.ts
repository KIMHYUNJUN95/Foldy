/**
 * 「유라에게 묻기」 읽기 도구의 실제 읽기(문서 51b §5-3). 전부 **이미 화면이 쓰는 서버 함수**의 얇은 포장이다 —
 * 새 쿼리를 만들지 않으므로 화면과 숫자가 같고, 회사 · 권한 검사도 그 함수의 것을 그대로 탄다.
 * 여기서 하는 일은 하나: 모델에 넘길 **칸을 줄이는 것**(연락처 · 주소 · 메모 · 손님 요청은 넘기지 않는다).
 * 권한 판정은 `chat-tools.ts` 가 읽기 전에 먼저 한다.
 */

import "server-only";

import { loadOpsReservationPlacement, searchOpsReservations } from "@/actions/ops-calendar-search";
import { loadOpsChangeHistory, loadReservationDetail, loadReservationMoveTargets, loadRoomAvailability } from "@/actions/ops-calendar";
import { loadRoomOtaLinks } from "@/actions/ops-ota-links";
import { shiftMonthKey } from "@/components/admin/shared/admin-month-key";
import { getAdminCalendarDashboardData, toJstDateString } from "@/lib/admin-calendar-dashboard";
import { getAdminCleaningToday } from "@/lib/admin-cleaning";
import { loadHandoffQueue } from "@/lib/ai-handoffs/server";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { getHomeCheckInOutCounts } from "@/lib/home";
import { isPendingBarKind } from "@/components/admin/ops/ops-bar-kind";
import { getOpsCalendarData, getOpsRecentBookings, getOpsRoomLines, opsCalendarWindow, type OpsRecentBooking } from "@/lib/ops-calendar";
import { getOpsCountriesData, resolveCountriesFilters } from "@/lib/ops-countries-server";
import { stayNights } from "@/lib/ops-manual-booking";
import { resolveRecentRange, tokyoMs, tokyoParts } from "@/lib/ops-recent-bookings-range";
import { addDays, lastDayOfMonth, normalizeRange, previousYearRange } from "@/lib/ops-revenue";
import { getOpsRevenueCompareData, getOpsRevenueData, type OpsRevenueComparePeriod } from "@/lib/ops-revenue-server";
import { combineSalesSummary, defaultSalesExcluded } from "@/lib/ops-sales-summary";
import { getOpsSalesSummary } from "@/lib/ops-sales-summary-server";
import { URGENT_VACANT_DAYS } from "@/lib/ops-urgent-vacant";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { moveTargetsCall } from "../tools/sales-calendar-args";
import { AVAILABILITY_NIGHTS_MAX, MOVE_TARGETS_MAX, RECENT_OUTSIDE_STAY_DAYS } from "../tools/sales-calendar-bundle";
import { salesVacancyFromRows } from "../tools/sales-vacancy";
import type { YuraSalesMetrics, YuraToolLoaders } from "./chat-tools";

function pickMetrics(m: YuraSalesMetrics): YuraSalesMetrics {
  return {
    adr: m.adr,
    availableNights: m.availableNights,
    commission: m.commission,
    net: m.net,
    occupancyPct: m.occupancyPct,
    occupiedNights: m.occupiedNights,
    revenue: m.revenue,
    revpar: m.revpar,
    roomCount: m.roomCount,
  };
}

/**
 * 시각 → 화면이 보여 주는 시간대의 현지 시각 + 시차(날짜T시:분±시차).
 * 화면(최근 예약 · 변경 이력)의 시간 도우미로만 만든다 — 시간대 값을 여기에 따로 적지 않는다(도우미가 바뀌면 같이 바뀐다).
 */
export function screenLocalTime(at: string | number): string {
  const ms = typeof at === "number" ? at : Date.parse(at);
  const { date, time } = tokyoParts(ms);
  const offsetMinutes = Math.round((Date.parse(`${date}T${time}:00Z`) - tokyoMs(date, time)) / 60_000);
  const two = (value: number) => String(Math.floor(value)).padStart(2, "0");
  return `${date}T${time}${offsetMinutes < 0 ? "-" : "+"}${two(Math.abs(offsetMinutes) / 60)}:${two(Math.abs(offsetMinutes) % 60)}`;
}

/** 손님 이름까지만(예약 찾기와 같은 수준) — 연락처 · 메모 · 줄 키는 넘기지 않는다. */
function pickRecentBooking(booking: OpsRecentBooking) {
  return {
    amount: booking.amount,
    bookedAt: screenLocalTime(booking.bookedAt),
    channel: booking.channel ?? null,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    guestName: booking.guestName,
    id: booking.reservationId,
    priceWin: booking.priceWin,
    propertyName: booking.propertyName,
    roomLabel: booking.roomLabel,
  };
}

export const yuraToolLoaders: YuraToolLoaders = {
  async todayCounts(session) {
    const result = await getHomeCheckInOutCounts(session);
    if (result.status !== "ok") return null;
    return { checkIns: result.data.checkIns, checkOuts: result.data.checkOuts, date: getCleaningOperatingDateKey() };
  },

  async salesSummary(session, filters) {
    const input =
      filters.mode === "monthly"
        ? { mode: "monthly" as const, month: filters.month, properties: [], start: `${filters.month}-01` }
        : { mode: "rolling" as const, month: filters.start.slice(0, 7), properties: [], start: filters.start };
    const [summary, locale] = await Promise.all([
      getOpsSalesSummary(session, input),
      readOrgLocale(getSupabaseServiceClient(), session.organization.id),
    ]);
    // 화면(매출 요약)과 같은 합계 — 회사가 「합계에서 빼기」로 둔 건물은 기본으로 빼고 건물별 몫을 다시 더한다
    // (`defaultSalesExcluded` · `combineSalesSummary`, 화면이 쓰는 그 함수). 뺀 건물은 건물 줄에 남고 표시만 붙는다.
    // 화면에서 사람이 체크로 바꾼 것은 그 기기에만 남는 값이라 여기서는 회사 기본만 따른다.
    const excluded = new Set(defaultSalesExcluded(summary.byProperty.map((row) => row.propertyName), summary.salesTotalExcluded ?? []));
    const combined = excluded.size === 0 ? summary : combineSalesSummary(summary, (name) => !excluded.has(name));
    return {
      byProperty: summary.byProperty.map((row) => ({
        adr: row.adr,
        availableNights: row.availableNights,
        includedInTotals: !excluded.has(row.propertyName),
        occupancyPct: row.occupancyPct,
        occupiedNights: row.occupiedNights,
        propertyName: row.propertyName,
        revenue: row.revenue,
      })),
      currencyCode: locale.currencyCode,
      days: summary.days,
      endExclusive: summary.endExclusive,
      reservationCount: combined.reservationCount,
      start: summary.start,
      totals: pickMetrics(combined.totals),
    };
  },

  async searchReservations(query) {
    const result = await searchOpsReservations(query);
    if (!result.ok) return { error: result.error === "forbidden" ? "forbidden" : "failed", ok: false };
    return {
      ok: true,
      results: result.results.map((hit) => ({
        channel: hit.bar.channel ?? null,
        checkIn: hit.bar.checkIn,
        checkOut: hit.bar.checkOut,
        guestName: hit.bar.guestName,
        id: hit.bar.id,
        isCancelled: hit.bar.isCancelled,
        propertyName: hit.propertyName,
        roomLabel: hit.roomLabel,
      })),
    };
  },

  async reservationDetail(reservationId) {
    const result = await loadReservationDetail(reservationId);
    if (!result.ok) return { error: result.error, ok: false };
    const d = result.detail;
    return {
      detail: {
        channelName: d.channelName,
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        commission: d.commission,
        guestName: d.guestName,
        id: d.id,
        numAdult: d.numAdult,
        numChild: d.numChild,
        price: d.price,
        propertyName: d.propertyName,
        roomLabel: d.roomLabel,
        status: d.status,
      },
      ok: true,
    };
  },

  async cleaningDay(session, date) {
    const data = await getAdminCleaningToday(session, date);
    // 한 곳이라도 못 읽었으면 건수를 만들지 않는다(화면도 「-」로 보인다).
    if (data.loadError) return null;
    return { date, tasks: data.tasks.map((task) => ({ building: task.buildingRaw, status: task.status })) };
  },

  async handoffCounts(session) {
    const queue = await loadHandoffQueue(getSupabaseServiceClient(), { organizationId: session.organization.id, userId: session.user.id });
    const { mine, others, overdue, unclaimed } = queue.counts;
    return { mine, others, overdue, unclaimed };
  },

  async vacantRooms(session) {
    // 예약 캘린더(PC)가 읽는 그 함수. 건물을 고르지 않고 읽어 방 · 예약 · 차단 전체를 받는다(건물은 도구가 거른다).
    const data = await getAdminCalendarDashboardData(session, {});
    // 방 목록이나 차단을 못 읽었으면 「빈 회사」 · 「막힌 방 없음」으로 보인다 — 숫자를 만들지 않는다.
    if (data.roomsLoadFailed || data.blocksLoadFailed) return null;
    return {
      blocks: data.roomBlocks.map((block) => ({ endDate: block.endDate, roomKey: block.roomKey, startDate: block.startDate })),
      endExclusive: data.operationalWindow.endExclusive,
      from: data.operationalWindow.start,
      rooms: data.roomRows.map((room) => ({ key: room.key, propertyName: room.propertyName, roomLabel: room.displayRoomLabel })),
      // 화면과 같은 거르기(취소 · 노쇼 빼기). 손님 이름 · 전화번호 · 인원은 여기서 버린다.
      stays: data.reservations
        .filter((reservation) => reservation.status !== "cancelled" && reservation.status !== "no_show")
        .map((reservation) => ({ checkInDate: reservation.checkInDate, checkOutDate: reservation.checkOutDate, roomKey: reservation.roomKey })),
      today: data.today,
    };
  },

  async vacantGaps(session) {
    // 판매 캘린더가 읽는 그 함수 — 30일 보기를 화면의 오늘부터 연다(화면 기본은 어제부터라 끝이 하루 짧다).
    // 근거 링크가 같은 시작일을 넘기므로 링크로 연 화면과 숫자가 같다.
    const [data, locale] = await Promise.all([
      getOpsCalendarData(session, { mode: "rolling", start: toJstDateString(new Date()) }),
      readOrgLocale(getSupabaseServiceClient(), session.organization.id),
    ]);
    if (data.roomsLoadFailed || data.readFailed.length > 0) return null;
    const dates = data.days.map((day) => day.date);
    const { gaps, roomsWithoutRates, urgent } = salesVacancyFromRows({
      dates,
      rows: data.rows,
      today: data.today,
      urgentVacantExcluded: data.urgentVacantExcluded,
    });
    return {
      currencyCode: locale.currencyCode,
      gaps: gaps.map((gap) => ({
        averagePrice: gap.averagePrice,
        checkOut: gap.checkOut,
        minStay: gap.minStay,
        nights: gap.nights,
        openEnded: gap.openEnded,
        roomKey: gap.roomKey,
        start: gap.start,
      })),
      lastNight: dates[dates.length - 1] ?? data.window.start,
      // 손님 이름이 든 예약 막대(`rows[].bars` · `stays`)는 넘기지 않는다 — 방 이름만.
      rooms: data.rows.map((row) => ({ key: row.room.key, propertyName: row.room.propertyName, roomLabel: row.room.displayRoomLabel })),
      roomsWithoutRates,
      start: data.window.start,
      today: data.today,
      urgent: urgent.map((cell) => ({ date: cell.date, roomKey: cell.roomKey })),
      urgentDays: URGENT_VACANT_DAYS,
      urgentExcluded: data.urgentVacantExcluded,
    };
  },

  async opsRooms(session) {
    // 판매 캘린더의 방 줄만 — 화면이 액션에 넘기는 줄 키 · 유닛과 같다(예약 · 요금 · 차단은 읽지 않는다).
    const lines = await getOpsRoomLines(session);
    if (!lines) return null;
    return {
      rooms: lines.map((line) => ({ key: line.key, propertyName: line.propertyName, roomIds: line.roomIds, roomLabel: line.displayRoomLabel })),
      today: toJstDateString(new Date()),
    };
  },

  async roomAvailability(args) {
    const result = await loadRoomAvailability(args);
    if (!result.ok) return { error: result.error === "read_failed" ? "failed" : result.error, ok: false };
    return { booked: result.booked, ok: true, unsellable: result.unsellable };
  },

  async moveTargets(session, args) {
    const placed = await loadOpsReservationPlacement(args.reservationId);
    if (!placed.ok) return { error: placed.error, ok: false };
    const { bar, propertyName, roomLabel } = placed.placement;
    const lines = await getOpsRoomLines(session);
    if (!lines) return { error: "failed", ok: false };
    const call = moveTargetsCall({ arrival: args.arrival ?? bar.checkIn, bar, propertyName, serverRooms: lines });
    const asked = {
      arrival: call.args.arrival,
      datesChanged: call.datesChanged,
      departure: call.args.departure,
      ok: true as const,
      reservation: { checkIn: bar.checkIn, checkOut: bar.checkOut, id: bar.id, isCancelled: bar.isCancelled, propertyName, roomLabel },
    };
    // 화면은 취소 · 문의/예약 요청 예약에 옮기기를 내지 않는다(예약 패널의 버튼 조건).
    if (bar.isCancelled) return { ...asked, blocked: "cancelled" };
    if (isPendingBarKind(bar.kind)) return { ...asked, blocked: "inquiry_or_request" };
    // 끝난 숙박은 옮길 밤이 없다(화면의 `past_stay`). 지난 밤은 세지 않으므로 그대로 물으면 전부 「빈 방」으로 나온다.
    if (call.args.departure <= toJstDateString(new Date())) return { ...asked, blocked: "stay_ended" };
    // 액션이 받는 크기를 넘으면 `bad_range` 가 온다 — 고칠 입력이 없는 경우라 따로 알린다.
    if (stayNights(call.args.arrival, call.args.departure).length > AVAILABILITY_NIGHTS_MAX) return { ...asked, blocked: "stay_too_long" };
    if (call.args.rows.length > MOVE_TARGETS_MAX) return { ...asked, blocked: "too_many_rooms", roomsTotal: call.args.rows.length };
    const result = await loadReservationMoveTargets(call.args);
    if (!result.ok) return { error: result.error === "forbidden" ? "forbidden" : "failed", ok: false };
    const labelOf = new Map(call.rooms.map((room) => [room.roomKey, room.label]));
    return {
      ...asked,
      // 줄 키 · 유닛은 버리고 이름만 넘긴다.
      targets: result.targets.map((target) => ({ clashGuest: target.clashGuest, propertyName, roomLabel: labelOf.get(target.roomKey) ?? "", state: target.state })),
    };
  },

  async changeHistory() {
    const result = await loadOpsChangeHistory({});
    if (!result.ok) return { error: result.error, ok: false };
    return {
      // 칸 하나하나(`cells` — 최대 400줄)는 넘기지 않는다. 묶음의 합계만.
      groups: result.groups.map((group) => ({
        at: screenLocalTime(group.at),
        by: group.by,
        cellCount: group.cellCount,
        dateFrom: group.dateFrom,
        dateTo: group.dateTo,
        fields: group.fields.map((field) => ({ cells: field.cells, field: field.field, from: field.from, to: field.to })),
        rooms: group.rooms,
        source: group.source,
      })),
      hasOlder: result.nextBefore !== null,
      ok: true,
      truncated: result.truncated,
      windowFrom: screenLocalTime(result.windowFrom),
    };
  },

  async recentBookings(session, args) {
    // 화면(판매 캘린더 「최근 예약」)과 같은 범위: 보고 있는 창에 숙박이 걸친 예약 × 고른 건물.
    // 창은 30일 보기를 화면의 오늘부터 연 것 또는 한 달 — 근거 링크가 같은 창을 연다.
    const today = toJstDateString(new Date());
    const window = opsCalendarWindow(args.window.mode === "monthly" ? { mode: "monthly", month: args.window.month, start: today } : { mode: "rolling", month: today.slice(0, 7), start: today });
    const end = addDays(window.endExclusive, -1);
    // 직접 고른 날짜는 화면 패널과 같은 변환(시작일 0시 ~ 끝날 24시). 못 쓰는 범위면 화면처럼 기본(48시간)으로 돌아간다.
    const range = resolveRecentRange(
      Date.now(),
      args.booked ? { from: new Date(tokyoMs(args.booked.from)).toISOString(), to: new Date(tokyoMs(args.booked.to) + 86_400_000).toISOString() } : {},
    );
    // 화면 목록에는 창에 숙박이 걸친 예약만 있다 — 같은 시간대에 들어온 「창 밖 숙박」은 같은 본체를 넓은 숙박 기간으로
    // 한 번 더 불러 따로 알린다(판정은 본체 그대로). 이 읽기가 실패해도 화면과 같은 목록은 돌려준다.
    // 시작은 물어본 예약 시각 기간의 시작 날짜 — 그 사이에 들어와 이미 끝난 숙박(오늘 체크아웃 등)도 잡힌다. 오늘보다 늦지 않게.
    const bookedFromDate = tokyoParts(range.fromMs).date;
    const wideStart = bookedFromDate < today ? bookedFromDate : today;
    const wideEnd = addDays(today, RECENT_OUTSIDE_STAY_DAYS - 1);
    const [bookings, wide, locale] = await Promise.all([
      getOpsRecentBookings(session, { end, fromMs: range.fromMs, properties: args.properties, start: window.start, toMs: range.toMs }),
      // 가격 개입 표시는 창 밖 예약에 싣지 않는다 — 1년치 계산을 돌리고 버리지 않게 건너뛴다.
      getOpsRecentBookings(session, { end: wideEnd, fromMs: range.fromMs, properties: args.properties, skipPriceWins: true, start: wideStart, toMs: range.toMs }).catch((error) => {
        console.error("[yura-chat] recent bookings outside-window read failed", error instanceof Error ? error.message : "unknown");
        return null;
      }),
      readOrgLocale(getSupabaseServiceClient(), session.organization.id),
    ]);
    const onScreen = new Set(bookings.map((booking) => booking.reservationId));
    return {
      bookedFrom: screenLocalTime(range.fromMs),
      bookedTo: screenLocalTime(range.toMs),
      bookings: bookings.map(pickRecentBooking),
      currencyCode: locale.currencyCode,
      isDefault: range.isDefault,
      outsideStayWindow: wide
        ? {
            // 가격 개입 표시는 화면의 창 기준 값이라 창 밖 예약에는 싣지 않는다.
            bookings: wide.filter((booking) => !onScreen.has(booking.reservationId)).map((booking) => ({ ...pickRecentBooking(booking), priceWin: null })),
            checkedLastNight: wideEnd,
            checkedStart: wideStart,
          }
        : null,
      stayLastNight: end,
      stayStart: window.start,
    };
  },

  async roomOtaLinks(roomKey) {
    const result = await loadRoomOtaLinks({ roomKey });
    if (!result.ok) return { error: result.error === "load_failed" ? "failed" : result.error, ok: false };
    // 관리 화면(호스트) 주소는 버린다 — 손님용 주소와 「관리 화면 주소가 있는지」만.
    const pick = (link: { guestUrl: string | null; hostUrl: string | null } | null) => (link ? { guestUrl: link.guestUrl, hasHostUrl: Boolean(link.hostUrl) } : null);
    return { airbnb: pick(result.links.airbnb), booking: pick(result.links.booking), ok: true };
  },

  async revenueMonth(session, args) {
    // 모바일 매출 · 가동률 화면과 같은 인자(월 모드 · 화면의 오늘). PC 는 같은 함수에 달을 `?ym=` 로 넘긴다.
    const today = toJstDateString(new Date());
    const range = normalizeRange("month", { ym: args.month }, today);
    const [data, locale] = await Promise.all([
      getOpsRevenueData(session, { forward: args.forward, mode: "month", range }),
      readOrgLocale(getSupabaseServiceClient(), session.organization.id),
    ]);
    return { currencyCode: locale.currencyCode, data };
  },

  async revenueCompare(session, args) {
    // 매출 비교 화면의 기본값 그대로: A = 지난달, B = A 의 전년 같은 기간.
    const today = toJstDateString(new Date());
    const lastMonth = shiftMonthKey(today.slice(0, 7), -1);
    const period = (wanted: typeof args.a): OpsRevenueComparePeriod | null =>
      wanted ? { mode: wanted.mode, range: normalizeRange(wanted.mode, { from: wanted.from, to: wanted.to, ym: wanted.from.slice(0, 7) }, today) } : null;
    const a = period(args.a) ?? { mode: "month", range: { from: `${lastMonth}-01`, to: lastDayOfMonth(lastMonth) } };
    const b = period(args.b) ?? { mode: a.mode, range: previousYearRange(a.range) };
    const [data, locale] = await Promise.all([getOpsRevenueCompareData(session, { a, b }), readOrgLocale(getSupabaseServiceClient(), session.organization.id)]);
    return { currencyCode: locale.currencyCode, data };
  },

  async countries(session, params) {
    // 화면(PC · 모바일)이 주소 값을 푸는 그 함수 — 기본 기간(최근 12개월) · 회사 시간대의 오늘이 같다.
    const filters = await resolveCountriesFilters(session, params);
    return getOpsCountriesData(session, filters);
  },
};
