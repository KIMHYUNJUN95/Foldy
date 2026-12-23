import { tokyoMs, tokyoParts } from "@/lib/ops-recent-bookings-range";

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
