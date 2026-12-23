// Android 뒤로 — 무엇을 할지 한 곳에서 정한다. 순수 함수.
// 웹 시트는 지금 앱(src/components/native/native-shell-bridge.tsx)과 같은 방식으로 닫는다: Esc 를 보내고,
// Esc 를 받지 않는 창에 갇히지 않게 1.2초 안에 다시 누르면 다음 단계로 넘어간다.

export const ESCAPE_GRACE_MS = 1200;

export type BackAction = 'ignore' | 'close-overlay' | 'escape' | 'web-back' | 'first-tab' | 'exit';

export function backAction(state: {
  /** 로그아웃 · 회사 바꾸는 중 — 아무것도 하지 않는다. */
  locked: boolean;
  /** 앱이 그린 창(확인 · 회사 바꾸기 · 메뉴)이 열려 있다. */
  overlay: boolean;
  /** 보고 있는 웹 화면에 시트가 열려 있다. */
  modalOpen: boolean;
  lastEscapeAt: number;
  now: number;
  canGoBack: boolean;
  onFirstTab: boolean;
}): BackAction {
  if (state.locked) return 'ignore';
  if (state.overlay) return 'close-overlay';
  if (state.modalOpen && state.now - state.lastEscapeAt > ESCAPE_GRACE_MS) return 'escape';
  if (state.canGoBack) return 'web-back';
  return state.onFirstTab ? 'exit' : 'first-tab';
}
