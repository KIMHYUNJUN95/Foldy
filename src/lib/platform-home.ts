// 기본 회사(PLATFORM_HOME) — env 에 있는 우리 회사 하나만 예전 env 설정(Slack 웹훅 등)을 쓸 수 있다.
// 설계: docs/engineering/17-multi-tenant-foundation.md §2-2 · 17-appendix/17a-0ABE.md 「(나)」.
//
//   * PLATFORM_HOME_ORGANIZATION_ID 가 기준. 비어 있으면 BEDS24_DEFAULT_ORGANIZATION_ID 로 대체한다
//     (운영 Vercel 에 이미 있는 값 — 새 env 를 넣기 전에도 Haru 동작이 끊기지 않게).
//     **이 대체는 임시다** — 운영 Vercel 에 PLATFORM_HOME_ORGANIZATION_ID 를 넣은 뒤 지운다(운영 적용 전 필수 단계,
//     docs/engineering/07-environment-setup.md 「Slack 연결(회사별)」).
//   * 둘 다 비면 null(닫힘) — 어느 회사도 env 를 타지 않는다. 오류 로그는 한 번만.
//   * 'platform'(플랫폼 관리자 가상 회사) · 빈 값은 기본 회사가 아니다.

import "server-only";

type Env = Record<string, string | undefined>;

let warned = false;

export function getPlatformHomeOrganizationId(env: Env = process.env): string | null {
  const primary = env.PLATFORM_HOME_ORGANIZATION_ID?.trim();
  if (primary) return primary;
  const fallback = env.BEDS24_DEFAULT_ORGANIZATION_ID?.trim();
  if (fallback) return fallback;
  if (!warned) {
    warned = true;
    console.error("[platform-home] PLATFORM_HOME_ORGANIZATION_ID · BEDS24_DEFAULT_ORGANIZATION_ID 모두 없음 — env 경로 닫힘");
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
