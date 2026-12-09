import { cookies, headers } from "next/headers";
import { cache } from "react";
import type { Capability, CapabilityEffect } from "@/config/capabilities";
import { FEATURE_KEYS, type FeatureKey } from "@/config/features";
import { defaultBottomNavTabIds } from "@/config/navigation";
import type { AppMode } from "@/config/routes";
import { defaultsToAdminSurface } from "@/config/roles";
import type { Role } from "@/config/roles";
import { computeCapabilities, isActiveOverrideRow } from "@/lib/capabilities-server";
import type { Locale } from "@/lib/i18n";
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
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  SUPPORT_MODE_COOKIE,
  checkPlatformAccess,
  parseSupportModeCookie,
  SUPPORT_MODE_METHOD_HEADER,
  SUPPORT_MODE_PATH_HEADER,
  supportSessionRequestAllowed,
  resolveSupportMode,
  type SupportMode,
} from "@/lib/support-mode";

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
  /** 이 회사에서의 **멤버십 역할** — 플랫폼 운영자라도 늘 멤버십 역할이다(0-G G1, 2026-12-08). 운영자 여부는 `platformOperator`. */
  role: Role;
  /**
   * 활성 플랫폼 운영자(`platform_admins.is_active`)인가 — 0-G G1 에서 역할과 떼어 낸 칸. 회사 권한이 아니라 플랫폼 일
   * (회사 만들기 · 공지 「모든 회사」 · 버그 신고 처리 등)에만 쓴다. 회사 화면 게이트는 `capabilities` 만 본다.
   * 설계: `docs/engineering/17-appendix/17e-0G.md` §5
   */
  platformOperator: boolean;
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
  /**
   * 0-G G3 지원 보기(읽기 전용) — 승인된 운영자가 **멤버가 아닌** 회사 화면을 볼 때만 채워진다. 그때 `organization` 은 승인된
   * 회사이고 `capabilities` 는 모든 키(DB 가 `has_platform_access` 로 SELECT 를 전부 열어 주는 것과 같은 범위 — 화면이 그려지게)다.
   * 쓰기는 미들웨어가 모두 막는다(`src/lib/support-mode.ts`). 보통 세션은 null. 설계: 17e §6 · 14 「지원 보기」.
   */
  supportMode: SupportMode | null;
};

/**
 * 세션에 회사가 있는가 — 0-G G1(2026-12-08)부터 세션은 **늘 활성 회사 멤버십이 있을 때만** 만들어지므로 항상 true 다
 * (예전 가짜 회사 "platform" 은 없앴다 — 멤버십 없는 운영자는 세션 없이 `/ops` 로 간다). 부르는 곳이 많아 함수는 남긴다.
 */
export function hasOrganizationContext(session: AppSession) {
  return session.organization.id.length > 0;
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
    platformOperator: false,
    preferredMode: "admin",
    bottomNavTabs: [...defaultBottomNavTabIds],
    canGenerateReport: true,
    identity: { nationality: "US", nameKo: "", nameJa: "", nameEn: "SARAH JENKINS", nameKatakana: "サラ ジェンキンス" },
    identityIncomplete: false,
  },
  capabilities: [],
  // 개발용 가짜 세션 — 모든 기능 켬(로컬 화면 확인용).
  enabledFeatures: [...FEATURE_KEYS],
  supportMode: null,
};

async function readSupportCookie(): Promise<string | undefined> {
  try {
    return (await cookies()).get(SUPPORT_MODE_COOKIE)?.value;
  } catch {
    return undefined;
  }
}

/**
 * 이 요청의 메서드 · 주소 — 미들웨어가 늘 덮어써 넘기는 `SUPPORT_MODE_METHOD_HEADER` · `SUPPORT_MODE_PATH_HEADER`. 못 읽으면 null
 * (→ 지원 보기 세션 안 줌). 지원 보기는 GET · HEAD 이고 비밀 경로가 아닐 때만 푼다 — 미들웨어 다음 둘째 막(H1 · R1).
 * 넘긴 헤더만 믿지 않는다 — `Next-Action` 이 있거나 content-type 이 폼(multipart · urlencoded)이면 메서드 헤더가 GET 이어도 막는다(3차).
 */
