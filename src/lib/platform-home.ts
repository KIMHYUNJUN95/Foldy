// 기본 회사(PLATFORM_HOME) — env 에 있는 우리 회사 하나만 예전 env 설정(Slack 웹훅 등)을 쓸 수 있다.
// 설계: docs/engineering/17-multi-tenant-foundation.md §2-2 · 17-appendix/17a-0ABE.md 「(나)」.
//
//   * PLATFORM_HOME_ORGANIZATION_ID 만 본다. 예전 BEDS24_DEFAULT_ORGANIZATION_ID 대체는 0-C-2a 에서 뺐다 —
//     운영 Vercel 에 PLATFORM_HOME_ORGANIZATION_ID 를 넣은 뒤 배포(docs/engineering/07-environment-setup.md).
//   * 비면 null(닫힘) — 어느 회사도 env 를 타지 않는다. 오류 로그는 한 번만.
//   * 'platform'(플랫폼 관리자 가상 회사) · 빈 값은 기본 회사가 아니다.

import "server-only";

type Env = Record<string, string | undefined>;

let warned = false;

export function getPlatformHomeOrganizationId(env: Env = process.env): string | null {
  const primary = env.PLATFORM_HOME_ORGANIZATION_ID?.trim();
  if (primary) return primary;
  if (!warned) {
    warned = true;
    console.error("[platform-home] PLATFORM_HOME_ORGANIZATION_ID 없음 — env 경로 닫힘");
  }
  return null;
}

export function isPlatformHomeOrganization(organizationId: string | null | undefined, env: Env = process.env): boolean {
  if (!organizationId || organizationId === "platform") return false;
  const home = getPlatformHomeOrganizationId(env);
  return home !== null && home === organizationId;
}

/** 시험 전용 — 「한 번만 경고」 상태를 되돌린다. */
export function resetPlatformHomeWarningForTests(): void {
  warned = false;
}
