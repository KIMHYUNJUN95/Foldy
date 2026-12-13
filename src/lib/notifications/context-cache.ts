import type { LoadedRecipientContext } from "@/lib/notifications/engine-server";

/**
 * 한 번의 실행(크론 · 일괄 알림) 안에서만 쓰는 받는 사람 재료 캐시 — 회사 · 사건 키 → 읽기 한 번(쿼리 ~9개).
 * 실행마다 새로 만들고 오래 들고 있지 않는다(멤버 · 설정이 바뀌어도 다음 실행이 새로 읽는다).
 */
export type RecipientContextCache = Map<string, Promise<LoadedRecipientContext>>;

export function createRecipientContextCache(): RecipientContextCache {
  return new Map();
}
