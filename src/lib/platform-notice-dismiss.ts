/**
 * Foldy 안내 닫기 저장 — 브라우저 저장소(localStorage) 읽기 · 쓰기 · 청소(0-G G4).
 * 저장소를 인자로 받아 DOM 없이 시험한다. 저장이 막히거나 던져도 화면은 멈추지 않는다.
 */

import { PLATFORM_NOTICE_DISMISS_PREFIX } from "@/lib/platform-notices";

export type DismissStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** 닫은 키만 골라 줄바꿈으로 잇는다(값으로 비교되어 useSyncExternalStore 가 쓸데없이 다시 그리지 않는다). */
export function readDismissedKeys(keys: readonly string[], storage: Pick<Storage, "getItem"> | null, memory: ReadonlySet<string>): string {
  const out: string[] = [];
  for (const key of keys) {
    let hit = memory.has(key);
    if (!hit && storage) {
      try {
        hit = storage.getItem(key) === "1";
      } catch {
        hit = false;
      }
    }
    if (hit) out.push(key);
  }
  return out.join("\n");
}

/** 저장소에 닫기를 쓴다. 던지면 false(이번 화면에서만 닫힘 — 호출한 쪽이 메모리에 기억). */
export function persistDismissedKey(key: string, storage: Pick<Storage, "setItem"> | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}

/** 지금 보이는 안내의 키가 아닌 예전 닫기 키(접두사가 맞는 것만)를 지운다. 지운 개수를 돌려준다. */
export function pruneStaleDismissKeys(currentKeys: ReadonlySet<string>, storage: DismissStorage | null): number {
  if (!storage) return 0;
  try {
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(PLATFORM_NOTICE_DISMISS_PREFIX) && !currentKeys.has(key)) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
    return stale.length;
  } catch {
    return 0;
  }
}
