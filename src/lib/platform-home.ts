// 기본 회사(PLATFORM_HOME) — env 에 있는 우리 회사 하나만 예전 env 설정(Slack 웹훅 · 자동화 env 채널 등)을 쓸 수 있다.
// 설계: docs/engineering/17-multi-tenant-foundation.md §2-2 · 17-appendix/17a-0ABE.md 「(나)」. 판정은 이 파일 하나뿐이다.
//
//   * PLATFORM_HOME_ORGANIZATION_ID 가 기준.
//   * 비었고 옛 이름 AUTOMATION_ENV_CHANNELS_ORG_ID(2026-12-03 자동화 점검이 만든 같은 뜻의 값)가 있으면 넘어가는 동안만 그 값 —
//     운영 Vercel 을 PLATFORM 으로 옮긴 뒤 옛 값을 지운다(docs/engineering/07-environment-setup.md). 경고 한 번.
//   * 두 값이 다르면 닫힘(null) — 어느 쪽이 맞는지 모르니 아무 회사도 env 를 타지 않는다. 경고 한 번.
//   * 둘 다 비면 null(닫힘). 예전 BEDS24_DEFAULT_ORGANIZATION_ID 대체는 0-C-2a 에서 뺐다.
//   * 고른 값이 UUID 모양이 아니면 닫힘(null) — 잘못 붙여 넣은 값으로 env 경로가 열리지 않게. 경고 한 번.
//   * 'platform'(플랫폼 관리자 가상 회사) · 빈 값은 기본 회사가 아니다.
//   * 로그에 회사 id 값을 싣지 않는다.
//   * `server-only` 를 import 하지 않는다 — Beds24 마지막 문(`credit-ledger.ts`)이 읽고, 그 모듈을 읽는 시험이 많다(같은 이유:
//     `credit-ledger.ts` · `env-adopt-guard.ts`). 비밀 없이 env 의 회사 id 만 읽는다.

type Env = Record<string, string | undefined>;

type WarningKind = "legacy" | "mismatch" | "missing" | "invalid";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const warned = new Set<WarningKind>();

function warnOnce(kind: WarningKind, log: () => void): void {
  if (warned.has(kind)) return;
  warned.add(kind);
  log();
}

function pickPlatformHomeOrganizationId(env: Env): string | null {
  const primary = env.PLATFORM_HOME_ORGANIZATION_ID?.trim() || null;
  const legacy = env.AUTOMATION_ENV_CHANNELS_ORG_ID?.trim() || null;
  if (primary && legacy && primary !== legacy) {
    warnOnce("mismatch", () =>
      console.error("[platform-home] PLATFORM_HOME_ORGANIZATION_ID 와 AUTOMATION_ENV_CHANNELS_ORG_ID 가 다름 — env 경로 닫힘"),
    );
    return null;
  }
  if (primary) return primary;
  if (legacy) {
    warnOnce("legacy", () =>
      console.warn("[platform-home] PLATFORM_HOME_ORGANIZATION_ID 없음 — 옛 이름 AUTOMATION_ENV_CHANNELS_ORG_ID 를 대신 씀(옮긴 뒤 옛 값 지우기)"),
    );
    return legacy;
  }
  warnOnce("missing", () => console.error("[platform-home] PLATFORM_HOME_ORGANIZATION_ID 없음 — env 경로 닫힘"));
  return null;
}

export function getPlatformHomeOrganizationId(env: Env = process.env): string | null {
  const picked = pickPlatformHomeOrganizationId(env);
  if (picked && !UUID_PATTERN.test(picked)) {
    warnOnce("invalid", () => console.error("[platform-home] 기본 회사 값이 UUID 모양이 아님 — env 경로 닫힘"));
    return null;
  }
  return picked;
}

export function isPlatformHomeOrganization(organizationId: string | null | undefined, env: Env = process.env): boolean {
  if (!organizationId || organizationId === "platform") return false;
  const home = getPlatformHomeOrganizationId(env);
  return home !== null && home === organizationId;
}

/** 시험 전용 — 「한 번만 경고」 상태를 되돌린다. */
export function resetPlatformHomeWarningForTests(): void {
  warned.clear();
}
