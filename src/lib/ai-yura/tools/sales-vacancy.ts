import { opsStayCellKeys } from "@/lib/ops-calendar-occupancy";
import { buildRowRateLookup, rowStays, type OpsGridRowData } from "@/lib/ops-calendar-rows";
import { selectionCellKey } from "@/lib/ops-calendar-selection";
import { opsUrgentVacantCells } from "@/lib/ops-urgent-vacant";
import { opsVacantGaps, sortOpsVacantGaps, type OpsVacantGap } from "@/lib/ops-vacant-gaps";

/**
 * 판매 캘린더의 「임박 빈방」 · 「빈 구간」을 **화면과 같은 식**으로 모은다(문서 51c §8-1 Y5-1). 순수하다.
 *
 * 판정 자체는 화면이 쓰는 함수(`opsUrgentVacantCells` · `opsVacantGaps`) 그대로다. 여기 있는 것은 그 함수에
 * 무엇을 넣는가뿐이고, 그 식은 격자(`ops-calendar-grid.tsx`) · 모바일(`mobile-ops-calendar.tsx`) 안에 있다 —
 * 화면 쪽 식이 바뀌면 `yura-chat/yura-vacancy.test.ts` 가 실패해서 여기도 같이 고치게 한다.
 */
export function salesVacancyFromRows(args: {
  rows: readonly OpsGridRowData[];
  /** 보는 기간의 날짜(오름차순). */
  dates: readonly string[];
  today: string;
  /** 「임박 빈방」에서 뺄 건물 — 회사 데이터. */
  urgentVacantExcluded: readonly string[];
}): { urgent: Array<{ roomKey: string; date: string }>; gaps: OpsVacantGap[]; roomsWithoutRates: string[] } {
  const { dates, rows, today } = args;
  const roomKeys = rows.map((row) => row.room.key);
  const rateAt = buildRowRateLookup(rows, dates);
  const soldCells = opsStayCellKeys(rowStays(rows), dates);
  // 차단은 양끝을 포함한다.
  const blockedCells = new Set<string>();
  for (const block of rows.flatMap((row) => row.blocks)) {
    for (const date of dates) {
      if (date >= block.startDate && date <= block.endDate) blockedCells.add(selectionCellKey(block.roomKey, date));
    }
  }
  const urgent = opsUrgentVacantCells({
    dates,
    excludedProperties: new Set(args.urgentVacantExcluded),
    hasPrice: (roomKey, date) => rateAt(roomKey, date)?.price != null,
    isBlocked: (roomKey, date) => blockedCells.has(selectionCellKey(roomKey, date)),
    isSold: (roomKey, date) => soldCells.has(selectionCellKey(roomKey, date)),
    roomKeys,
    today,
  });
  const gaps = opsVacantGaps({
    dates,
    isBlocked: (roomKey, date) => blockedCells.has(selectionCellKey(roomKey, date)) || rateAt(roomKey, date)?.price == null,
    isSold: (roomKey, date) => soldCells.has(selectionCellKey(roomKey, date)),
    minStayAt: (roomKey, date) => rateAt(roomKey, date)?.minStay ?? null,
    priceAt: (roomKey, date) => rateAt(roomKey, date)?.price ?? null,
    roomKeys,
    today,
  });
  // 화면 목록의 기본 순서(가까운 날부터).
  return {
    gaps: sortOpsVacantGaps(gaps, "near", roomKeys),
    // 보는 기간에 가격이 하나도 없는 방 — 위 판정에서 전부 「팔 수 없는 밤」이 되어 빈 구간이 0 으로 나온다.
    roomsWithoutRates: roomKeys.filter((roomKey) => !dates.some((date) => rateAt(roomKey, date)?.price != null)),
    urgent,
  };
}
