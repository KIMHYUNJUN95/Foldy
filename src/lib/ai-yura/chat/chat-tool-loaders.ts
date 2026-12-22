/**
 * 「유라에게 묻기」 읽기 도구의 실제 읽기(문서 51b §5-3). 전부 **이미 화면이 쓰는 서버 함수**의 얇은 포장이다 —
 * 새 쿼리를 만들지 않으므로 화면과 숫자가 같고, 회사 · 권한 검사도 그 함수의 것을 그대로 탄다.
 * 여기서 하는 일은 하나: 모델에 넘길 **칸을 줄이는 것**(연락처 · 주소 · 메모 · 손님 요청은 넘기지 않는다).
 * 권한 판정은 `chat-tools.ts` 가 읽기 전에 먼저 한다.
 */

import "server-only";

import { searchOpsReservations } from "@/actions/ops-calendar-search";
import { loadReservationDetail } from "@/actions/ops-calendar";
import { getAdminCleaningToday } from "@/lib/admin-cleaning";
import { loadHandoffQueue } from "@/lib/ai-handoffs/server";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { getHomeCheckInOutCounts } from "@/lib/home";
import { combineSalesSummary, defaultSalesExcluded } from "@/lib/ops-sales-summary";
import { getOpsSalesSummary } from "@/lib/ops-sales-summary-server";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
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
};
