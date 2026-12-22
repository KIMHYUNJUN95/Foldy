"use client";

// 떠 있는 유라 없이 「유라에게 묻기」만 붙이는 조각 — 유라는 안 보이지만 물을 수는 있는 사람(스태프 · 서버 한 장 `visible:false, chat:true`)용.
// 메뉴 줄(yura-chat-entry.ts)이 저장소를 열면 여기서 같은 겉(YuraChatHost — PC 패널 · 모바일 시트)을 그린다. 문서 51b §12-1.
// 유라가 보이는 사람은 yura-float-layer.tsx 가 같은 일을 한다 — 둘이 함께 붙지 않는다(yura-float.tsx 가 하나만 고른다).
import { useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import type { YuraChatSurface } from "@/components/ai/yura-chat/yura-chat-model";
import { selectYuraOpenFor, useYuraChatSession, yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import { focusYuraChatEntry } from "@/components/ai/yura-chat-entry";

const YuraChatHost = dynamic(() => import("@/components/ai/yura-chat/yura-chat-host"), { ssr: false });

export function YuraChatOnly({ surface, owner, manage }: { surface: YuraChatSurface; owner: string; manage: boolean }) {
  const chatOpen = useYuraChatSession(selectYuraOpenFor(owner));
  const refocus = useRef(false);

  // 대시보드 패널을 닫으면 초점이 <body> 로 떨어진다 — 패널을 연 사이드바 줄로 돌려준다(그 사이 다른 곳을 눌렀으면 그대로).
  // 접힌 사이드바는 이 초점으로 펼쳐지지 않는다(`focusYuraChatEntry`).
  const close = useCallback(() => {
    refocus.current = surface === "admin";
    yuraChatStore.close();
  }, [surface]);
  useEffect(() => {
    if (chatOpen || !refocus.current) return;
    refocus.current = false;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    focusYuraChatEntry();
  }, [chatOpen]);

  return chatOpen ? <YuraChatHost surface={surface} manage={manage} onClose={close} /> : null;
}
