"use client";

/**
 * 「유라에게 묻기」 메뉴 줄 — 모바일 = 셸 왼쪽 메뉴(태블릿은 사이드바), 대시보드 = 사이드바 줄. 문서 51b §12-1 · 16.
 * 떠 있는 유라와 따로 보인다: 손님 메시지 권한이 없는 스태프도 회사 AI 가 켜져 있으면(서버 한 장의 `chat`) 물을 수 있다.
 * 셸 묶음에는 이 얇은 조각만 들어간다 — 한 장은 진입(`YuraFloat`)이 이미 묻고 있는 것을 같이 보고, 채팅 저장소는 누를 때 받는다.
 */

import { useCallback } from "react";
import { yuraChatOwnerKey } from "@/components/ai/yura-chat/yura-chat-owner";
import { useYuraSnapshotFlag } from "@/components/ai/yura-snapshot";

export function useYuraChatEntry(userId: string, organizationId: string) {
  const owner = yuraChatOwnerKey(userId, organizationId);
  // 권한으로 거르지 않는다 — 한 장이 없으면(로그인 전 · 칸 안 · 아직 못 읽음) 줄도 없다. 불리언만 본다(셸이 1분마다 다시 그려지지 않게).
  const visible = useYuraSnapshotFlag(owner, true, "chat");
  const open = useCallback(() => {
    // 메뉴 줄로 열었다("entry") — 닫을 때 초점이 이 줄로 돌아온다. 못 받으면 조용히 넘어가고 다음 누름에 다시 받는다.
    void import("@/components/ai/yura-chat/yura-chat-store")
      .then((m) => m.yuraChatStore.open(owner, "entry"))
      .catch(() => undefined);
  }, [owner]);
  return { visible, open };
}

/**
 * 채팅을 닫은 뒤 초점을 메뉴 줄로 — 대시보드 사이드바는 키보드 초점(`:focus-visible`)이 들어오면 접힌 레일을 펼치므로,
 * 이 초점만은 펼치지 않게 표시(`data-quiet-focus` — `useAdminSidebar` 가 본다)를 잠깐 달고 준다. 초점이 실제로 줄에 갔을 때만 true(줄이 없거나 받지 못하면 false).
 */
export function focusYuraChatEntry(): boolean {
  const row = document.querySelector<HTMLElement>("[data-yura-chat-entry]");
  if (!row) return false;
  row.setAttribute("data-quiet-focus", "");
  try {
    row.focus({ preventScroll: true });
  } finally {
    row.removeAttribute("data-quiet-focus");
  }
  return document.activeElement === row;
}
