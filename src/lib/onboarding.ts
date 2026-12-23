import type { User } from "@supabase/supabase-js";
import { cache } from "react";
import { isLocale, type Locale } from "@/lib/i18n";
import { landingOfMembership, resolveActiveMembership } from "@/lib/active-organization";
import { decideMembershipLanding, defaultRouteForMembership, OPS_HOME_PATH } from "@/lib/onboarding-landing";
import { getIdentityRows, sortMembershipsByJoinedAt } from "@/lib/identity-rows";
import { tokyoToday } from "@/lib/tokyo-date";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

export type ProfileGender = Database["public"]["Enums"]["profile_gender"];

export type ProfileSnapshot = {
  id: string;
  name: string;
  birthDate: string | null;
  gender: ProfileGender | null;
  phoneNumber: string;
  preferredLanguage: Locale;
};

export type OnboardingState =
  | {
      status: "unauthenticated";
      user: null;
    }
  | {
      status: "needs_profile";
      user: User;
    }
  | {
      status: "needs_membership";
      profile: ProfileSnapshot;
      user: User;
    }
  | {
      status: "suspended";
      user: User;
      profile: ProfileSnapshot;
    }
  | {
      status: "removed";
      user: User;
      profile: ProfileSnapshot;
    }
  | {
      status: "disabled";
      user: User;
      email: string;
    }
  | {
      status: "ready";
      redirectTo: string;
      /**
       * 활성 회사 멤버십이 없는 플랫폼 운영자(0-G G1) — 갈 곳은 `/ops` 하나뿐이다. 회사 화면(`/admin` · `/mobile`)은 세션이 없어
       * 다시 온보딩으로 돌아오므로 `next` 를 따르면 돌고 돈다 — `readyDestination()` 이 이 칸을 보고 `next` 를 무시한다.
       */
      operatorOnly?: true;
      user: User;
    };

/** 멤버십 없는 운영자의 자리(0-G G1 빈 자리 · G5 에서 운영 콘솔) — 판정과 함께 `onboarding-landing.ts` 에 산다. */
export { OPS_HOME_PATH, defaultRouteForMembership } from "@/lib/onboarding-landing";

/**
 * 「준비됨」 상태에서 갈 곳 — 온보딩 · 로그인 · 콜백이 같이 쓴다. 회사 멤버는 `next`(안전한 경로) 먼저, 없으면 팀 종류 · 단계 기본 화면.
 * 멤버십 없는 운영자는 `/ops` 밖으로 보내지 않는다.
 */
export function readyDestination(
  state: { redirectTo: string; operatorOnly?: true },
  safeNext: string,
  normalize: (path: string) => string,
): string {
  if (state.operatorOnly) {
    return safeNext === OPS_HOME_PATH || safeNext.startsWith(`${OPS_HOME_PATH}/`) ? safeNext : OPS_HOME_PATH;
  }
  return safeNext || normalize(state.redirectTo);
}

