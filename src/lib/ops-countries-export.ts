import type { AdminExportMeta } from "@/lib/admin-export-meta";
import type { AdminTableSheet } from "@/lib/admin-table-workbook";
import type { BuildingNames } from "@/lib/buildings/catalog";
import { getDictionary } from "@/lib/i18n";
import { opsPeriodLabel } from "@/lib/ops-export-labels";
import {
  UNKNOWN_KEY,
  averageStay,
  diffOf,
  fixedText,
  buildHeatmap,
  compareState,
  countryLabel,
  metricOf,
  pctOne,
  rankCountries,
  shareDelta,
  shareOf,
  unknownShare,
  type CountryMetric,
} from "@/lib/ops-countries";
import type { OpsCountriesData } from "@/lib/ops-countries-server";
import { localizeBuildingName } from "@/lib/room-label-normalization";

/** 화면과 같은 나라 칸 수(건물별 분포 · 달별 표). */
const COLUMNS = 8;

const monthWithYear = (month: string, tag: string) =>
  new Intl.DateTimeFormat(tag, { month: "long", timeZone: "UTC", year: "numeric" }).format(new Date(`${month}-15T00:00:00Z`));

/** 나눌 값이 없을 때의 칸 — 매출 · 가동률 내보내기와 같은 표시. */
const NONE = "—";

/**
 * 손님 나라 내보내기 표 3장(Excel · PDF 가 같은 입력을 쓴다).
 * 비율은 모두 소수 한 자리(`pctOne`)이고 나눌 값(합계)이 0 이면 0 · 100 이 아니라 「—」다. 건물 순서 · 나라 칸은 화면(`buildHeatmap`)과 같고 「그 밖」 열이 있어 한 줄 합이 100% 다.
 * 손님 이름 · 전화번호는 어디에도 없다.
 */
