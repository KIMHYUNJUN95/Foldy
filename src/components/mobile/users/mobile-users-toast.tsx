"use client";

import { useEffect, useRef } from "react";
import { CircleAlert } from "lucide-react";
import { TaskToast } from "@/components/tasks/task-toast";

/**
 * 모바일 사용자 관리 알림 — 판매 캘린더와 같은 **한 줄 알약**(먹색, 탭 바 위). 2026-10-20 시안 ⑦.
 * - `undo`: 역할 · 상태를 바꾼 뒤 「되돌리기」 + 알약 아래 가는 줄이 6초 동안 줄어든다(줄어드는 동안만 되돌리기).
 * - `done`: 스위치 등 — 스위치가 곧 되돌리기라 글만 2초.
 * - `bad`: 실패 — 빨간 기운 바탕 + 이유, 5초.
 */
export type UsersToast = { id: number; kind: "undo" | "done" | "bad"; text: string; onUndo?: () => void };

const WAIT: Record<UsersToast["kind"], number> = { undo: 6000, done: 2000, bad: 5000 };

export function MobileUsersToast({ toast, undoLabel, onDismiss }: { toast: UsersToast; undoLabel: string; onDismiss: () => void }) {
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);
  const wait = WAIT[toast.kind];
  useEffect(() => {
    const timer = setTimeout(() => onDismissRef.current(), wait);
    return () => clearTimeout(timer);
  }, [wait]);
  // 모양 · 위치 · 움직임(밀어서 치우기 · 사라질 때)은 공용 토스트(`TaskToast` + `useToastMotion`) 하나.
  if (typeof document === "undefined") return null;
  return (
    <TaskToast
      action={toast.kind === "undo" && toast.onUndo ? { label: undoLabel, icon: null, onAction: () => { toast.onUndo?.(); onDismiss(); } } : undefined}
      low
      under
      icon={toast.kind === "bad" ? CircleAlert : undefined}
      lifeMs={toast.kind === "undo" ? wait : undefined}
      message={toast.text}
      onDismiss={onDismiss}
      role={toast.kind === "bad" ? "alert" : "status"}
      tone={toast.kind === "bad" ? "danger" : "neutral"}
    />
  );
}
