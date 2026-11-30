/** 「보낼 예정」 필터는 안내 규칙이 2개 이상일 때만 의미가 있다. 고른 값이 사라졌거나 필터가 숨겨지면 「전체」로 되돌린다. */
export function upcomingFilterState(ruleCount: number, filter: string, ruleIds: readonly string[]) {
  const show = ruleCount >= 2;
  const resetNeeded = filter !== "" && (!show || !ruleIds.includes(filter));
  return { show, resetNeeded };
}
