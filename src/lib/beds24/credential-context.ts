import { AsyncLocalStorage } from "node:async_hooks";

import { getOptionalBeds24ApiEnv } from "@/lib/env";

/**
 * Beds24 연결별 자격 범위(PMS 0-C-2b-1) — 문서 17b-0C 「0-C-2b-1 구현」.
 *
 * 크론 · 발송이 회사 연결 하나를 돌 때 `withBeds24Credential` 로 감싸면, 그 안의 모든 Beds24 호출이
 * 그 연결의 토큰 · 주소 · 크레딧 열쇠(`integration:<id>`) · 잠금 · 쿨다운 · 계정 크레딧 이름(`<이름>:<id>`)을 쓴다.
 * 범위 밖(지금 env 토큰 경로)은 한 글자도 바뀌지 않는다 — 우리 회사가 연결 줄로 옮기기 전까지 그대로 돈다.
 *
 * 토큰은 `resolveToken` 안에서만 다룬다 — 이 범위 값 자체에는 토큰을 담지 않는다.
 * `server-only` 를 import 하지 않는다(Beds24 호출 모듈을 읽는 기존 테스트가 많다 — credit-ledger 와 같은 이유).
 */

export type Beds24TokenState = { ok: true; token: string } | { ok: false; skipped: string };

export type Beds24Credential = {
  organizationId: string;
  integrationId: string;
  baseUrl: string;
  resolveToken: () => Promise<Beds24TokenState>;
};

type Beds24ApiEnv = NonNullable<ReturnType<typeof getOptionalBeds24ApiEnv>>;

const storage = new AsyncLocalStorage<Beds24Credential>();

export function withBeds24Credential<T>(credential: Beds24Credential, fn: () => Promise<T>): Promise<T> {
  return storage.run(credential, fn);
}

export function currentBeds24Credential(): Beds24Credential | undefined {
  return storage.getStore();
}

/**
 * env 를 읽던 자리의 대체. 범위 안이면 연결 주소(토큰 칸은 비움 — 토큰은 `currentBeds24Credential().resolveToken()` 로만),
 * 범위 밖이면 `getOptionalBeds24ApiEnv()` 그대로.
 */
export function currentBeds24ApiEnv(): Beds24ApiEnv | null {
  const credential = storage.getStore();
  if (credential) return { baseUrl: credential.baseUrl, accessToken: null, refreshToken: null };
  return getOptionalBeds24ApiEnv();
}

/** `beds24_sync_locks` 이름 — 범위 안이면 `<이름>:<연결 id>`(0012 check: right(name,37) = ':'||integration_id). */
export function beds24ScopedName(name: string): string {
  const credential = storage.getStore();
  return credential ? `${name}:${credential.integrationId}` : name;
}