async function readForwardedRequest(): Promise<Parameters<typeof supportSessionRequestAllowed>[0]> {
  try {
    const h = await headers();
    return {
      method: h.get(SUPPORT_MODE_METHOD_HEADER),
      pathname: h.get(SUPPORT_MODE_PATH_HEADER),
      nextAction: h.get("next-action"),
      contentType: h.get("content-type"),
    };
  } catch {
    return { method: null, pathname: null };
  }
}

/** 지난 · 틀린 · 거절된 쿠키 지우기 — 화면 그리기 중에는 쿠키를 못 쓰므로(Next 가 던진다) 조용히 넘긴다. 미들웨어도 지운다. */
async function clearSupportCookie() {
  try {
    (await cookies()).delete(SUPPORT_MODE_COOKIE);
  } catch {
    // 렌더 중 — 미들웨어가 다음 화면 요청에서 지운다.
  }
}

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

    // 플랫폼 운영자 여부 — 역할과 섞지 않는다(0-G G1). 회사는 멤버십으로만 정한다.
    const platformOperator = identity.platformAdminRole !== null;

    // 0-G G3 지원 보기 — 쿠키가 있으면 서버에 다시 묻고(`current_platform_access` — 쿠키의 승인 id · 만료 대조), 맞을 때만 그 회사 읽기 전용 세션.
    const supportCookie = await readSupportCookie();
    if (supportCookie) {
      const now = Date.now();
      const parsed = parseSupportModeCookie(supportCookie, now);
      if (parsed.status === "active" && platformOperator && !supportSessionRequestAllowed(await readForwardedRequest())) {
        // 지원 보기는 읽기 메서드(GET · HEAD) · 비밀 경로 아님에서만 — 서버 액션(헤더 없는 multipart · urlencoded POST 포함) ·
        // 비밀 경로(`/api/integrations` 등) · 메서드나 주소를 못 읽은 요청은 세션 없음. 미들웨어를 비껴 와도 그렇다 — 운영자 자기 회사로 돌지도 않는다.
        return null;
      }
      const hasAccess =
        parsed.status === "active" && platformOperator ? await checkPlatformAccess(supabase, parsed.value, now) : false;
      const decision = resolveSupportMode(supportCookie, { isOperator: platformOperator, hasAccess, now });
      if (decision.clearCookie) await clearSupportCookie();
      if (decision.supportMode) {
        return buildSupportSession(decision.supportMode, { id: user.id, email: user.email ?? "" }, profile);
      }
    }
    // 어느 회사인가 — 온보딩 도착과 같은 함수 하나로 정한다(PMS 0-B, `src/lib/active-organization.ts`).
    const resolved = resolveActiveMembership(identity);
    const membership = (resolved?.kind === "membership" ? resolved.membership : null) as ActiveMembership | null;

    // 활성 회사 멤버십이 없으면 세션이 없다 — 운영자도 같다(0-G G1: 가짜 회사 "platform" 없음, 온보딩이 `/ops` 로 보낸다).
    const embedded = membership?.organizations ?? null;
    if (!membership || !embedded) {
      return null;
    }

    // 멤버십에 임베드해 함께 읽어 둔 조직. 별도 왕복이 없다. 회사 status 등 다른 칸은 싣지 않는다.
    const organization: CurrentOrganization = { id: embedded.id, name: embedded.name };

    // 역할은 늘 멤버십 역할(0-G G1) — 예전엔 운영자 역할(developer_super_admin)이 멤버십 역할을 덮어썼다.
    const role = membership.role;

    // 유효 권한 — 역할 부여 + 개인 부여 − 개인 차단. 클라이언트가 스스로 계산하지 않도록 서버가
    // 한 번 계산해 실어 보낸다(`docs/engineering/14-permission-architecture.md` §5).
    //
    // 운영자는 이 회사 활성 멤버라(위에서 멤버십 확인) 모든 키를 갖는다 — DB `has_capability` 와 같은 규칙(0-G G2, `capabilityAllowed`).
    //
    // 실패해도 세션을 깨뜨리지 않는다 — 빈 목록은 「권한 없음」이고, 잘못 열어 주는 것보다 낫다.
    //
    // 행은 위 배치에서 이미 읽었다. 조직 스코프와 만료 판정만 여기서 한다.
    const activeOverrides = identity.overrides
      .filter((row) => row.organization_id === membership.organization_id)
      .filter((row) => isActiveOverrideRow(row))
      // DB 의 text 컬럼이라 값이 무엇이든 올 수 있다. 모르는 값은 부여로 보지 않는다 —
      // 「차단이 오히려 권한을 주던」 실패(2026-09-10 감사 ①)와 같은 방향의 실수를 막는다.
      .map((row) => ({
        permission_key: row.permission_key,
        effect: (row.effect === "deny" ? "deny" : "grant") as CapabilityEffect,
      }));
    const capabilities = computeCapabilities(role, activeOverrides, platformOperator);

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
        role,
        platformOperator,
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
      supportMode: null,
    };
  } catch (error) {
    if (isMissingEnvError(error) || isAuthError(error)) {
      return null;
    }

    throw error;
  }
  },
);

