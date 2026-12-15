"use client";

/**
 * 떠 있는 유라 개인 설정 — 사람 · 화면 종류마다, 이 기기의 localStorage(키 `yuraPrefsKey`, 말 거는 횟수 · 오늘 숨김만). 규칙은 `yura-float-model.ts`.
 * 자리(「집」)는 저장하지 않는다 — `yura-home.ts`(문서 하나 · 로그인 세션 하나 동안만).
 */

import { useSyncExternalStore } from "react";
import {
  YURA_DEFAULT_PREFS,
  parseYuraPrefs,
  yuraPrefsKey,
  type YuraStoredPrefs,
  type YuraSurface,
} from "@/components/ai/yura-float-model";

export type YuraFloatPrefs = YuraStoredPrefs & { hidden: boolean };

const DEFAULTS: YuraFloatPrefs = { ...YURA_DEFAULT_PREFS, hidden: false };

let storageKey: string | null = null;
let prefs: YuraFloatPrefs = DEFAULTS;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

function withHidden(next: YuraStoredPrefs): YuraFloatPrefs {
  return { ...next, hidden: next.hiddenUntil > Date.now() };
}

/** 「오늘은 숨기기」가 끝나는 순간 풀리게 — 타이머(기기가 자면 늦을 수 있어 창이 돌아올 때도 다시 본다) + 읽을 때 날짜 비교. */
let wakeTimer: ReturnType<typeof setTimeout> | null = null;
function refreshHidden(): boolean {
  if (prefs.hidden && prefs.hiddenUntil <= Date.now()) {
    prefs = withHidden(prefs);
    return true;
  }
  return false;
}
function scheduleWake() {
  if (wakeTimer !== null) clearTimeout(wakeTimer);
  wakeTimer = null;
  if (!prefs.hidden) return;
  // setTimeout 한도(약 24.8일) 안 — 자정까지는 늘 하루 미만.
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    if (refreshHidden()) emit();
    else scheduleWake();
  }, Math.min(Math.max(prefs.hiddenUntil - Date.now(), 0) + 50, 2 ** 31 - 1));
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (refreshHidden()) emit();
  });
}

function save() {
  if (!storageKey) return;
  try {
    const { freq, hiddenUntil } = prefs;
    window.localStorage.setItem(storageKey, JSON.stringify({ freq, hiddenUntil }));
  } catch {
    /* 저장이 막힌 기기(사생활 모드 등) — 이번 화면에서만 기억한다 */
  }
}

/** 셸이 부른다 — 사람이 바뀌면 그 사람 값으로 갈아 끼운다. 같은 사람이면 자정이 지난 숨김만 푼다. */
export function initYuraFloatPrefs(userId: string, surface: YuraSurface) {
  const key = yuraPrefsKey(userId, surface);
  if (storageKey === key) {
    if (refreshHidden()) emit();
    return;
  }
  storageKey = key;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    raw = null;
  }
  const { hadPosition, ...parsed } = parseYuraPrefs(raw);
  prefs = withHidden(parsed);
  // 예전 버전이 남긴 자리(side · lift)는 지운다 — 들어올 때는 늘 구석에서.
  if (hadPosition) save();
  scheduleWake();
  emit();
}

export function setYuraFloatPrefs(patch: Partial<YuraStoredPrefs>) {
  const { hidden: _hidden, ...rest } = prefs;
  void _hidden;
  prefs = withHidden({ ...rest, ...patch });
  save();
  scheduleWake();
  emit();
}

/** 「오늘은 숨기기」 풀기 — 토스트 「되돌리기」 · 셸 메뉴 · 대시보드 사이드바 「유라 다시 보이기」가 같이 쓴다. */
export function showYuraAgain() {
  setYuraFloatPrefs({ hiddenUntil: 0 });
}

/** 이 기기의 오늘 자정(「오늘은 숨기기」 끝). */
export function endOfLocalDay(): number {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useYuraFloatPrefs(): YuraFloatPrefs {
  return useSyncExternalStore(
    subscribe,
    () => {
      // 읽는 중(렌더 중)엔 알리지 않고, 바뀌었으면 마이크로태스크로 알린다.
      if (refreshHidden()) queueMicrotask(emit);
      return prefs;
    },
    () => DEFAULTS,
  );
}
