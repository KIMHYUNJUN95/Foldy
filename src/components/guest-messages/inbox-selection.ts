/** 필터를 바꿔 새 목록이 오면 — 고른 대화가 새 목록에 없을 때만 주소의 대화 → 첫 줄 → 해제(처음 열 때와 같은 규칙). */
export function selectionAfterFilterChange(
  selected: string | null,
  rows: ReadonlyArray<{ id: string }> | undefined,
  selectedId: string | null,
): string | null {
  if (selected && rows?.some((row) => row.id === selected)) return selected;
  return selectedId ?? rows?.[0]?.id ?? null;
}
