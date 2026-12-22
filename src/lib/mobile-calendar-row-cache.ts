// 예약 배치가 바뀔 때마다 새로 만든다. 화면에 들어온 행만 조회한다.
export function createCalendarRowCache() {
  type Bar = { bar: HTMLElement; left: number; width: number };
  const rows = new WeakMap<Element, Bar[]>();
  return (row: Element) => {
    const cached = rows.get(row);
    if (cached) return cached;
    const bars = Array.from(row.querySelectorAll<HTMLElement>(".mcw-bar[data-l]"), (bar) => ({
      bar,
      left: Number(bar.dataset.l),
      width: Number(bar.dataset.w),
    }));
    rows.set(row, bars);
    return bars;
  };
}
