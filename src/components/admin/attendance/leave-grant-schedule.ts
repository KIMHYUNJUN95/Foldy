import { shiftMonthKey } from "@/components/admin/shared/admin-month-key";

export type LeaveGrantScheduleRow = { dateYm: string; amt: number; kind: "base" | "bonus" };

const BASE_MONTHS = [6, 18, 30, 42, 54, 66, 78];
const BASE_AMOUNTS = [10, 11, 12, 14, 16, 18, 20];
const BONUS_MONTHS = 48;
const BONUS_AMOUNT = 4;

/**
 * 잔여 패널의 「부여 일정」 — 입사일 기준 6/18/30/42/54/66/78개월 → 10/11/12/14/16/18/20일, 48개월에 +4 보너스.
 * 표시는 달(`YYYY/MM`)만이다.
 *
 * 달은 **달 키 산술(`shiftMonthKey`)** 로 더한다(CLAUDE.md §4a). 예전에는 `Date.UTC(y, m - 1 + 6, d)` 라서
 * 8/31 입사 + 6개월이 「2월 31일」→ 3월 3일로 굴러 「2026/03」이 찍혔다. 실제 부여일 계산(`getScheduledGrants`,
 * `src/lib/annual-leave.ts`)은 그 달에 같은 날이 없으면 말일로 맞추므로 2월이 맞다 — 달 키로 더하면 항상 그 달이다.
 */
export function leaveGrantSchedule(hireDate: string): LeaveGrantScheduleRow[] {
  const hireMonth = hireDate.slice(0, 7);
  const ym = (months: number) => shiftMonthKey(hireMonth, months).replace("-", "/");
  const events: LeaveGrantScheduleRow[] = BASE_MONTHS.map((mo, i) => ({
    dateYm: ym(mo),
    amt: BASE_AMOUNTS[i],
    kind: "base",
  }));
  events.push({ dateYm: ym(BONUS_MONTHS), amt: BONUS_AMOUNT, kind: "bonus" });
  events.sort((a, b) => (a.dateYm < b.dateYm ? -1 : 1));
  return events;
}
