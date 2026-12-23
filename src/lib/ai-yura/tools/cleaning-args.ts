/**
 * 청소 묶음(Y5-3)이 화면과 같은 인자를 만드는 순수 함수 — 문서 51c 「Y5-3 에서 정한 세부」.
 * 화면 쪽 식이 바뀌면 `yura-cleaning.test.ts` 의 「화면과 같은 인자」 테스트가 깨진다.
 */

/** 달 → 그달 1일 ~ 말일. 모바일 청소 기록 화면의 `monthBounds` 와 같은 식(날짜 키만 다룬다 — 시각 없음). */
export function monthBounds(month: string): { from: string; to: string } {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}

/** 달 키 사이의 달 수(`to` − `from`). 날짜 키를 줘도 앞의 달만 본다. */
export function monthsBetween(from: string, to: string): number {
  const index = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
  return index(to) - index(from);
}

/** 양끝 포함 날짜 수. */
export function inclusiveDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** 분 → 「시:분」(출근 시각). */
export function clockOf(minutes: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}