export function buildCountriesSheets(data: OpsCountriesData, meta: AdminExportMeta, names: BuildingNames, metric: CountryMetric = "bookings"): AdminTableSheet[] {
  const dict = getDictionary(meta.locale);
  const t = dict.opsCountries;
  const tag = meta.localeTag;
  const n = (value: number) => value.toLocaleString(tag);
  const label = (key: string) => (key === UNKNOWN_KEY ? t.unknownName : countryLabel(key, tag, t.usCa));
  const rangeLabel = opsPeriodLabel(data.mode, data.range, tag, dict.opsRevenue.fiscalLabel);
  const { current } = data;
  const { known, unknown } = rankCountries(current, metric);
  // 표에 예약 수 · 박수 열이 함께 있다 — 둘 중 하나라도 있으면 모름 줄을 넣어야 두 열의 합이 모두 합계와 맞는다.
  const ranked = unknown.count > 0 || unknown.nights > 0 ? [...known, unknown] : known;
  const total = metricOf(current, metric);
  const pct = (part: number, whole: number) => pctOne(shareOf(part, whole));
  const basisText = metric === "nights" ? t.exportBasisNights : t.exportBasisBookings;
  // 화면과 같은 판정 — 내보내는 기준(예약 수 | 박수)으로.
  const compare = compareState(current, data.previous, metric);
  const showDelta = compare.allowed;
  // 0 은 어느 칸에서나 그냥 0 (화면의 0 과 같다).
  const pp = (d: number | null) => {
    if (d === null) return NONE;
    const text = Math.abs(d).toFixed(1);
    return text === "0.0" ? "0" : `${d >= 0 ? "+" : "−"}${text}${t.ppUnit}`;
  };
  const stayText = (cell: { count: number; fullNights: number }) => (averageStay(cell) === null ? NONE : t.nightsValue.replace("{v}", fixedText(averageStay(cell))));
  const hiddenReason = compare.allowed
    ? ""
    : compare.reason === "no_previous"
      ? t.noCompare
      : (diffOf(unknownShare(current, metric), unknownShare(data.previous, metric)) ?? 0) > 0
        ? t.compareHidden
        : t.compareHiddenPrev;

  const countrySheet: AdminTableSheet = {
    colNoLabel: meta.shared.colNo,
    columns: [
      { key: "name", label: t.colCountry, printWidth: 24, width: 24, bold: true },
      { key: "share", label: t.colShare, printWidth: 12, width: 12, bold: true },
      { key: "bookings", label: t.colBookings, printWidth: 12, width: 12 },
      { key: "nights", label: t.colNights, printWidth: 12, width: 12 },
      { key: "stay", label: t.colAvgStay, printWidth: 14, width: 14 },
      ...(showDelta ? [{ key: "delta", label: t.colChange, printWidth: 14, width: 14 }] : []),
    ],
    // 비교를 숨길 때(모름 비율 차이) 이유를 제목 줄에 적는다.
    rangeLabel: showDelta ? rangeLabel : `${rangeLabel} · ${hiddenReason}`,
    rows: ranked.map((row) => ({
      bookings: n(row.count),
      delta: showDelta ? pp(shareDelta(current, data.previous, row.key, metric)) : "",
      name: label(row.key),
      nights: n(row.nights),
      share: pct(metricOf(row, metric), total),
      stay: stayText(row),
    })),
    sheetName: t.sheetCountries,
    title: `${t.title} · ${t.sheetCountries} · ${basisText}`,
    totalLabel: meta.shared.exportTotalLabel,
    totals: { bookings: n(current.count), name: "", nights: n(current.nights), share: pct(total, total), stay: stayText(current) },
  };

  // 건물별 · 달별 — 화면 표와 같은 8개국 + 그 밖 + 모름.
  const heat = buildHeatmap(current, COLUMNS, data.buildings);
  const keys = heat.keys;
  const colDefs = [
    ...keys.map((key, i) => ({ key: `c${i}`, label: label(key), printWidth: 11, width: 12 })),
    { key: "other", label: t.heatOther, printWidth: 11, width: 12 },
    { key: "unknown", label: t.colUnknown, printWidth: 11, width: 12 },
  ];
  const shareCells = (cells: { count: number }[], other: number, unknownCount: number, total: number) => ({
    ...Object.fromEntries(cells.map((c, i) => [`c${i}`, pct(c.count, total)])),
    other: pct(other, total),
    unknown: pct(unknownCount, total),
  });

  const buildingSheet: AdminTableSheet = {
    colNoLabel: meta.shared.colNo,
    columns: [
      { key: "name", label: t.colBuilding, printWidth: 20, width: 24, bold: true },
      { key: "total", label: t.colTotal, printWidth: 9, width: 10 },
      ...colDefs,
    ],
    rangeLabel,
    rows: heat.rows
      .filter((r) => r.count > 0)
      .map((r) => ({
        name: localizeBuildingName(r.building, names),
        total: n(r.count),
        ...shareCells(r.cells, r.other.count, r.unknown.count, r.count),
      })),
    sheetName: t.sheetBuildings,
    totals: { name: "", total: n(current.count), ...shareCells(heat.total.cells, heat.total.other.count, heat.total.unknown.count, current.count) },
    title: `${t.title} · ${t.sheetBuildings}`,
    totalLabel: meta.shared.exportTotalLabel,
  };

  const monthRow = (groups: Record<string, number>, total: number) => {
    const cells = keys.map((key) => ({ count: groups[key] ?? 0 }));
    const unknownCount = groups[UNKNOWN_KEY] ?? 0;
    const other = Math.max(0, total - cells.reduce((s, c) => s + c.count, 0) - unknownCount);
    return shareCells(cells, other, unknownCount, total);
  };
  const monthTotals: Record<string, number> = {};
  let monthTotal = 0;
  for (const m of data.months) {
    monthTotal += m.total;
    for (const [key, count] of Object.entries(m.groups)) monthTotals[key] = (monthTotals[key] ?? 0) + count;
  }
  const first = data.months[0]?.month;
  const last = data.months[data.months.length - 1]?.month;
  const monthSheet: AdminTableSheet = {
    colNoLabel: meta.shared.colNo,
    columns: [
      { key: "month", label: t.colMonth, printWidth: 16, width: 16, bold: true },
      { key: "total", label: t.colTotal, printWidth: 9, width: 10 },
      ...colDefs,
    ],
    rangeLabel: first && last ? `${monthWithYear(first, tag)} – ${monthWithYear(last, tag)}` : rangeLabel,
    rows: data.months.map((m) => ({ month: monthWithYear(m.month, tag), total: n(m.total), ...monthRow(m.groups, m.total) })),
    sheetName: t.sheetMonths,
    totals: { month: "", total: n(monthTotal), ...monthRow(monthTotals, monthTotal) },
    title: `${t.title} · ${t.sheetMonths}`,
    totalLabel: meta.shared.exportTotalLabel,
  };
  return [countrySheet, buildingSheet, monthSheet];
}

/** 내보낸 첫 표(나라별)의 줄 수 — 합계 줄 제외. 박수만 있거나 모두 모름인 기간에도 실제 표와 같다. */
export function exportedRowCount(sheets: AdminTableSheet[]): number {
  return sheets[0]?.rows.length ?? 0;
}
