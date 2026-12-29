// Android 웹 화면의 맨 위 문서와 마이크 · 카메라 · 위치를 우리 서버로 묶는 테두리 — 로컬 네이티브 모듈(modules/foldy-web-guard).
// iOS 는 필요 없다: 라이브러리가 JS 의 답을 끝까지 기다리고, 마이크는 `mediaCapturePermissionGrantType` 이 출처를 본다.
import { requireNativeModule, requireNativeView, requireOptionalNativeModule } from 'expo';
import { Fragment, createElement, type ComponentType, type ReactNode } from 'react';
import { Platform, StyleSheet, type ViewProps } from 'react-native';

type Props = ViewProps & { origin: string };

function load(): ComponentType<Props> | null {
  if (Platform.OS !== 'android') return null;
  // 이 모듈이 들어가기 전에 만든 개발용 앱은 죽지 않고 지키는 것 없이 연다. 정식 앱은 없으면 멈춘다.
  if (__DEV__ && !requireOptionalNativeModule('FoldyWebGuard')) {
    console.warn('FoldyWebGuard 가 없다 — 개발용 앱을 다시 빌드한다(README 「실행」)');
    return null;
  }
  // `requireNativeView` 는 뷰가 없어도 던지지 않고 빈 자리를 그린다 — 먼저 모듈을 불러 여기서 멈춘다.
  requireNativeModule('FoldyWebGuard');
  return requireNativeView<Props>('FoldyWebGuard');
}
const Native = load();

export function WebGuard({ origin, children }: { origin: string; children?: ReactNode }) {
  return Native ? createElement(Native, { origin, style: styles.fill }, children) : createElement(Fragment, null, children);
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
