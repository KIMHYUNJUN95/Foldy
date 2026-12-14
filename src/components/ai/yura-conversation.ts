"use client";

/**
 * 답장 칸의 유라 표정 ↔ 떠 있는 유라 사이 작은 저장소(한 화면에 대화 하나).
 * 대화가 열려 있으면 떠 있는 유라가 그 대화의 표정을 따른다 — 표시만(대화별 AI 끄기 · 넘기기는 51a 묶음 D).
 */

import { useSyncExternalStore } from "react";
import type { YuraState } from "@/components/ai/yura-art";

type YuraConversationUi = { active: boolean; status: YuraState };

const INITIAL: YuraConversationUi = { active: false, status: "idle" };

let ui: YuraConversationUi = INITIAL;
const listeners = new Set<() => void>();

export function setYuraConversation(next: YuraConversationUi) {
  if (ui.active === next.active && ui.status === next.status) return;
  ui = next;
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useYuraConversation(): YuraConversationUi {
  return useSyncExternalStore(
    subscribe,
    () => ui,
    () => INITIAL,
  );
}
