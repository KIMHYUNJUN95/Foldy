import "server-only";

import { defaultBottomNavTabIds } from "@/config/navigation";
import {
  landingOfMembership,
  listSwitchableOrganizations,
  resolveActiveMembership,
} from "@/lib/active-organization";
import { asOrgTier, computeCapabilities } from "@/lib/capabilities-server";
import { getOrganizationFeatures } from "@/lib/features";
import { identityIncomplete, normalizeIdentityNames } from "@/lib/identity-names";
import { getIdentityRows, type IdentityRows } from "@/lib/identity-rows";
import { legacyRoleForTier } from "@/lib/legacy-role-names";
import { defaultModeForMembership } from "@/lib/onboarding-landing";
import type { AppSession } from "@/lib/session";

/**
 * 세션 조립의 공용 뒷부분 — **누구인지가 이미 확인된 뒤**(웹: 쿠키 토큰, 앱: Bearer 토큰) 회사 · 단계 · 권한 키를 정한다.
 * 쿠키 · 요청 헤더(`next/headers`)를 읽지 않는다. 웹 `getCurrentAppSession()` 과 앱 API 가 이 함수 하나를 같이 써서
 * 회사 · 권한 판정이 두 벌이 되지 않는다. 지원 보기(운영자 읽기 전용)는 여기 없다 — 쿠키 쪽 앞단에만 있다.
 * 설계: docs/planning/23a-rn-r2-design.md §3.
 */

type ActiveMembership = {
  organization_id: string;
  /** 권한 단계(0-J J3) — 권한 판정은 이 칸만 본다. */
  tier: string | null;
  /** 소속 팀 종류(0-J J6c) — 기본 도착 화면. */
  teams: { kind: string } | null;
  /** 임베드로 함께 읽는다 — 별도 왕복을 없애려는 것이다. */
  organizations: { id: string; name: string; status: string } | null;
};

/** 이미 읽어 둔 사용자 행으로 세션을 만든다. 프로필이 없거나 활성 회사 멤버십이 없으면 null. */
export async function assembleAppSession(
  user: { id: string; email?: string | null },
  identity: IdentityRows,
): Promise<AppSession | null> {
  const profile = identity.profile;
  if (!profile) return null;

  // 플랫폼 운영자 여부 — 역할과 섞지 않는다(0-G G1). 회사는 멤버십으로만 정한다.
  const platformOperator = identity.platformAdminRole !== null;

  // 어느 회사인가 — 온보딩 도착과 같은 함수 하나로 정한다(PMS 0-B, `src/lib/active-organization.ts`).
  const resolved = resolveActiveMembership(identity);
  const membership = (resolved?.kind === "membership" ? resolved.membership : null) as ActiveMembership | null;

  // 활성 회사 멤버십이 없으면 세션이 없다 — 운영자도 같다(0-G G1: 가짜 회사 "platform" 없음, 온보딩이 `/ops` 로 보낸다).
  const embedded = membership?.organizations ?? null;
  if (!membership || !embedded) {
    return null;
  }

  // 멤버십에 임베드해 함께 읽어 둔 조직. 별도 왕복이 없다. 회사 status 등 다른 칸은 싣지 않는다.
  const organization = { id: embedded.id, name: embedded.name };

  const orgTier = asOrgTier(membership.tier);

  // 유효 권한 — 멤버십 단계(tier)의 키 묶음(0-J J3, 개인 부여 · 막기 없음). 클라이언트가 스스로 계산하지 않도록 서버가
  // 한 번 계산해 실어 보낸다(`docs/engineering/14-permission-architecture.md` §5).
  //
  // 운영자는 이 회사 활성 멤버라(위에서 멤버십 확인) 모든 키를 갖는다 — DB `has_capability` 와 같은 규칙(0-G G2, `capabilityAllowed`).
  // 모르는 tier 값은 단계 없음 = 권한 없음(잘못 열어 주는 것보다 낫다).
  const capabilities = computeCapabilities(orgTier, platformOperator);

  // 컬럼이 없는 프로젝트(마이그레이션 전)에서는 기본값으로 둔다.
  const bottomNavTabs =
    Array.isArray(profile.bottom_nav_tabs) && profile.bottom_nav_tabs.length > 0
      ? profile.bottom_nav_tabs
      : [...defaultBottomNavTabIds];
  const canGenerateReport = Boolean(profile.can_generate_report);
  // 회사별 기능 스위치(D11) — 회사가 정해진 뒤에만 읽는다(읽기 한 번, 요청당 캐시). 실패 규칙은 `src/lib/features.ts`.
  const enabledFeatures = await getOrganizationFeatures(organization.id);

  return {
    organization,
    user: {
      id: user.id,
      name: profile.name,
      email: user.email ?? "",
      birthDate: profile.birth_date,
      gender: profile.gender,
      phoneNumber: profile.phone_number,
      preferredLanguage: profile.preferred_language,
      role: legacyRoleForTier(orgTier),
      platformOperator,
      orgTier,
      // 기본 도착 화면(팀 종류 → 단계, 0-J J6c) — 대시보드에 들어갈 수 *있는지*는 권한 키 `admin_web.access` 가 따로 정한다.
      preferredMode: defaultModeForMembership(landingOfMembership(membership)),
      bottomNavTabs,
      canGenerateReport,
      identity: normalizeIdentityNames({
        nationality: profile.nationality ?? "",
        nameKo: profile.name_ko ?? "",
        nameJa: profile.name_ja ?? "",
        nameEn: profile.name_en ?? "",
        nameKatakana: profile.name_katakana ?? "",
      }),
      identityIncomplete: identityIncomplete({
        nationality: profile.nationality ?? null,
        name_ko: profile.name_ko ?? null,
        name_ja: profile.name_ja ?? null,
        name_en: profile.name_en ?? null,
        name_katakana: profile.name_katakana ?? null,
      }),
    },
    capabilities,
    switchableOrganizations: listSwitchableOrganizations(identity),
    enabledFeatures,
    supportMode: null,
  };
}

/**
 * 확인된 사용자 id · 이메일만으로 세션을 만든다(앱 Bearer API). 사용자 행은 `user_id` 로만 읽는다.
 * 권한 표를 못 읽으면 던진다(`getIdentityRows` — 닫힌 쪽) — 부르는 쪽이 「잠깐 뒤 다시」로 답한다.
 */
export async function buildAppSessionForUser(input: { userId: string; email?: string | null }): Promise<AppSession | null> {
  const identity = await getIdentityRows(input.userId);
  return assembleAppSession({ id: input.userId, email: input.email }, identity);
}
