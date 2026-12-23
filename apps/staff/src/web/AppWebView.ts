// react-native-webview 의 타입은 `ref` 를 주면 속성이 모두 never 가 된다(클래스 선언의 `WebViewProps & undefined`).
// 쓰는 기능만 가진 ref 타입으로 한 번 감싸 둔다 — 동작은 그대로다.
import type { ComponentType, RefAttributes } from 'react';
import { WebView, type WebViewProps } from 'react-native-webview';

export type AppWebViewRef = Pick<WebView, 'goBack' | 'injectJavaScript' | 'reload'>;

export const AppWebView = WebView as unknown as ComponentType<WebViewProps & RefAttributes<AppWebViewRef>>;
