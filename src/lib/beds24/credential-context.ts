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

/**
 * env 범위 — 기본 회사가 env 토큰으로 도는 중(`runAsBeds24Env` 만 건다). `beds24Fetch` 의 마지막 문은 hint 가 아니라 이 표시로
 * 회사를 판정한다(PMS 0-C-2b-2 마지막 수정 1a) — 범위가 없는 env 호출은 「회사 모름」.
 */
type Beds24EnvScope = { envOrganizationId: string };

const storage = new AsyncLocalStorage<Beds24Credential | Beds24EnvScope>();

function credentialOf(store: Beds24Credential | Beds24EnvScope | undefined): Beds24Credential | undefined {
  return store && !("envOrganizationId" in store) ? store : undefined;
}

export function withBeds24Credential<T>(credential: Beds24Credential, fn: () => Promise<T>): Promise<T> {
  return storage.run(credential, fn);
}

/**
 * env 범위로 돈다(PMS 0-C-2b-2 수정 C · 마지막 수정 1a) — 바깥 연결 범위를 대신하므로 바깥 연결의 토큰 · 잠금 이름 · 쿨다운이
 * env 경로 안으로 새지 않는다. 직접 부르지 말고 `runAsBeds24Env`(credit-ledger)를 쓴다 — 사용량 회사도 같이 맞춘다.
 */
export function withBeds24EnvScope<T>(organizationId: string, fn: () => Promise<T>): Promise<T> {
  return storage.run({ envOrganizationId: organizationId }, fn);
}

/** 지금 env 범위의 회사(없으면 null — 연결 범위이거나 범위 없음). */
export function currentBeds24EnvOrganizationId(): string | null {
  const store = storage.getStore();
  return store && "envOrganizationId" in store ? store.envOrganizationId : null;
}

export function currentBeds24Credential(): Beds24Credential | undefined {
  return credentialOf(storage.getStore());
}

/**
 * env 를 읽던 자리의 대체. 범위 안이면 연결 주소(토큰 칸은 비움 — 토큰은 `currentBeds24Credential().resolveToken()` 로만),
 * 범위 밖이면 `getOptionalBeds24ApiEnv()` 그대로.
 */
export function currentBeds24ApiEnv(): Beds24ApiEnv | null {
  const credential = currentBeds24Credential();
  if (credential) return { baseUrl: credential.baseUrl, accessToken: null, refreshToken: null };
  return getOptionalBeds24ApiEnv();
}

/** `beds24_sync_locks` 이름 — 범위 안이면 `<이름>:<연결 id>`(0012 check: right(name,37) = ':'||integration_id). */
export function beds24ScopedName(name: string): string {
  const credential = currentBeds24Credential();
  return credential ? `${name}:${credential.integrationId}` : name;
}
