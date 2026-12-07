import { cache } from "react";
import type { Capability, CapabilityEffect } from "@/config/capabilities";
import { DEFAULT_ENABLED_FEATURES, FEATURE_KEYS, type FeatureKey } from "@/config/features";
import { defaultBottomNavTabIds } from "@/config/navigation";
import type { AppMode } from "@/config/routes";
import { defaultsToAdminSurface } from "@/config/roles";
import type { Role } from "@/config/roles";
import { computeCapabilities, isActiveOverrideRow } from "@/lib/capabilities-server";
import { getDictionary, type Locale } from "@/lib/i18n";
import {
  listSwitchableOrganizations,
  resolveActiveMembership,
  type SwitchableOrganization,
} from "@/lib/active-organization";
import { getOrganizationFeatures } from "@/lib/features";
import { getIdentityRows } from "@/lib/identity-rows";
import type { ProfileGender } from "@/lib/onboarding";
import {
  identityIncomplete,
  normalizeIdentityNames,
  type IdentityNames,
} from "@/lib/identity-names";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type OrganizationSummary = {
  id: string;
  name: string;
};

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  birthDate: string | null;
  gender: ProfileGender | null;
  phoneNumber: string;
  preferredLanguage: Locale;
  role: Role;
  preferredMode: AppMode;
  bottomNavTabs: string[];
  // 일일 보고서 생성기용 사용자별 오버라이드. 역할 확인과 결합됨
  // 레거시 플래그 — 일일 보고서는 2026-10-21 부터 `can_generate_report` capability 로 게이트된다.
  canGenerateReport: boolean;
  /** 국적 + 한국어 · 일본어 · 영문 · 가타카나 이름(docs/product/41 §2). */
  identity: IdentityNames;
  /** 위 값이 규칙을 못 채움 — 「이름 정보를 채워 주세요」 를 띄운다. */
  identityIncomplete: boolean;
};

export type AppSession = {
  organization: OrganizationSummary;
  user: SessionUser;
  /**
   * 이 사용자가 **지금 실제로 가진** 권한 키(역할 부여 + 개인 부여 − 개인 차단).
   *
   * 서버가 한 번 계산해 실어 보낸다. 클라이언트(사이드바 등)는 스스로 계산하지 않고 이 목록만
   * 본다 — 계산이 두 벌이면 반드시 갈라진다.
   *
   * 설계: `docs/engineering/14-permission-architecture.md` §5
   */
  capabilities: readonly Capability[];
  /**
   * 회사 바꾸기 목록(PMS 0-B UI) — active 소속 · active 회사가 **2곳 이상일 때만** 채워진다(1곳 이하면 빈 목록 →
   * 바꾸기 화면을 그리지 않는다). 서버가 내 소속(`user_id` 로만 읽은 행)에서 만든다 — 화면은 이 목록만 본다.
   * 실제 바꾸기 허락은 `switchOrganization` 이 다시 확인한다. 없는(옛 · 테스트) 세션은 빈 목록과 같다.
   */
  switchableOrganizations?: readonly SwitchableOrganization[];
  /**
   * 이 회사에서 켜진 기능(D11 회사별 기능 스위치 — `src/config/features.ts`). 서버가 요청마다 한 번 읽어 싣는다.
   * 서버 문(페이지 · 서버 액션)과 메뉴(클라이언트)가 모두 이 목록만 본다(`sessionHasFeature`).
   * 없으면(옛 · 시험 세션) 등록부 기본값(꺼짐)으로 본다. 회사 없는 세션(플랫폼)은 기본값.
   */
  enabledFeatures?: readonly FeatureKey[];
};

export function hasOrganizationContext(session: AppSession) {
  return session.organization.id !== "platform";
}

type ActiveMembership = {
  organization_id: string;
  role: Role;
  /** 임베드로 함께 읽는다 — 별도 왕복을 없애려는 것이다. */
  organizations: { id: string; name: string; status: string } | null;
};

type CurrentOrganization = {
  id: string;
  name: string;
};

