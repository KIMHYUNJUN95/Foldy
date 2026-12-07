/**
 * 브랜드 타입 `OrganizationId` (PMS 0-F, 문서 17 §3-3 1번).
 *
 * 「확인된 조직 id」 — 아무 문자열이나 조직 조건에 넣지 못하게 한다. 만들 수 있는 곳은 세 군데뿐이다:
 *  1. 확인된 세션: `sessionOrganizationId(session)` — `getCurrentAppSession()` · 관리자 세션이 돌려준 세션.
 *  2. 플랫폼 크론: `forEachOrganization()` — DB 에서 읽은 활성 조직.
 *  3. 연결(0-C `withBeds24Credential` 등): 연결 행에서 읽은 조직 — 그 길을 옮길 때 `trustOrganizationId` 를 쓴다.
 * `trustOrganizationId` 를 가져오는 파일은 가드 테스트(`org-scoped-queries.test.ts`)가 목록으로 묶는다.
 */

import type { AppSession } from "@/lib/session";

declare const organizationIdBrand: unique symbol;

export type OrganizationId = string & { readonly [organizationIdBrand]: "OrganizationId" };

/** 플랫폼 전용 세션이 쓰는 가짜 조직 id(`src/lib/session.ts`). 조직 데이터 조건에 쓰면 안 된다. */
const PLATFORM_PSEUDO_ORGANIZATION_ID = "platform";

/**
 * 신뢰 경로 전용 — 세션 · 연결 · 크론이 DB 에서 확인한 값에만 쓴다. 사용자 입력(폼 · 몸통 · 주소)에 쓰지 않는다.
 * 가져올 수 있는 파일은 가드 테스트가 제한한다.
 */
export function trustOrganizationId(value: string): OrganizationId {
  if (typeof value !== "string" || value.trim() === "" || value === PLATFORM_PSEUDO_ORGANIZATION_ID) {
    throw new TypeError("trustOrganizationId: 조직 id 가 비었거나 플랫폼 가짜 id 다");
  }
  return value as OrganizationId;
}

/**
 * 확인된 세션의 조직 id. 조직이 없는(플랫폼 전용) 세션은 null — 호출부가 `forbidden` 으로 돌린다.
 * 실제 세션 타입(`AppSession` 의 `organization`)만 받는다 — 아무 `{ organization: { id } }` 모양으로 브랜드를 만들지 못하게.
 */
export function sessionOrganizationId(session: Pick<AppSession, "organization">): OrganizationId | null {
  const id = session.organization.id;
  if (!id || id === PLATFORM_PSEUDO_ORGANIZATION_ID) return null;
  return trustOrganizationId(id);
}
