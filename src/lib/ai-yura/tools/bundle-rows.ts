/**
 * 회사 스위치의 줄 ↔ 묶음 표 — 이 표는 여기 한 곳에만 있다(문서 51c §6-1 · §6-2). 순수하다(다른 파일을 부르지 않아 화면 · 서버가 같이 쓴다).
 *
 * - 설정 「유라가 할 수 있는 일」의 줄(확정 시안 2026-12-29), 활동 이력의 이름, 저장값이 없는 묶음의 판정(`resolveYuraBundleLevels`)이 모두 이 표를 본다.
 * - 새 묶음을 등록하면 한 줄에 넣거나, 줄이 없는 까닭을 적는다(`yura-level-rows.test.ts` 가 잡는다).
 */
export const YURA_LEVEL_ROWS = {
  calendar: ["sales_calendar", "sales_reports", "checkin", "checkin_calls"],
  cleaning: ["cleaning", "cleaning_assign", "linen"],
  messages: ["guest_messages", "handoffs", "knowledge", "knowledge_admin", "reply_ai", "auto_reply", "ai_settings", "building_guide"],
  feedback: ["complaints"],
  requests: ["maintenance", "lost_found", "orders"],
  attendance: ["my_work", "attendance_roster", "attendance_admin", "leave_transport_admin"],
  payroll: ["payroll", "pay_allowances", "my_pay"],
  users: ["people", "staff_documents", "activity_log", "recruit"],
  tasks: ["tasks", "work_report", "suggestions"],
  news: ["news", "announcement_reads"],
  integrations: ["integrations", "automation"],
} as const satisfies Record<string, readonly string[]>;

export type YuraLevelRowKey = keyof typeof YURA_LEVEL_ROWS;
export type YuraLevelBundleKey = (typeof YURA_LEVEL_ROWS)[YuraLevelRowKey][number];
export const YURA_LEVEL_ROW_KEYS = Object.keys(YURA_LEVEL_ROWS) as YuraLevelRowKey[];

/** 줄이 없는 묶음 → 그 까닭. 설정에 나오지 않고 저장도 받지 않는다. */
export const YURA_BUNDLES_WITHOUT_ROW: Readonly<Record<string, string>> = {
  core: "끌 수 없다 — 유라 전체를 멈추는 것은 회사 AI 스위치가 한다",
  my_day: "다른 묶음의 조각을 모으기만 한다(combines) — 닫힌 줄의 조각은 스스로 빠지고, 모을 묶음이 모두 닫히면 이 묶음도 없다. 한 줄에 넣으면 그 줄을 끌 때 나머지 조각까지 사라진다",
};

/** 묶음 키 → 줄. 줄이 없거나 모르는 키(지운 묶음의 옛 기록)는 null. */
export function yuraLevelRowOf(bundleKey: string): YuraLevelRowKey | null {
  return YURA_LEVEL_ROW_KEYS.find((key) => (YURA_LEVEL_ROWS[key] as readonly string[]).includes(bundleKey)) ?? null;
}
