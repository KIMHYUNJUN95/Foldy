"use client";

// 같은 화면에 열린 목록과 대화가 어느 한쪽의 조회 권한 거절을 함께 반영한다.
const listeners = new Set<() => void>();
export function onInboxDenied(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyInboxDenied() {
  for (const listener of listeners) listener();
}
