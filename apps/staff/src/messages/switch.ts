// 네이티브 손님 메시지 화면 스위치 — 시험용이다. 운영 기본은 웹 화면(답장 등 쓰기는 R2-4 에서 옮긴다).
// 켜는 곳은 `shell/nativeScreens.ts` 하나(빌드 때 `EXPO_PUBLIC_NATIVE_MESSAGES=1`). 알림 · 링크로 연 대화도 같은 값을 따른다.
import { parseGuestConversationId } from '../core/contract';

/** 손님 메시지 화면의 메뉴 id(서버 `/me` 가 주는 값). */
export const MESSAGES_SCREEN_ID = 'messages';
const CONVERSATION_RE = /^\/mobile\/messages\/([^/]+)\/?$/;

/** 웹 화면이 대화 주소로 가려 할 때 — 네이티브 화면이 켜져 있으면 그 대화 id, 아니면 null(웹 화면 그대로). */
export function nativeConversationFor(path: string, nativeOn: boolean): string | null {
  if (!nativeOn) return null;
  const match = CONVERSATION_RE.exec(path);
  return match ? parseGuestConversationId(match[1]) : null;
}

const INBOX_RE = /^\/mobile\/messages\/?(?:[?#].*)?$/;

/** 웹 화면이 메시지 목록 주소로 가려 할 때(피드백 화면의 「메시지」 탭 · 링크) — 네이티브 화면이 받을지. */
export function nativeInboxFor(path: string, nativeOn: boolean): boolean {
  return nativeOn && INBOX_RE.test(path);
}
