// 손님 메시지 화면의 id 와 주소. 네이티브로 여는 스위치는 `shell/nativeScreens.ts` 하나다.
import { parseGuestConversationId } from '../core/contract';

/** 손님 메시지 화면의 메뉴 id(서버 `/me` 가 주는 값). */
export const MESSAGES_SCREEN_ID = 'messages';

/** 목록(`target` 없음) · 대화 하나(`target` = 대화 id). 과거 답장 후보 같은 다른 하위 화면은 null — 웹으로 연다. */
export function matchMessages(path: string): { target: string | null } | null {
  if (path === '/mobile/messages') return { target: null };
  const id = parseGuestConversationId(/^\/mobile\/messages\/([^/]+)$/.exec(path)?.[1]);
  return id ? { target: id } : null;
}
