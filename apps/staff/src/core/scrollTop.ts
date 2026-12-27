// iOS 의 「화면 맨 위(상태 줄)를 누르면 맨 위로」 — 어느 스크롤이 받을지 여기 한 곳에서 정한다. 순수 함수.
// iPhone 은 켜진 스크롤(`scrollsToTop`)이 둘 이상이면 아무것도 하지 않는다(UIKit 문서). 그래서 켜지는 것은 언제나 많아야 하나다.

/** 메뉴 · 시트가 없을 때 받을 화면. `web` 은 감시용 스크롤(`native/scrollTop`)이 받아 웹 문서를 올린다. */
export type ScreenScroll = 'web' | 'native' | 'none';

export function screenScroll(state: {
  /** 웹 로그인 넘기기가 끝나 화면이 있다. */
  ready: boolean;
  native: boolean;
  /** 웹 시트가 열려 있다 — 뒤의 화면을 움직이지 않는다. */
  webSheet: boolean;
  /** 웹 대화 화면 — 읽던 자리를 지킨다. */
  keepsPlace: boolean;
}): ScreenScroll {
  if (!state.ready) return 'none';
  if (state.native) return 'native';
  return state.webSheet || state.keepsPlace ? 'none' : 'web';
}

/** `layers` — 열린 메뉴 · 시트 · 창(연 순서). 맨 위의 것만 받고, 그 안에 목록이 없으면 아무것도 움직이지 않는다. */
export function scrollTopOwner(layers: readonly string[], screen: ScreenScroll): string | null {
  return layers.at(-1) ?? (screen === 'none' ? null : screen);
}
