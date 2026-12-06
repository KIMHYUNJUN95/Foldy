/**
 * 판매 캘린더 읽기 실패 표시(2026-12-07 점검 ②).
 *
 * 차단(`room_blocks`) · 요금(`room_daily_rates`) 읽기가 실패하면 예전에는 서버 로그만 남고 격자는 비어 그려졌다 —
 * 직원은 「막힌 날이 없다 · 가격이 없다」로 읽는다(위험한 조용한 실패). 어느 읽기가 실패했는지 데이터에 싣고(`readFailed`),
 * PC 격자 · 모바일 캘린더가 같은 규칙으로 경고 문구를 고른다. 화면을 막지는 않는다 — 예약은 그대로 보인다.
 */
export type OpsCalendarReadPart = "rates" | "blocks";

export function opsCalendarReadFailures(args: {
  blocksError: unknown;
  ratesError: unknown;
}): OpsCalendarReadPart[] {
  const failed: OpsCalendarReadPart[] = [];
  if (args.ratesError) failed.push("rates");
  if (args.blocksError) failed.push("blocks");
  return failed;
}

export type OpsCalendarReadFailedCopy = {
  readFailedBlocks: string;
  readFailedBoth: string;
};

/** 경고 본문. 실패가 없으면 `null`(경고를 그리지 않는다). */
export function opsCalendarReadFailedText(
  failed: readonly OpsCalendarReadPart[],
  copy: OpsCalendarReadFailedCopy,
): string | null {
  // 요금 읽기가 실패하면 Beds24 판매 중지(블랙아웃) 칸도 격자에서 빠진다 — 요금 줄에서 나오기 때문(`ops-calendar.ts`
  // `unitRateCells`). 그래서 요금 실패는 차단까지 빠졌을 수 있다고 함께 알린다(2026-12-07 리뷰).
  if (failed.includes("rates")) return copy.readFailedBoth;
  if (failed.includes("blocks")) return copy.readFailedBlocks;
  return null;
}