type IdentityProfile = NonNullable<Awaited<ReturnType<typeof getIdentityRows>>["profile"]>;

/**
 * 지원 보기 세션 — 승인된 회사, 운영자 본인 프로필, 회사 바꾸기 없음. 권한 키 = **대표 기본 묶음**(Q2 — 개인 부여 · 운영자 통과 없음,
 * `capabilityAllowed` 의 `supportMode` 갈래 하나에서 정한다). `user.role` 은 판정용으로 `owner`(역할로 여닫는 화면 63곳을 그대로 쓰려고 —
 * 새 역할 값을 넣으면 역할 게이트 전부를 다시 봐야 한다). **표시 역할은 `displayRoleOf(session)` = 「Foldy 지원」**(화면 · 기록에서 대표로
 * 안 보이게). 쓰기는 미들웨어가 막는다. 회사 이름은 접근이 확인된 뒤 service 로 한 줄 읽는다.
 */
async function buildSupportSession(
  supportMode: SupportMode,
  authUser: { id: string; email: string },
  profile: IdentityProfile,
): Promise<AppSession | null> {
  const { data: org } = await getSupabaseServiceClient()
    .from("organizations")
    .select("id, name")
    .eq("id", supportMode.organizationId)
    .maybeSingle();
  if (!org) return null;
  const role: Role = "owner";
  const enabledFeatures = await getOrganizationFeatures(org.id);
  return {
    organization: { id: org.id, name: org.name },
    user: {
      id: authUser.id,
      name: profile.name,
      email: authUser.email,
      birthDate: profile.birth_date,
      gender: profile.gender,
      phoneNumber: profile.phone_number,
      preferredLanguage: profile.preferred_language,
      role,
      platformOperator: true,
      preferredMode: "admin",
      bottomNavTabs:
        Array.isArray(profile.bottom_nav_tabs) && profile.bottom_nav_tabs.length > 0
          ? profile.bottom_nav_tabs
          : [...defaultBottomNavTabIds],
      canGenerateReport: false,
      identity: normalizeIdentityNames({
        nationality: profile.nationality ?? "",
        nameKo: profile.name_ko ?? "",
        nameJa: profile.name_ja ?? "",
        nameEn: profile.name_en ?? "",
        nameKatakana: profile.name_katakana ?? "",
      }),
      identityIncomplete: false,
    },
    capabilities: computeCapabilities(role, [], false, true),
    switchableOrganizations: [],
    enabledFeatures,
    supportMode,
  };
}
