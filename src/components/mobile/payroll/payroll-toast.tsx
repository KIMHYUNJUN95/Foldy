"use client";

import { useEffect, useRef } from "react";
import { CircleAlert } from "lucide-react";
import { TaskToast } from "@/components/tasks/task-toast";

/** 급여 준비 알림 — 한 줄 먹색 알약. `undo` 는 6초 · 줄어드는 줄, `done` 2초, `bad` 5초(빨간 기운). 모양은 사용자 관리와 같은 가족. */
export type PayrollToastState = { id: number; kind: "undo" | "done" | "bad"; text: string; onUndo?: () => void };

const WAIT: Record<PayrollToastState["kind"], number> = { undo: 6000, done: 2000, bad: 5000 };

export function PayrollToast({ toast, undoLabel, onDismiss }: { toast: PayrollToastState; undoLabel: string; onDismiss: () => void }) {
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  const wait = WAIT[toast.kind];
  useEffect(() => {
    const timer = setTimeout(() => dismissRef.current(), wait);
    return () => clearTimeout(timer);
  }, [wait]);
  // 모양 · 위치 · 움직임(밀어서 치우기 · 사라질 때)은 공용 토스트(`TaskToast` + `useToastMotion`) 하나.
  if (typeof document === "undefined") return null;
  return (
    <TaskToast
      action={toast.kind === "undo" && toast.onUndo ? { label: undoLabel, icon: null, onAction: () => { toast.onUndo?.(); onDismiss(); } } : undefined}
      elevated
      low
      icon={toast.kind === "bad" ? CircleAlert : undefined}
      lifeMs={toast.kind === "undo" ? wait : undefined}
      message={toast.text}
      onDismiss={onDismiss}
      role={toast.kind === "bad" ? "alert" : "status"}
      tone={toast.kind === "bad" ? "danger" : "neutral"}
    />
  );
}
