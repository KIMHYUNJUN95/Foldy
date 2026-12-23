// 네이티브로 옮긴 화면의 자리 — 메뉴 id → 화면. 여기에 없는 메뉴는 앱 안 웹 화면으로 연다.
// R2-3 에서 `messages`(손님 메시지)를 등록한다. 바꿀 곳은 이 파일 하나다.
import type { ComponentType } from 'react';

export type NativeScreenProps = { visible: boolean };

export const NATIVE_SCREENS: Record<string, ComponentType<NativeScreenProps>> = {};

export function nativeScreenFor(id: string): ComponentType<NativeScreenProps> | null {
  return Object.prototype.hasOwnProperty.call(NATIVE_SCREENS, id) ? NATIVE_SCREENS[id] : null;
}
