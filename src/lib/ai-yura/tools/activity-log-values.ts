/**
 * 활동 로그의 바뀐 값(전 → 후) 중 유라가 말해도 되는 것 — 문서 51c 「Y5-9b 에서 정한 세부」. 순수하다.
 *
 * **허용 목록이다.** 여기 없는 칸(금액 · 계좌 · 연락처 · 메모 · 링크 · 비밀번호 · 앞으로 생길 칸)은 「바뀌었다」 만 말한다.
 * 급여 · 시급 기능의 줄과 근태의 추가 수당 · 교통비 줄은 칸과 상관없이 값을 빼고, 대상은 직원 이름일 때만 보인다(`activity-log-loaders.ts`) —
 * 남의 급여 금액은 사람별로 나가지 않는다(급여 확정 결정).
 */
import type { ActivityFeature } from "@/config/activity-log-features";

/** 판매가 · 예약 금액 — 판매 화면을 보는 사람만, 판매 기능의 줄에서만. */
const PRICE_FEATURES: ReadonlySet<ActivityFeature> = new Set(["reservations", "sales_calendar"]);
const SAFE_FIELDS: ReadonlySet<string> = new Set(
  (
    "min_stay stay room check_in_date check_out_date status blocked adults children send_time retry_until weekdays enabled open_minutes late_grace_minutes extra_room assignee credit_reserve stall_hours " +
    "clock_in clock_out name due_date time priority photos in_progress skipped participant section member work_day start_time until_date cleaned title item_count delivery_date hold_until " +
    "exclude_from_urgent_vacant exclude_from_sales_total is_large guest_messages_fallback slack_channel redacted_rows"
  ).split(" "),
);

/** 사람의 돈에 관한 줄인가. */
export const isPayRow = (row: { action: string; feature: ActivityFeature }) =>
  row.feature === "wages" || row.feature === "payroll" || /^(?:org_)?payroll_|^hourly_rate|^employment_type|^attendance_(?:allowance|transport)/.test(row.action);

export function activityFieldShown(field: string, row: { action: string; feature: ActivityFeature }, may: { guest: boolean; money: boolean }): boolean {
  if (isPayRow(row)) return false;
  if (field === "price") return may.money && PRICE_FEATURES.has(row.feature);
  if (field === "guest_name") return may.guest;
  return SAFE_FIELDS.has(field);
}
