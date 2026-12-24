// 네이티브로 옮긴 화면의 자리 — 메뉴 id → 화면. 여기에 없는 메뉴는 앱 안 웹 화면으로 연다.
// 바꿀 곳은 이 파일 하나다.
//
// 손님 메시지(`messages`)는 **시험용 스위치**로만 켠다: 빌드할 때 `EXPO_PUBLIC_NATIVE_MESSAGES=1`.
// 스위치를 안 켠 번들(운영 기본)에서는 아래 가지가 통째로 빠져 웹 화면으로 열린다 — 답장 · 메모 · 처리 끝은 R2-4 에서 옮긴다.
// 번들 확인(`npm run check:bundle`)과 `messages/__tests__/switch.test.ts` 가 이 기본값을 고정한다.
import type { ComponentType } from 'react';

import type { NavMode } from '../core/layout';

export type NativeScreenProps = {
  visible: boolean;
  mode: NavMode;
  /** 폰 · 폴드에서 메뉴 열기(세 줄 단추). */
  onMenu: () => void;
  /** 알림 · 링크로 바로 열 대화. `seq` 가 바뀌면 같은 id 라도 다시 연다. */
  target: { id: string; seq: number } | null;
  /** 폰에서 하단 탭을 가릴지(대화를 보는 동안). */
  onTabBar: (hidden: boolean) => void;
  /** Android 뒤로 — 화면이 처리했으면 true 를 돌려주는 함수를 맡긴다. */
  registerBack: (handler: (() => boolean) | null) => void;
  /** 폰 머리의 알림 숫자(웹 화면이 알려 준 값) · 내 이름 첫 글자. */
  notifications: number;
  initial: string;
  /** 이 화면의 탭 줄(예: 메시지 | 피드백) — 서버가 이 사람에게 둘 이상 줄 때만. */
  tabs: readonly { id: string; href: string }[];
  /** 앱의 기존 길로 다른 화면(웹 · 네이티브)을 연다. */
  onOpenHref: (href: string) => void;
  onNotifications: () => void;
  onAccount: () => void;
};

export const NATIVE_SCREENS: Record<string, ComponentType<NativeScreenProps>> = {};

if (process.env.EXPO_PUBLIC_NATIVE_MESSAGES === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  NATIVE_SCREENS.messages = require('../messages/ui/MessagesScreen').MessagesScreen;
}

export function nativeScreenFor(id: string): ComponentType<NativeScreenProps> | null {
  return Object.prototype.hasOwnProperty.call(NATIVE_SCREENS, id) ? NATIVE_SCREENS[id] : null;
}
