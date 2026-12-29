// Android 뒤로 — 무엇을 할지 한 곳에서 정한다. 순수 함수.
// 웹 시트는 지금 앱(src/components/native/native-shell-bridge.tsx)과 같은 방식으로 닫는다: Esc 를 보내고,
// Esc 를 받지 않는 창에 갇히지 않게 1.2초 안에 다시 누르면 다음 단계로 넘어간다.

export const ESCAPE_GRACE_MS = 1200;

export type BackAction = 'ignore' | 'companion-escape' | 'close-overlay' | 'escape' | 'web-back' | 'home' | 'exit';

export function backAction(state: {
  /** 로그아웃 · 회사 바꾸는 중 — 아무것도 하지 않는다. */
  locked: boolean;
  /** 동반 웹 화면(안내 시트 · 통화)이 맨 앞에 있다. */
  companion?: boolean;
  /** 앱이 그린 창(확인 · 회사 바꾸기 · 메뉴)이 열려 있다. */
  overlay: boolean;
  /** 보고 있는 웹 화면에 시트가 열려 있다. */
  modalOpen: boolean;
  /** 그 화면에서 직원 통화 중이다. */
  call?: boolean;
  lastEscapeAt: number;
  now: number;
  canGoBack: boolean;
  onHome: boolean;
}): BackAction {
  if (state.locked) return 'ignore';
  // 통화 중일 수 있다 — 거듭 눌러도 뒤의 화면을 움직이거나 앱을 나가지 않는다.
  if (state.companion) return 'companion-escape';
  if (state.overlay) return 'close-overlay';
  // 1.2초 규칙은 갇히지 않게 하려는 것이다. 통화 화면에는 끊기 단추가 있으니 떠나지 않는다.
  if (state.call) return 'escape';
  if (state.modalOpen && state.now - state.lastEscapeAt > ESCAPE_GRACE_MS) return 'escape';
  if (state.canGoBack) return 'web-back';
  return state.onHome ? 'exit' : 'home';
}
