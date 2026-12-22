import { expect, it, vi } from "vitest";
import { createCalendarRowCache } from "@/lib/mobile-calendar-row-cache";

it("같은 배치에서 보이는 행만 한 번 읽고 예약 배치 변경 시 다시 읽는다", () => {
  const bar = { dataset: { l: "12.5", w: "89" } };
  const querySelectorAll = vi.fn(() => [bar]);
  const row = { querySelectorAll } as unknown as Element;
  const lookup = createCalendarRowCache();
  expect(querySelectorAll).not.toHaveBeenCalled();
  const bars = lookup(row);
  expect(bars).toEqual([{ bar, left: 12.5, width: 89 }]);
  expect(lookup(row)).toBe(bars);
  expect(querySelectorAll).toHaveBeenCalledTimes(1);
  bar.dataset.w = "155";
  expect(createCalendarRowCache()(row)[0].width).toBe(155);
  expect(querySelectorAll).toHaveBeenCalledTimes(2);
});
