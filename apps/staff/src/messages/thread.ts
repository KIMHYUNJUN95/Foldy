// 열린 대화 — 다시 읽은 값 합치기 · 같은 대화 읽기 하나로 · 사진 주소 만료. 순수 로직.
import type { AppGuestMessage, AppGuestThread } from '../core/contract';

import { keepIfSame } from './same';

/** 사진이 「같은 사진 · 같은 상태」인가 — 서명 주소는 읽을 때마다 새로 나와서 비교에서 뺀다(그대로 두면 다시 받느라 깜빡인다). */
function sameImages(a: AppGuestMessage['images'], b: AppGuestMessage['images']): boolean {
  if (a.length !== b.length) return false;
  return a.every((image, index) => {
    const other = b[index];
    return image.sourceUrl === other.sourceUrl && image.stored === other.stored && image.unavailable === other.unavailable;
  });
}

function mergeMessage(prev: AppGuestMessage | undefined, next: AppGuestMessage, freshMedia: boolean): AppGuestMessage {
  if (!prev) return next;
  const candidate = !freshMedia && sameImages(prev.images, next.images) ? { ...next, images: prev.images } : next;
  return keepIfSame(prev, candidate);
}

/**
 * 조용히 다시 읽은 대화를 지금 것에 합친다 — 그대로인 말 · 예약 · 자동 안내는 같은 객체. 바뀐 것이 없으면 `prev` 그대로.
 * `freshMedia`: 들고 있던 사진 주소가 만료됐다 — 새 주소로 바꾼다.
 */
export function mergeThread(prev: AppGuestThread | null, next: AppGuestThread, options: { freshMedia?: boolean } = {}): AppGuestThread {
  if (!prev || prev.conversation.id !== next.conversation.id) return next;
  const prevMessages = new Map(prev.messages.map((message) => [message.id, message]));
  const messages = next.messages.map((message) => mergeMessage(prevMessages.get(message.id), message, !!options.freshMedia));
  const sameMessages = messages.length === prev.messages.length && messages.every((message, index) => message === prev.messages[index]);
  const merged: AppGuestThread = {
    conversation: keepIfSame(prev.conversation, next.conversation),
    messages: sameMessages ? prev.messages : messages,
    reservation: keepIfSame(prev.reservation, next.reservation),
    sendEnabled: next.sendEnabled,
    autoRuns: keepIfSame(prev.autoRuns, next.autoRuns),
    links: keepIfSame(prev.links, next.links),
    resolvedDraft: keepIfSame(prev.resolvedDraft, next.resolvedDraft),
    openHandoff: keepIfSame(prev.openHandoff ?? null, next.openHandoff ?? null),
  };
  const unchanged =
    merged.conversation === prev.conversation &&
    merged.messages === prev.messages &&
    merged.reservation === prev.reservation &&
    merged.sendEnabled === prev.sendEnabled &&
    merged.autoRuns === prev.autoRuns &&
    merged.links === prev.links &&
    merged.resolvedDraft === prev.resolvedDraft &&
    merged.openHandoff === (prev.openHandoff ?? null);
  return unchanged ? prev : merged;
}

/** 만료 직전에 받기 시작한 사진이 중간에 끊기지 않게 이만큼 일찍 만료로 본다. */
export const MEDIA_EXPIRY_MARGIN_MS = 60_000;

/** 응답의 사진 주소가 끝났는가. 읽을 수 없는 시각이면 끝난 것으로 본다(다시 읽는 쪽이 안전하다). */
export function mediaExpired(mediaExpiresAt: string | null, nowMs: number): boolean {
  if (!mediaExpiresAt) return false;
  const at = Date.parse(mediaExpiresAt);
  return !Number.isFinite(at) || nowMs >= at - MEDIA_EXPIRY_MARGIN_MS;
}

/**
 * 같은 열쇠의 읽기가 진행 중이면 새로 보내지 않고 그 약속을 같이 기다린다. 진행 중에 또 불리면 끝난 뒤 한 번 더 읽고,
 * 마지막 읽기만 `apply` 한다. `isCurrent(key)` 가 거짓이면(다른 대화 · 다른 세대) 반영하지 않고 끝낸다.
 */
export function createKeyedSingleFlight<K, T>(
  fetch: (key: K) => Promise<T>,
  apply: (key: K, result: T) => void,
  isCurrent: (key: K) => boolean,
): (key: K) => Promise<void> {
  let flight: { key: K; again: boolean; promise: Promise<void> } | null = null;
  return (key) => {
    if (flight && flight.key === key) {
      flight.again = true;
      return flight.promise;
    }
    const entry: { key: K; again: boolean; promise: Promise<void> } = { key, again: false, promise: Promise.resolve() };
    flight = entry;
    entry.promise = (async () => {
      try {
        do {
          entry.again = false;
          let result: T;
          try {
            result = await fetch(key);
          } catch {
            return;
          }
          if (!isCurrent(key)) return;
          if (!entry.again) apply(key, result);
        } while (entry.again);
      } finally {
        if (flight === entry) flight = null;
      }
    })();
    return entry.promise;
  };
}
