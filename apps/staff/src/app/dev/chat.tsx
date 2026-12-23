// 개발 빌드에서만 열리는 시험판 대화 화면(가짜 대화). 일반 흐름에서는 이 주소가 첫 화면으로 돌아간다.
// 가져오기를 `__DEV__` 안에 둔다 — 정식 번들에서는 이 줄이 통째로 빠져 시험판 화면 · 가짜 대화가 들어가지 않는다.
import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

let ChatScreen: ComponentType | null = null;
if (__DEV__) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ChatScreen = (require('../../pilot/ui/ChatScreen') as { ChatScreen: ComponentType }).ChatScreen;
}

export default function DevChat() {
  return ChatScreen ? <ChatScreen /> : <Redirect href="/" />;
}
