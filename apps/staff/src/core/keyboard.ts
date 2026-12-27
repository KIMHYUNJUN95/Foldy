// 자판 신호와 높이. 순수 함수.

/** 들을 자판 신호. iOS 는 움직이기 전 신호로 함께 움직이고, 다 뜬(내려간) 뒤 신호로 놓친 것을 바로잡는다. */
export function keyboardEvents(os: string): { show: ('keyboardWillShow' | 'keyboardDidShow')[]; hide: ('keyboardWillHide' | 'keyboardDidHide')[] } {
  return os === 'ios'
    ? { show: ['keyboardWillShow', 'keyboardDidShow'], hide: ['keyboardWillHide', 'keyboardDidHide'] }
    : { show: ['keyboardDidShow'], hide: ['keyboardDidHide'] };
}

/**
 * 자판이 화면 아래에서 차지하는 높이. Android(화면 끝까지 그릴 때)는 높이에서 아래 시스템 줄이 빠져 온다 — 윗선부터 화면 아래까지를 잰다.
 * `windowWidth` — iOS 만 준다. 붙은 자판은 늘 화면 폭이라, 창보다 좁으면 iPad 의 떠 있는 작은 자판이다(아래를 막지 않는다).
 */
export function keyboardHeight(at: { height: number; screenY: number; width?: number } | null | undefined, windowHeight: number, windowWidth?: number): number {
  if (!at || at.height <= 0) return 0;
  if (windowWidth !== undefined && at.width !== undefined && at.width < windowWidth) return 0;
  return Math.max(at.height, windowHeight - at.screenY);
}
