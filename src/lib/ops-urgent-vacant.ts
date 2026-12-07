import type { OpsSelectionCell } from "@/lib/ops-calendar-selection";

/**
 * 임박 빈방 — **오늘부터 N일**(오늘 포함) 안의 안 팔린 · 안 막힌 · 요금 칸이 있는 밤. **순수하다.**
 *
 * 도메인 계약: `docs/product/33-calendar-write-features.md` → 「임박 빈방」
 *
 * 데스크톱 격자와 모바일 판매 캘린더가 같은 규칙을 쓴다(2026-10-01). 기본 선택에서 뺄 건물은 **회사 데이터**다
 * (`properties.exclude_from_urgent_vacant`, 설정 › 판매 캘린더 — 2026-12-07 코드에서 옮김). 뺀 건물도 격자에서 직접
 * 고를 수 있다. 보는 기간에 오늘이 없으면 빈 목록이다(셀 수 없다).
 */
export const URGENT_VACANT_DAYS = 3;

export function opsUrgentVacantCells(args: {
  roomKeys: readonly string[];
  dates: readonly string[];
  today: string;
  isSold: (roomKey: string, date: string) => boolean;
  isBlocked: (roomKey: string, date: string) => boolean;
  hasPrice: (roomKey: string, date: string) => boolean;
  days?: number;
  /** 기본 선택에서 뺄 건물(행 키 앞부분 = 정규 건물 이름). 빈 집합 = 빼는 건물 없음(새 회사). */
  excludedProperties: ReadonlySet<string>;
}): OpsSelectionCell[] {
  if (!args.dates.includes(args.today)) return [];
  const urgentDates = args.dates.filter((date) => date >= args.today).slice(0, args.days ?? URGENT_VACANT_DAYS);
  const cells: OpsSelectionCell[] = [];
  for (const roomKey of args.roomKeys) {
    const separator = roomKey.indexOf("::");
    if (args.excludedProperties.has(separator >= 0 ? roomKey.slice(0, separator) : roomKey)) continue;
    for (const date of urgentDates) {
      if (args.isSold(roomKey, date) || args.isBlocked(roomKey, date)) continue;
      if (!args.hasPrice(roomKey, date)) continue;
      cells.push({ date, roomKey });
    }
  }
  return cells;
}
