/**
 * 「유라에게 묻기」 읽기 도구의 실제 읽기(문서 51b §5-3). 전부 **이미 화면이 쓰는 서버 함수**의 얇은 포장이다 —
 * 새 쿼리를 만들지 않으므로 화면과 숫자가 같고, 회사 · 권한 검사도 그 함수의 것을 그대로 탄다.
 * 여기서 하는 일은 하나: 모델에 넘길 **칸을 줄이는 것**(연락처 · 주소 · 메모 · 손님 요청은 넘기지 않는다).
 * 권한 판정은 `chat-tools.ts` 가 읽기 전에 먼저 한다.
 */

import "server-only";

import { loadOpsReservationPlacement, searchOpsReservations } from "@/actions/ops-calendar-search";
import { loadOpenCountsForMonth, loadPersonShiftForPanel, previewMonthSuggestions } from "@/app/admin/cleaning-assign/actions";
import { loadOpsChangeHistory, loadReservationDetail, loadReservationMoveTargets, loadRoomAvailability } from "@/actions/ops-calendar";
import { loadRoomOtaLinks } from "@/actions/ops-ota-links";
import { shiftMonthKey } from "@/components/admin/shared/admin-month-key";
import { getAdminCalendarDashboardData, toJstDateString } from "@/lib/admin-calendar-dashboard";
import { getAdminCleaningHistory, getAdminCleaningToday } from "@/lib/admin-cleaning";
import { defaultRangeTokyo, getAdminLinenReturns } from "@/lib/admin-linen-returns";
import { loadHandoffQueue } from "@/lib/ai-handoffs/server";
import { getCleaningOperatingDateKey, getOrgCleaningSessionsFiltered } from "@/lib/cleaning";
import { loadDayBoard, loadFieldMembers, loadMyShift } from "@/lib/cleaning-assign/data";
import { consoleWhoIds } from "@/lib/cleaning-assign/room-rules";
import { countedCleaningMinutes, historyRowDuration } from "@/lib/cleaning-record-duration";
import { isClosedRecord } from "@/lib/cleaning-record-rules";
import { getHomeCheckInOutCounts } from "@/lib/home";
import { getLinenLedgerRecordsByRange } from "@/lib/linen-returns";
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
import { resolveRequestCatalogLocation } from "@/lib/request-location";
import { getDisplayRoomLabel } from "@/lib/room-label-normalization";
import { getActiveRoomCatalogOrThrow } from "@/lib/rooms";
import type { AppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { monthBounds } from "../tools/cleaning-args";
import { matchProperty } from "../tools/core-bundle";
import { moveTargetsCall } from "../tools/sales-calendar-args";
import { AVAILABILITY_NIGHTS_MAX, MOVE_TARGETS_MAX, RECENT_OUTSIDE_STAY_DAYS } from "../tools/sales-calendar-bundle";
import { salesVacancyFromRows } from "../tools/sales-vacancy";
import type { YuraCleaningRoom } from "../tools/types";
import type { YuraSalesMetrics, YuraToolLoaders } from "./chat-tools";
import { attendanceAdminLoaders } from "./attendance-admin-loaders";
import { sameCompany } from "./company-guard";
import { guestMessageLoaders } from "./guest-messages-loaders";
import { knowledgeLoaders } from "./knowledge-loaders";
import { myWorkLoaders } from "./my-work-loaders";
import { newsLoaders } from "./news-loaders";
import { activityLogLoaders } from "./activity-log-loaders";
import { buildingGuideLoaders } from "./building-guide-loaders";
import { checkinLoaders } from "./checkin-loaders";
import { aiStatusLoaders } from "./ai-status-loaders";
import { connectionsLoaders } from "./connections-loaders";
import { payrollLoaders } from "./payroll-loaders";
import { peopleAdminLoaders } from "./people-admin-loaders";
import { suggestionsLoaders } from "./suggestions-loaders";
import { tasksLoaders } from "./tasks-loaders";
import { requestsLoaders } from "./requests-loaders";
import { screenLocalTime } from "./screen-time";

export { screenLocalTime };

/**
 * 객실 정비 화면(PC)의 하루를 방마다 — `cleaning_rooms` 도구의 본체.
 * 읽는 함수는 핵심 `cleaning_status` 와 같은 `getAdminCleaningToday` 다(등록부는 본체 하나에 도구 하나라 이름을 따로 둔다).
 */
export async function cleaningRooms(session: AppSession, date: string): Promise<{ date: string; operatingToday: string; rooms: YuraCleaningRoom[] } | null> {
  const data = await cleaningTodayOrThrow(session, date);
  if (data.loadError) return null;
  // 화면의 담당 이름표(`staffLabelOf` — 이 목록에 없는 사람은 화면도 이름을 못 그린다).
  const nameOf = new Map(data.staff.map((person) => [person.id, person.name]));
  return {
    date,
    // 화면이 「오늘」로 쓰는 날 — 모바일 청소 화면의 링크가 이것과 비교한다.
    operatingToday: getCleaningOperatingDateKey(),
    // 손님 이름 · 인원 · 메모 · 신고 연결은 넘기지 않는다.
    rooms: data.tasks.map((task) => {
      // 담당 칸의 사람 = 화면과 같은 식(기록한 사람 + 사람별 기록 + 배정된 사람). 기록이 있는 사람과 배정만 된 사람을 가른다.
      const who = consoleWhoIds(task);
      const recorded = new Set([task.staffId, ...task.workers.map((work) => work.staffId)]);
      return {
        closed: task.closed,
        end: task.end,
        hasArrivalToday: task.hasArrivalToday,
        partial: task.partial,
        people: who.flatMap((id) => (nameOf.has(id) ? [{ name: nameOf.get(id)!, role: recorded.has(id) ? ("recorded" as const) : ("assignedOnly" as const) }] : [])),
        peopleUnnamed: who.filter((id) => !nameOf.has(id)).length,
        property: task.buildingRaw,
        proxy: task.proxy,
        room: task.room,
        start: task.start,
        // 화면 카드와 같은 방 기준 상태(`roomStatusOf`).
        status: task.partial ? "progress" : task.status,
        type: task.type,
      };
    }),
  };
}

/**
 * 이 회사의 방 목록 — 화면의 `getActiveRoomCatalogServer` 와 같은 클라이언트 · 같은 판정이되 **읽기 오류는 던진다**(→ `failed`).
 * 방이 없는 새 회사는 빈 배열. 화면 쪽 포장은 둘 다 「없음」으로 돌려줘서 실패를 가를 수 없다.
 */
async function roomCatalogOrThrow(session: AppSession) {
  return getActiveRoomCatalogOrThrow(session.organization.id, await getSupabaseServerClient());
}

/**
 * 객실 정비 화면의 하루. 본체는 방 목록 읽기 실패를 삼켜(`loadError` 도 안 켠다) 건물 풀이가 조용히 틀어진다 —
 * 던지는 판을 같이 읽어 실패를 가른다(던짐 → `failed`). 본체가 방 목록을 받지 않아 방 목록은 두 번 읽힌다.
 */
async function cleaningTodayOrThrow(session: AppSession, date: string) {
  const [data] = await Promise.all([getAdminCleaningToday(session, date), roomCatalogOrThrow(session)]);
  return data;
}

/** 전체 보기가 없는 사람은 본인 기록만 — RLS 에만 기대지 않고 읽을 때부터 본인 id 로 좁힌다. */
const ownRecordsOnly = (session: AppSession) => ((session.capabilities as readonly string[]).includes("cleaning.read_all") ? undefined : session.user.id);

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

/** 리넨 등록 시각 — 대시보드 리넨 표(`tokyoStamp`)와 같은 꼴 「날짜 시:분」. */
function linenStamp(at: string): string {
  const { date, time } = tokyoParts(Date.parse(at));
  return `${date} ${time}`;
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
    const data = await cleaningTodayOrThrow(session, date);
    // 한 곳이라도 못 읽었으면 건수를 만들지 않는다(화면도 「-」로 보인다).
    if (data.loadError) return null;
    // 방 기준 상태 — 화면의 카드 · 숫자(`roomStatusOf`)처럼 일부만 끝낸 2인 방은 「진행 중」으로 센다.
    return { date, tasks: data.tasks.map((task) => ({ building: task.buildingRaw, status: task.partial ? "progress" : task.status })) };
  },

  cleaningRooms,

  async cleaningRecords(session, { from, surface, to }) {
    if (surface === "admin") {
      // PC 기록 표가 읽는 본체(`fetchAdminCleaningHistory` 의 본체) — 기간만. 방 목록은 본체가 실패를 삼키므로 여기서 읽어 넘긴다.
      const staffUserId = ownRecordsOnly(session);
      const items = await getAdminCleaningHistory(session, { endDate: to, startDate: from, ...(staffUserId ? { staffUserId } : {}) }, await roomCatalogOrThrow(session));
      return items.map((item) => ({
        closed: item.closed,
        date: item.date,
        // 화면 표의 소요 시간 규칙 — 완료한 기록만(취소 · 진행 중 · 처리 끝 · 0분은 비운다).
        minutes: countedCleaningMinutes(historyRowDuration(item)),
        property: item.buildingRaw,
        proxy: item.proxy,
        room: item.room,
        staffId: item.staffId,
        staffName: item.staffName,
        start: item.start || null,
        status: item.status,
        type: item.type,
      }));
    }
    // 모바일 청소 기록 화면과 같은 읽기 · 같은 방 풀이. 화면은 실패를 빈 목록으로 숨기지만 여기서는 던진다(→ failed).
    const rooms = await roomCatalogOrThrow(session);
    // 방이 없는 회사는 화면처럼 방 목록 없이 읽는다.
    const roomCatalog = rooms.length > 0 ? rooms : undefined;
    const sessions = await getOrgCleaningSessionsFiltered(session, { endDate: to, staffUserId: ownRecordsOnly(session), startDate: from }, roomCatalog);
    return sessions.map((row) => {
      const place = resolveRequestCatalogLocation(row.room_label, roomCatalog ?? [], {});
      const closed = isClosedRecord(row);
      return {
        closed,
        date: row.cleaning_date,
        // 화면과 같은 소요 시간 규칙 — 완료한 기록만(취소 · 진행 중 · 처리 끝 · 시각 모름은 비운다).
        minutes: countedCleaningMinutes({ closed, finished: row.status === "completed", seconds: row.duration_seconds }),
        property: place.buildingName,
        proxy: Boolean(row.completed_by_admin),
        room: place.buildingName && place.roomLabel !== place.buildingName ? getDisplayRoomLabel(place.buildingName, place.roomLabel) : place.roomLabel,
        staffId: row.staff_user_id,
        staffName: row.staff_name,
        start: row.started_at ? tokyoParts(Date.parse(row.started_at)).time : null,
        status: row.status === "in_progress" ? "progress" : row.status === "completed" ? "done" : "cancelled",
        type: row.task_label,
      };
    });
  },

  async myShift(session, month) {
    const today = getCleaningOperatingDateKey();
    // 모바일 「근무 일정」과 같은 인자 — 사람은 늘 세션의 본인이다.
    const shift = await loadMyShift(getSupabaseServiceClient(), session.organization.id, session.user.id, month, today);
    // 취소 사유 · 메모는 넘기지 않는다.
    const slim = (details: typeof shift.details) =>
      details.map((detail) => ({
        cancelRequested: detail.cancelRequested,
        cancelled: detail.cancelled,
        date: detail.date,
        rooms: detail.rooms.map((room) => ({ mates: room.mates, property: room.propertyName, room: room.roomLabel })),
        startMinutes: detail.startMinutes,
        state: detail.state,
      }));
    return {
      days: shift.days.map((day) => ({ cancelRequested: day.cancelRequested, date: day.date, rooms: day.rooms, state: day.state })),
      details: slim(shift.details),
      summary: shift.summary,
      today,
      upcoming: slim(shift.upcoming),
    };
  },

  async assignDay(session, date) {
    const board = await loadDayBoard(getSupabaseServiceClient(), session.organization.id, date, session.user.id);
    return {
      counts: board.counts,
      date: board.date,
      // 전화번호 · 메모 · 취소 사유 · 견습/우선/고정 설정은 넘기지 않는다.
      people: board.people.map((person) => ({
        applied: person.applied,
        cancelRequested: person.cancelRequested,
        cancelled: person.cancelled,
        load: person.load,
        name: person.name,
        notApplied: person.notApplied,
        rooms: person.rooms.length,
        startMinutes: person.startMinutes,
      })),
      // 손님 이름 · 수기 메모 · 미룬 사유 · 제안은 넘기지 않는다.
      rooms: board.rooms.map((room) => ({
        cancelled: room.cancelled,
        carryDays: room.carryDays,
        deferredUntil: room.deferredUntil,
        hasTurnover: room.hasTurnover,
        people: room.people.map((person) => person.name),
        property: room.propertyName,
        resolvedHold: room.resolvedHold,
        room: room.roomLabel,
        status: room.status,
      })),
    };
  },

  async assignOpenCounts(month) {
    // 달 전체가 지났으면 본체를 부르지 않는다 — 본체와 같은 운영일 함수로 가른다.
    if (monthBounds(month).to < getCleaningOperatingDateKey()) return { notCounted: true, ok: true, today: getCleaningOperatingDateKey() };
    const result = await loadOpenCountsForMonth({ ym: month });
    if (!result.ok) return { error: result.reason === "forbidden" ? "forbidden" : "failed", ok: false };
    return { counts: result.counts, ok: true, today: getCleaningOperatingDateKey() };
  },

  async assignSuggestPreview(month) {
    // 달 전체가 지났으면 달을 통째로 읽는 계산을 돌리지 않는다.
    if (monthBounds(month).to < getCleaningOperatingDateKey()) return { notCounted: true, ok: true, today: getCleaningOperatingDateKey() };
    // 계산만 한다 — 제안대로 넣는 것은 다른 액션이고 여기서는 부르지 않는다.
    const result = await previewMonthSuggestions({ ym: month });
    if (!result.ok) return { error: result.reason === "forbidden" ? "forbidden" : "failed", ok: false };
    const nameOf = new Map(result.board.people.map((person) => [person.userId, person.name]));
    return {
      leftTotal: result.leftTotal,
      ok: true,
      openTotal: result.openTotal,
      proposals: result.proposals.map((proposal) => ({ date: proposal.workDate, staffId: proposal.userId, staffName: nameOf.get(proposal.userId) ?? null })),
      shortDays: result.shortDays,
      today: getCleaningOperatingDateKey(),
    };
  },

  async fieldStaff(session) {
    const members = await loadFieldMembers(getSupabaseServiceClient(), session.organization.id);
    return members.map((member) => ({ name: member.name, staffId: member.userId }));
  },

  async personShift({ month, staffId }) {
    const result = await loadPersonShiftForPanel({ userId: staffId, ym: month });
    if (!result.ok) return { error: result.reason === "forbidden" ? "forbidden" : "failed", ok: false };
    const shift = result.data;
    return {
      days: shift.days.map((day) => ({ cancelRequested: day.cancelRequested, date: day.date, noRecord: day.noRecord, rooms: day.rooms, state: day.state })),
      // 전화번호 · 취소 사유 · 견습/우선 설정 · 누가 언제 넣었는지는 넘기지 않는다.
      details: shift.details.map((detail) => ({
        byAdmin: detail.byAdmin,
        cancelRequested: detail.cancelRequested,
        date: detail.date,
        noRecord: detail.noRecord,
        openRooms: detail.openRooms,
        rooms: detail.rooms.map((room) => ({
          mates: room.mates,
          property: room.propertyName,
          record: room.session
            ? {
                end: room.session.completedAt ? screenLocalTime(room.session.completedAt) : null,
                endUnknown: room.session.endUnknown,
                minutes: room.session.minutes,
                start: screenLocalTime(room.session.startedAt),
              }
            : null,
          room: room.roomLabel,
        })),
        startMinutes: detail.startMinutes,
        state: detail.state,
      })),
      name: shift.person.name,
      ok: true,
      startMinutes: shift.person.startMinutes,
      summary: shift.summary,
    };
  },

  async linenReturns(session, { from, property, surface, to }) {
    // 기간을 안 주면 화면 기본(이번 달 1일 ~ 말일).
    const range = from && to ? { from, to } : defaultRangeTokyo();
    if (surface === "admin") {
      const data = await getAdminLinenReturns(session, range.from, range.to, {});
      if (data.loadError) return null;
      const properties = [...new Set([...data.buildings.map((building) => building.name), ...data.records.map((record) => record.buildingName)])];
      const picked = property ? matchProperty(property, properties) : null;
      return {
        ...range,
        properties,
        property: picked,
        // 메모 · 사진 · 기록 id 는 넘기지 않는다.
        records: data.records
          .filter((record) => !property || record.buildingName === picked)
          .map((record) => ({
            lines: record.lines.map((line) => ({ name: line.name, quantity: line.quantity })),
            property: record.buildingName,
            registeredAt: record.registeredAt,
            registrantName: record.registrantName,
            totalQuantity: record.totalQuantity,
          })),
      };
    }
    // 모바일 장부는 건물 하나씩 — 화면처럼 회사 건물 목록에 있는 건물만 읽는다.
    // 건물 목록은 화면의 `getLinenBuildings` 와 같은 식이되, 방 목록 읽기 실패를 「건물 없음」으로 숨기지 않는다(던짐 → failed).
    const catalog = await roomCatalogOrThrow(session);
    const properties = Array.from(new Set(catalog.map((item) => item.propertyName))).sort((a, b) => a.localeCompare(b, "ko"));
    const picked = property ? matchProperty(property, properties) : null;
    if (!picked) return { ...range, properties, property: null, records: null };
    const records = await getLinenLedgerRecordsByRange(session, picked, range.from, range.to);
    return {
      ...range,
      properties,
      property: picked,
      records: records.map((record) => ({
        lines: record.lines.map((line) => ({ name: line.name, quantity: line.quantity })),
        property: record.buildingName,
        // 대시보드 표와 같은 꼴(「날짜 시:분」, 화면의 현지 시각).
        registeredAt: linenStamp(record.registeredAt),
        registrantName: record.registrantName,
        totalQuantity: record.totalQuantity,
      })),
    };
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

  // 손님 메시지 · 넘긴 일(Y5-4a) — `guest-messages-loaders.ts`.
  ...guestMessageLoaders,
  ...knowledgeLoaders,
  ...requestsLoaders,
  ...myWorkLoaders,
  ...newsLoaders,
  ...tasksLoaders,
  ...suggestionsLoaders,
  ...attendanceAdminLoaders,
  ...peopleAdminLoaders,
  ...payrollLoaders,
  ...connectionsLoaders,
  ...aiStatusLoaders,
  ...buildingGuideLoaders,
  ...activityLogLoaders,
  ...checkinLoaders,
  sameCompany,
};