type ActivePlatformAdmin = {
  role: Role;
};

export const mockSession: AppSession = {
  organization: {
    id: "org_stayops_internal",
    name: "Foldy Internal",
  },
  user: {
    id: "user_sarah_jenkins",
    name: "Sarah Jenkins",
    email: "sarah.jenkins@example.com",
    birthDate: "1992-03-14",
    phoneNumber: "+81 90-0000-0000",
    gender: "female",
    preferredLanguage: "ko",
    role: "office_admin",
    preferredMode: "admin",
    bottomNavTabs: [...defaultBottomNavTabIds],
    canGenerateReport: true,
    identity: { nationality: "US", nameKo: "", nameJa: "", nameEn: "SARAH JENKINS", nameKatakana: "サラ ジェンキンス" },
    identityIncomplete: false,
  },
  capabilities: [],
  // 개발용 가짜 세션 — 모든 기능 켬(로컬 화면 확인용).
  enabledFeatures: [...FEATURE_KEYS],
};

function isMissingEnvError(error: unknown) {
  return error instanceof Error && error.message.startsWith("Missing required");
}

function isAuthError(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === "AuthApiError" ||
      error.name === "AuthSessionMissingError" ||
      error.name === "AuthRetryableFetchError" ||
      ("status" in error && typeof (error as { status: unknown }).status === "number"))
  );
}

