// 화면(웹 화면 · 네이티브 화면)마다 들고 있는 값의 규칙. 순수 함수.

export type PaneFlags = Readonly<Record<string, boolean>>;

/**
 * 다른 화면을 볼 때 — 살아 있는 화면이 알린 「탭 바를 잠깐 치워 달라」는 그대로 둔다.
 * 웹은 값이 바뀔 때만 알리므로, 여기서 지우면 돌아왔을 때 탭 바가 웹 선택 막대를 덮은 채 풀리지 않는다. 닫힌 화면의 값만 지운다.
 */
export function awayAfterShow(away: PaneFlags, stays: (id: string) => boolean): PaneFlags {
  const kept = Object.entries(away).filter(([id]) => stays(id));
  return kept.length === Object.keys(away).length ? away : Object.fromEntries(kept);
}

/**
 * 웹 화면이 네이티브 화면의 주소(대화 · 메시지 목록)로 갔을 때.
 * `take` — 네이티브 화면을 띄운다. 보고 있는 화면이 간 것만 — 숨은 화면이 뒤늦게 가도 지금 화면을 빼앗지 않는다.
 * `revert` — 웹 화면은 어느 쪽이든 오던 자리로 돌려 둔다(그 탭에 돌아왔을 때 웹 대화가 보이지 않게).
 *   목록은 웹 탭 줄이 기록을 바꿔치기해서 뒤로 가기로 못 돌린다 — 보던 주소를 다시 연다.
 */
export function nativePathStep(state: {
  target: 'conversation' | 'inbox';
  visible: boolean;
  /** 같은 주소에서 이미 되돌리는 중 — 신호는 한 번 옮길 때 여러 번 온다. */
  reverting: boolean;
  canGoBack: boolean;
  /** 되돌아갈 이전 주소가 있다. */
  hasBefore: boolean;
}): { take: boolean; revert: 'back' | 'open' | null } {
  if (state.reverting) return { take: false, revert: null };
  const back = state.target === 'conversation' && state.canGoBack;
  return { take: state.visible, revert: back ? 'back' : state.hasBefore ? 'open' : null };
}

/** 자판에 맞춘 값 — 앱 메뉴 · 시트가 열린 동안(`ignored`) 올라온 자판은 뒤의 웹 화면과 상관없다. 내려가는 것은 늘 받는다. */
export function keyboardAfter<T>(now: T, event: { up: boolean; value: T }, ignored: boolean): T {
  return event.up && ignored ? now : event.value;
}
