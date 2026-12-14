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

/**
 * 닫기 쿠키 — 서버가 「닫은 안내」를 알아 첫 그림부터 띠 유무를 정하게 한다(0-G G5 결정 1: 클라이언트 localStorage 만 읽던 때는
 * 첫 그림에 안 그렸다가 붙은 뒤 띠가 나타나 화면이 밀렸다). localStorage 는 그대로 두고(옛 닫기 · 저장소 우선) 쿠키를 같이 쓴다.
 * 값 = 닫은 키들을 줄바꿈으로 이은 글자(URI 인코딩), 최근 12개만. 사람 · 회사 비밀이 아니라 안내 id + 고친 시각뿐이다.
 */
export const PLATFORM_NOTICE_DISMISS_COOKIE = "foldy-notice-dismissed";
const DISMISS_COOKIE_MAX_KEYS = 12;
const DISMISS_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function parseDismissCookieValue(raw: string | null | undefined): Set<string> {
  if (!raw) return new Set();
  let text: string;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return new Set();
  }
  return new Set(text.split("\n").filter((key) => key.startsWith(PLATFORM_NOTICE_DISMISS_PREFIX)));
}

export function buildDismissCookie(keys: Iterable<string>): string {
  const list = [...keys].slice(-DISMISS_COOKIE_MAX_KEYS);
  return `${PLATFORM_NOTICE_DISMISS_COOKIE}=${encodeURIComponent(list.join("\n"))}; Path=/; Max-Age=${DISMISS_COOKIE_MAX_AGE}; SameSite=Lax`;
}

function readCookieKeys(cookieHeader: string): Set<string> {
  const part = cookieHeader.split("; ").find((c) => c.startsWith(`${PLATFORM_NOTICE_DISMISS_COOKIE}=`));
  return parseDismissCookieValue(part?.slice(PLATFORM_NOTICE_DISMISS_COOKIE.length + 1));
}

/** 닫은 키들을 쿠키에 합쳐 쓴다(이미 있으면 그대로). `document` 모양만 받아 DOM 없이 시험한다. */
export function addDismissKeysToCookie(doc: { cookie: string }, keys: readonly string[]): void {
  try {
    const current = readCookieKeys(doc.cookie);
    const before = current.size;
    for (const key of keys) {
      current.delete(key); // 맨 뒤(최근)로 옮긴다.
      current.add(key);
    }
    if (keys.length === 0 || (current.size === before && keys.every((k) => readCookieKeys(doc.cookie).has(k)))) return;
    doc.cookie = buildDismissCookie(current);
  } catch {
    /* 쿠키가 막히면 localStorage 만으로 — 다음 그림에서 한 번 밀릴 뿐 화면은 멈추지 않는다. */
  }
}