// 요청 범위 메모이제이션: 세션은 레이아웃과 페이지, 그리고
// 모든 모바일 렌더의 getMobileNavBadges 안에서 읽히며 쿼리가 폭포처럼 이어진다. `cache()` 는
// 한 서버 렌더 패스 안의 모든 호출을 한 번의 실행으로 합친다(요청 간 캐시는 하지 않음).
export const getCurrentAppSession = cache(
  async (): Promise<AppSession | null> => {
  try {
    const supabase = await getSupabaseServerClient();
    // `getClaims()` 는 접근 토큰 서명을 **서버 안에서** 검증한다(이 프로젝트는 ES256 비대칭 키 —
    // 공개키 목록만 한 번 받아 캐시). 예전 `getUser()` 는 렌더마다 Auth 서버에 왕복했고(평균 174ms ·
    // 하루 1.9만 회), 미들웨어도 같은 왕복을 한 번 더 했다(2026-10-16 성능 점검).
    // 토큰이 곧 만료되면 먼저 갱신한다. 서명 · 만료가 틀리면 error 로 온다.
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    const claims = claimsData?.claims;

    if (claimsError || !claims?.sub) {
      return null;
    }
    const user = { id: claims.sub, email: typeof claims.email === "string" ? claims.email : undefined };

    // 이 읽기들은 `user.id` 에만 의존하므로 **한 배치로** 돈다. 모바일·어드민 모든 렌더가 지나는
    // 공통 경로라, 직렬 왕복을 줄이는 것이 첫 바이트에 가장 크게 듣는다.
    //
    // 2026-09-11: 조직은 멤버십에 임베드, 개인 부여·차단은 `user_id` 로 같은 배치에서 읽는다(`인증 → [병렬]` 두 단).
    // 2026-10-19: 온보딩 판정(`getOnboardingState`)과 **같은 배치를 함께 쓴다**(`getIdentityRows`, 요청당 한 번 —
    // service 로 읽는다. 이유는 그 파일 머리). 예전에는 같은 표를 세션은 사용자 클라이언트로, 온보딩은 service 로
    // 따로 읽어 페이지마다 profiles 2~3 · platform_admins 2~3 · memberships 2번이 나갔다.
    //
    // 개인 부여·차단 표는 RLS 는 켜져 있고 정책이 없어 **service-role 로만 읽힌다**(2026-09-11 회귀 — 사용자
    // 클라이언트로 읽으면 조용히 0행). 부여 자체는 서버 액션이 권한을 확인하고 쓰므로, 여기서 service 로 읽는 것은
    // 「내 세션의 내 권한을 계산한다」는 용도에 한정된다.
    const identity = await getIdentityRows(user.id);
    const profile = identity.profile;

    if (!profile) {
      return null;
    }

    const platformAdmin: ActivePlatformAdmin | null = identity.platformAdminRole
      ? { role: identity.platformAdminRole }
      : null;
    // 어느 회사인가 — 온보딩 도착과 같은 함수 하나로 정한다(PMS 0-B, `src/lib/active-organization.ts`).
    const resolved = resolveActiveMembership(identity);
    const membership = (resolved?.kind === "membership" ? resolved.membership : null) as ActiveMembership | null;

    if (!membership && !platformAdmin) {
      return null;
    }

    // 멤버십에 임베드해 함께 읽어 둔 조직. 별도 왕복이 없다. 회사 status 등 다른 칸은 싣지 않는다.
    const embedded = membership?.organizations ?? null;
    const organization: CurrentOrganization | null = embedded ? { id: embedded.id, name: embedded.name } : null;

    const role = (platformAdmin?.role ?? membership?.role) as Role;
    const dictionary = getDictionary(profile.preferred_language);

    // 유효 권한 — 역할 부여 + 개인 부여 − 개인 차단. 클라이언트가 스스로 계산하지 않도록 서버가
    // 한 번 계산해 실어 보낸다(`docs/engineering/14-permission-architecture.md` §5).
    //
    // 조직 멤버십이 없으면(플랫폼 전용 계정) 개인 부여·차단이 붙을 자리가 없다. 그렇다고 비워 두면
    // **개발자에게 사이드바 메뉴가 사라진다** — 권한 통과는 역할만으로 성립하기 때문이다.
    // 그래서 그 경우에도 역할 기준으로 계산한다(부여·차단 없음).
    //
    // 실패해도 세션을 깨뜨리지 않는다 — 빈 목록은 「권한 없음」이고, 잘못 열어 주는 것보다 낫다.
    //
    // 행은 위 배치에서 이미 읽었다. 조직 스코프와 만료 판정만 여기서 한다.
    const activeOverrides = identity.overrides
      .filter((row) => !membership || row.organization_id === membership.organization_id)
      .filter((row) => isActiveOverrideRow(row))
      // DB 의 text 컬럼이라 값이 무엇이든 올 수 있다. 모르는 값은 부여로 보지 않는다 —
      // 「차단이 오히려 권한을 주던」 실패(2026-09-10 감사 ①)와 같은 방향의 실수를 막는다.
      .map((row) => ({
        permission_key: row.permission_key,
        effect: (row.effect === "deny" ? "deny" : "grant") as CapabilityEffect,
      }));
    const capabilities = computeCapabilities(role, activeOverrides);

    // 컬럼이 없는 프로젝트(마이그레이션 전)에서는 기본값으로 둔다.
    const bottomNavTabs =
      Array.isArray(profile.bottom_nav_tabs) && profile.bottom_nav_tabs.length > 0
        ? profile.bottom_nav_tabs
        : [...defaultBottomNavTabIds];
    const canGenerateReport = Boolean(profile.can_generate_report);
    // 회사별 기능 스위치(D11) — 회사가 정해진 뒤에만 읽는다(읽기 한 번, 요청당 캐시). 실패 규칙은 `src/lib/features.ts`.
    const enabledFeatures = organization ? await getOrganizationFeatures(organization.id) : DEFAULT_ENABLED_FEATURES;

    return {
      organization: organization ?? {
        id: "platform",
        name: dictionary.session.platformOrganization,
      },
      user: {
        id: user.id,
        name: profile.name,
        email: user.email ?? "",
        birthDate: profile.birth_date,
        gender: profile.gender,
        phoneNumber: profile.phone_number,
        preferredLanguage: profile.preferred_language,
        role,
        // 기본 도착 화면(현장 역할 → mobile, admin 에도 접근 가능하더라도).
        preferredMode: defaultsToAdminSurface(role) ? "admin" : "mobile",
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
    };
  } catch (error) {
    if (isMissingEnvError(error) || isAuthError(error)) {
      return null;
    }

    throw error;
  }
  },
);