export function isValidPhone(phone: string): boolean {
  const trimmed = phone.trim();
  if (!trimmed) return false;
  if (!/^[\d\s\+\-\(\)]+$/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

/**
 * 생년월일 = 올바른 YYYY-MM-DD 이고 **도쿄 오늘보다 앞**. 예전엔 `new Date(값)`(UTC 자정)를 지금과 견줘
 * 같은 「오늘」이 도쿄 0~9시엔 거절 · 9시 뒤엔 통과했다(2026-12-01) — 문자열로 도쿄 날짜끼리 비교한다.
 */
export function isValidBirthDate(value: string, today: string = tokyoToday()): boolean {
  const trimmed = value.trim();
  if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  if (Number.isNaN(new Date(trimmed).getTime())) return false;
  return trimmed < today;
}

const PROFILE_GENDER_VALUES: ProfileGender[] = ["female", "male"];

export function isProfileGender(value: string): value is ProfileGender {
  return PROFILE_GENDER_VALUES.includes(value as ProfileGender);
}

// 한 렌더 안에서 레이아웃 · 페이지 · 어드민 가드가 각자 부르므로 `cache()` 로 한 번으로 접는다
// (요청을 넘어 캐시하지 않는다). 여기만은 `getUser()` 를 유지한다 — 계정 정지(`banned_until`)는
// Auth 서버의 최신 사용자 정보에만 있다(2026-10-16 성능 점검).
export const getOnboardingState = cache(async (): Promise<OnboardingState> => {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return {
      status: "unauthenticated",
      user: null,
    };
  }

  return onboardingStateForUser(user);
});

/**
 * Auth 서버가 방금 준 사용자(`getUser()` · 로그인 응답)로 온보딩 상태를 정한다 — 쿠키를 읽지 않는다.
 * 웹 `getOnboardingState()` 와 앱 로그인 API 가 같이 쓴다(planning/23a §4-1).
 */
export async function onboardingStateForUser(user: User): Promise<Exclude<OnboardingState, { status: "unauthenticated" }>> {
  const disabledUntil = (user as User & { banned_until?: string | null })
    .banned_until;
  if (disabledUntil) {
    const bannedUntilDate = new Date(disabledUntil);
    if (!Number.isNaN(bannedUntilDate.getTime()) && bannedUntilDate > new Date()) {
      return {
        status: "disabled",
        user,
        email: user.email ?? "",
      };
    }
  }

  // 프로필 · 플랫폼 관리자 · 멤버십은 세션과 같이 쓰는 한 배치(요청당 한 번)에서 온다. 세션이 먼저 시작해 두면
  // 여기서는 `getUser()` 왕복만 기다린다.
  const identity = await getIdentityRows(user.id);
  const profile = identity.profile;
  const isPlatformOperator = identity.platformAdminRole !== null;
  const memberships = sortMembershipsByJoinedAt(identity.memberships, "desc");
  const activeMemberships = memberships.filter((m) => m.status === "active");

  if (!profile) {
    return { status: "needs_profile", user };
  }

  const isProfileComplete =
    !!profile.name?.trim() &&
    !!profile.birth_date &&
    isValidBirthDate(profile.birth_date) &&
    !!profile.phone_number?.trim() &&
    isValidPhone(profile.phone_number) &&
    isLocale(profile.preferred_language);

  const profileSnapshot: ProfileSnapshot = {
    id: profile.id,
    name: profile.name,
    birthDate: profile.birth_date,
    gender: profile.gender,
    phoneNumber: profile.phone_number,
    preferredLanguage: profile.preferred_language,
  };

  if (!isProfileComplete && !isPlatformOperator && activeMemberships.length === 0) {
    return { status: "needs_profile", user };
  }

  // 세션과 같은 함수로 회사를 고른다(PMS 0-B) — 예전엔 여기만 마지막에 쓴 회사 · 가장 새 소속을 봐서
  // 도착 화면(B 회사)과 세션 데이터(A 회사)가 갈릴 수 있었다. 어디로 들어갈지는 순수 판정 `decideMembershipLanding`
  // (앱 Bearer API 와 같이 씀, planning/23 §6-1) — 여기는 I/O 만.
  const resolved = resolveActiveMembership(identity);
  const landing = decideMembershipLanding({
    activeMembership: resolved?.kind === "membership" ? landingOfMembership(resolved.membership) : null,
    isPlatformOperator,
    hasSuspendedMembership: memberships.some((m) => m.status === "suspended"),
    hasRemovedMembership: memberships.some((m) => m.status === "removed"),
  });
  switch (landing.kind) {
    case "membership":
      return { status: "ready", redirectTo: landing.redirectTo, user };
    case "operator_only":
      return { status: "ready", redirectTo: landing.redirectTo, operatorOnly: true, user };
    case "suspended":
      return { status: "suspended", user, profile: profileSnapshot };
    case "removed":
      return { status: "removed", user, profile: profileSnapshot };
    case "needs_membership":
      return { status: "needs_membership", profile: profileSnapshot, user };
  }
}

/** 성공하면 true. 가입 · 초대 흐름은 결과를 보지 않고, 회사 전환(`switchOrganization`)은 실패를 돌려준다. */
export async function setLastUsedOrganization(
  userId: string,
  organizationId: string,
): Promise<boolean> {
  const service = getSupabaseServiceClient();
  const { error } = await service
    .from("profiles")
    .update({ last_used_organization_id: organizationId })
    .eq("id", userId);
  return !error;
}

/**
 * 방금 가입한(또는 고른) 회사 멤버십의 기본 도착 화면(0-J J6c) — 가입 RPC 결과의 역할 대신 멤버십 줄의 단계 · 팀 종류를
 * 다시 읽는다(`user_id` + `organization_id` 로만 거름). 읽기 실패 · 줄 없음이면 단계 모름 = 모바일(어드민 화면을 잘못 열지 않는 쪽).
 */
export async function membershipLandingRoute(userId: string, organizationId: string): Promise<"/admin" | "/mobile"> {
  const { data } = await getSupabaseServiceClient()
    .from("memberships")
    .select("tier, teams(kind)")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const row = data as { tier: string | null; teams: { kind: string } | null } | null;
  return defaultRouteForMembership(landingOfMembership({ tier: row?.tier ?? null, teams: row?.teams ?? null }));
}
