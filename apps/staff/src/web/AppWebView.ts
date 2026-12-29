// 앱의 모든 웹 화면은 이것으로 연다 — `react-native-webview` 를 바로 쓰지 않는다(Android 에서 맨 위 문서를 우리 서버로 묶는 테두리를 빠뜨리지 않게).
// 라이브러리의 타입은 `ref` 를 주면 속성이 모두 never 가 된다(클래스 선언의 `WebViewProps & undefined`) — 쓰는 기능만 가진 ref 타입으로 감싼다.
import { createElement, type ComponentType, type Ref, type RefAttributes } from 'react';
import { WebView, type WebViewProps } from 'react-native-webview';

import { WebGuard } from '../native/webGuard';

/**
 * 우리 화면을 여는 웹 화면이 같이 쓰는 소리 · 마이크 규칙. 맨 위 문서는 우리 서버뿐이고(바깥 주소는 `openOutside`), 틀 안 문서도 같은 출처뿐이다.
 * - 소리: 직원 호출 벨은 누르지 않아도 울려야 한다. 켜 두면(기본값) 이 화면을 한 번도 안 누른 사람에게는 벨이 들리지 않는다.
 * - 마이크: 묻는 곳이 우리 서버일 때만 주고 아니면 묻지도 않고 거절한다. iOS 는 이 값이, Android 는 `WebGuard` 가 본다(README 「권한」).
 */
export const OWN_PAGE_MEDIA = {
  allowsInlineMediaPlayback: true,
  mediaPlaybackRequiresUserAction: false,
  mediaCapturePermissionGrantType: 'grantIfSameHostElseDeny',
} as const satisfies WebViewProps;

export type AppWebViewRef = Pick<WebView, 'goBack' | 'injectJavaScript' | 'reload'>;

const Base = WebView as unknown as ComponentType<WebViewProps & RefAttributes<AppWebViewRef>>;

/** `origin` — 맨 위에 열어도 되는 서버(빌드 설정 하나). */
export function AppWebView({ ref, origin, ...props }: WebViewProps & { ref?: Ref<AppWebViewRef>; origin: string }) {
  return createElement(WebGuard, { origin }, createElement(Base, { ref, ...props }));
}
