import { describe, expect, it } from "vitest";
import { isOpsDay, isOpsMonthKey, isOpsPeriod } from "@/lib/ops-export-labels";
import {
  EXPORT_MAX_COLUMNS,
  EXPORT_MAX_ROWS,
  exportSizeWithinLimits,
  opsComparePayloadFits,
  opsOccupancyPayloadFits,
  opsRevenuePayloadFits,
  widestInner,
} from "@/lib/admin-export-limits";

describe("내보내기 크기 상한", () => {
  it("줄 · 칸 상한", () => {
    expect(exportSizeWithinLimits([new Array(EXPORT_MAX_ROWS)], [EXPORT_MAX_COLUMNS])).toBe(true);
    expect(exportSizeWithinLimits([new Array(EXPORT_MAX_ROWS + 1)], [1])).toBe(false);
    expect(exportSizeWithinLimits([[]], [EXPORT_MAX_COLUMNS + 1])).toBe(false);
    expect(exportSizeWithinLimits(["x"], [1])).toBe(false);
  });
  it("widestInner", () => {
    expect(widestInner([{ v: [1, 2] }, { v: [1] }], "v")).toBe(2);
    expect(widestInner([{ v: 1 }], "v")).toBe(Infinity);
  });
  it("세 내보내기 입력", () => {
    const rows = new Array(EXPORT_MAX_ROWS + 1).fill({});
    expect(opsRevenuePayloadFits({ rows, months: [], monthly: [], monthlyTotal: [] } as never)).toBe(false);
    expect(opsRevenuePayloadFits({ rows: [], months: [], monthly: [{ values: new Array(61) }], monthlyTotal: [] } as never)).toBe(false);
    expect(opsRevenuePayloadFits({ rows: [], months: [], monthly: [], monthlyTotal: [] } as never)).toBe(true);
    expect(opsComparePayloadFits({ rows } as never)).toBe(false);
    expect(opsComparePayloadFits({ rows: [] } as never)).toBe(true);
    expect(
      opsOccupancyPayloadFits({ rows: [], roomMonths: [], rooms: [], forwardMonths: new Array(61), forward: [], forwardTotal: [] } as never),
    ).toBe(false);
    expect(
      opsOccupancyPayloadFits({ rows: [], roomMonths: [], rooms: [], forwardMonths: [], forward: [], forwardTotal: [] } as never),
    ).toBe(true);
  });
});

describe("내보내기 날짜 검사", () => {
  it("없는 날짜 · 달은 거절하고 실제 날짜만 받는다", () => {
    expect(isOpsMonthKey("2026-12")).toBe(true);
    expect(isOpsMonthKey("2026-13")).toBe(false);
    expect(isOpsMonthKey("2026-00")).toBe(false);
    expect(isOpsDay("2026-02-28")).toBe(true);
    expect(isOpsDay("2026-02-31")).toBe(false);
    expect(isOpsDay("2026-13-45")).toBe(false);
    expect(isOpsPeriod({ mode: "custom", range: { from: "2026-12-01", to: "2026-12-31" } })).toBe(true);
    expect(isOpsPeriod({ mode: "custom", range: { from: "2026-13-45", to: "2026-12-31" } })).toBe(false);
  });
});
