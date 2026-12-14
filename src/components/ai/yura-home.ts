"use client";

/**
 * 떠 있는 유라의 자리(「집」) — 저장하지 않고 이 문서의 모듈 값에만(2026-12-14 사용자 결정).
 * 화면 전환 · 셸 재마운트 · 앱이 뒤로 갔다 돌아와도 그대로, 새로 고침 · 새 탭 · 앱 다시 열기면 오른쪽 아래 구석부터.
 * 로그인 세션 단위 — 주인(`사람:화면 종류`)이 다르면 첫 렌더부터 없음으로 읽고, 로그인 화면이 뜨면(로그아웃 · 다시 로그인의 길목) 비운다.
 * 로그인 화면은 이 작은 파일만 불러온다(유라 본체 · 규칙은 안 따라온다).
 */

import { useSyncExternalStore } from "react";
import type { YuraHome } from "@/components/ai/yura-float-model";

let current: { owner: string; value: YuraHome } | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 이 주인의 자리 — 다른 사람 · 다른 화면 종류의 자리는 없음(구석)으로. */
export function readYuraHome(owner: string): YuraHome | null {
  return current && current.owner === owner ? current.value : null;
}

export function setYuraHome(owner: string, value: YuraHome | null) {
  current = value ? { owner, value } : null;
  emit();
}

/** 로그인 화면 — 다음에 누가 들어오든(같은 사람이 다시 로그인해도) 구석부터. */
export function clearYuraHome() {
  if (!current) return;
  current = null;
  emit();
}

export function useYuraHome(owner: string): YuraHome | null {
  return useSyncExternalStore(subscribe, () => readYuraHome(owner), () => null);
}
