import { AsyncLocalStorage } from "node:async_hooks";
import type { YuraCard } from "./proposal-model";

/**
 * 「지금 유라 확인 카드로 도는 중」(문서 51c §6-3). 읽는 곳은 둘이다.
 * - 활동 로그를 쓰는 한 곳(`src/lib/activity-log.ts`): 이 회사 · 이 사람의 줄에만 `via` 를 채운다.
 * - 세션(`getCurrentAppSession`): 카드를 누른 회사 · 사람이 아니면 세션을 주지 않는다 — 마지막 확인 뒤 회사를 바꿔도 다른 회사에서 실행되지 않는다.
 * 서버 액션을 하나씩 고치지 않는다. 응답 뒤의 일(`after`)에도 이어진다 — Next 가 등록 때의 맥락을 붙잡아 돌린다.
 * 닿지 않는 곳: 활동 로그를 SQL 함수 안에서 직접 넣는 조작(문서 57 §5).
 */
export type YuraActionScope = {
  organizationId: string;
  userId: string;
  via: "yura" | "yura_undo";
  /** 제안 번호 → `audit_logs.via_ref`. */
  ref: string;
  /** 로그 줄에 남기는 카드 요약 — 제안은 30일 뒤 지워지므로. `fields` 는 도구가 고른 칸(`log: true`)만. */
  card: { copy: string; proposed_at: string; fields?: YuraCard["fields"] };
  /** 이 실행 안에서 세션을 준 적이 있다. */
  granted?: boolean;
  /** 세션을 주지 않았다면 그 까닭. */
  denied?: "company_changed" | "no_permission";
};

const storage = new AsyncLocalStorage<YuraActionScope>();

export const runAsYuraAction = <T>(scope: YuraActionScope, fn: () => Promise<T>): Promise<T> => storage.run(scope, fn);
export const currentYuraAction = (): YuraActionScope | undefined => storage.getStore();

/** 이 실행의 회사 · 사람과 같은 세션만 준다. 맥락 밖(보통 요청)에서는 받은 그대로다. */
export function yuraScopedSession<T extends { organization: { id: string }; user: { id: string } }>(session: T | null): T | null {
  const scope = storage.getStore();
  if (!scope) return session;
  if (session?.organization.id === scope.organizationId && session.user.id === scope.userId) {
    scope.granted = true;
    return session;
  }
  scope.denied = session ? "company_changed" : "no_permission";
  return null;
}
