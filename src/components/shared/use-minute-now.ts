"use client";

import { useMemo, useSyncExternalStore } from "react";

/**
 * 분이 바뀌는 순간에 맞춰 다시 그리는 「지금」(세계 시각 · 손님 현지 시각, 2026-11-29).
 *
 * 화면 여러 곳이 같은 시계 하나를 나눠 쓴다 — 다음 분 경계까지 `setTimeout` 한 번, 탭이 다시 보이면 바로 맞춘다
 * (숨은 탭은 타이머가 늦게 돈다). 서버 그림 · 붙기 전 첫 그림은 `null` — 서버와 브라우저 시각이 달라
 * hydration 이 어긋나지 않게, 시각 자리는 비워 둔다.
 */

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function currentMinute(): number {
  return Math.floor(Date.now() / 60_000);
}

function emit() {
  for (const listener of listeners) listener();
}

function schedule() {
  if (timer) clearTimeout(timer);
  // 경계 바로 뒤(+30ms)에 깨어나야 새 분을 읽는다 — 경계보다 일찍 깨면 같은 분을 한 번 더 그린다.
  timer = setTimeout(() => {
    emit();
    schedule();
  }, 60_000 - (Date.now() % 60_000) + 30);
}

function onVisible() {
  if (document.visibilityState !== "visible") return;
  emit();
  schedule();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    schedule();
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer) clearTimeout(timer);
      timer = null;
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

const serverSnapshot = () => null;

/** 테스트용 — 타이머 · 구독 해제를 훅 없이 확인한다. */
export const minuteClockForTest = { subscribe, currentMinute };

export function useMinuteNow(): Date | null {
  const minute = useSyncExternalStore<number | null>(subscribe, currentMinute, serverSnapshot);
  return useMemo(() => (minute === null ? null : new Date(minute * 60_000)), [minute]);
}
