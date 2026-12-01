/** 모바일 판매 캘린더 달 줄 — 달 이름이 붙는 칸(첫 칸 · 달이 바뀌는 칸)에 짧은 이름, 다음 달 이름과 3칸 안이면 앞 이름은 뺀다. */
const MIN_GAP = 3;

export function monthHeaderLabels(
  days: ReadonlyArray<{ date: string; startsMonth: boolean }>,
  localeTag: string,
): Array<string | null> {
  const format = new Intl.DateTimeFormat(localeTag, { month: "short", timeZone: "UTC" });
  const labeled = days.flatMap((day, index) => (index === 0 || day.startsMonth ? [index] : []));
  const out: Array<string | null> = days.map(() => null);
  labeled.forEach((index, order) => {
    const next = labeled[order + 1];
    if (next !== undefined && next - index < MIN_GAP) return;
    out[index] = format.format(new Date(`${days[index].date.slice(0, 7)}-01T00:00:00Z`));
  });
  return out;
}
