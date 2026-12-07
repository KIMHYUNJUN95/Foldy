import type { User } from "@supabase/supabase-js";
import { cache } from "react";
import type { Role } from "@/config/roles";
import { defaultsToAdminSurface } from "@/config/roles";
import { isLocale, type Locale } from "@/lib/i18n";
import { resolveActiveMembership } from "@/lib/active-organization";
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

export type MembershipSnapshot = {
  organizationId: string;
  role: Role;
};

export type OnboardingState =
  | {
      status: "unauthenticated";
      user: null;
    }
  | {
      status: "needs_profile";
      canClaimPlatformAdmin: boolean;
      user: User;
    }
  | {
      status: "needs_membership";
      canClaimPlatformAdmin: boolean;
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
      user: User;
    };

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

export function getDefaultRouteForRole(role: Role) {
  // 기본 도착 화면(현장 역할 → /mobile, /admin 에도 접근 가능하더라도).
  return defaultsToAdminSurface(role) ? "/admin" : "/mobile";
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

  const service = getSupabaseServiceClient();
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
  const platformAdminRole = identity.platformAdminRole;
  const memberships = sortMembershipsByJoinedAt(identity.memberships, "desc");
  const activeMemberships = memberships.filter((m) => m.status === "active");

  // 「처음 쓰는 사람이 플랫폼 관리자를 가져갈 수 있는가」는 준비가 안 된 경우에만 화면에 쓰인다 — 그때만 센다.
  // 개수를 못 읽으면 「가져갈 수 있다」로 보지 않는다(2026-11-11) — 실제 등록은 claim_first_platform_admin RPC 가 다시 확인하지만,
  // 이미 개발자가 있는 운영에서 아무에게나 「첫 개발자 되기」 버튼을 보여 주면 안 된다.
  const countCanClaimPlatformAdmin = async () => {
    const { count, error } = await service
      .from("platform_admins")
      .select("id", { count: "exact", head: true });
    if (error) {
      console.error("[onboarding] platform admin count failed", error.message);
      return false;
    }
    return (count ?? 0) === 0;
  };

  if (!profile) {
    return {
      status: "needs_profile",
      canClaimPlatformAdmin: await countCanClaimPlatformAdmin(),
      user,
    };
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

  if (!isProfileComplete && !platformAdminRole && activeMemberships.length === 0) {
    return {
      status: "needs_profile",
      canClaimPlatformAdmin: await countCanClaimPlatformAdmin(),
      user,
    };
  }

  if (platformAdminRole) {
    return {
      status: "ready",
      redirectTo: getDefaultRouteForRole(platformAdminRole),
      user,
    };
  }

  // 세션과 같은 함수로 회사를 고른다(PMS 0-B) — 예전엔 여기만 마지막에 쓴 회사 · 가장 새 소속을 봐서
  // 도착 역할(B 회사)과 세션 데이터(A 회사)가 갈릴 수 있었다.
  const resolved = resolveActiveMembership(identity);
  if (resolved?.kind === "membership") {
    return {
      status: "ready",
      redirectTo: getDefaultRouteForRole(resolved.membership.role),
      user,
    };
  }

  const suspended = memberships.find((m) => m.status === "suspended");
  if (suspended) {
    return { status: "suspended", user, profile: profileSnapshot };
  }

  const removed = memberships.find((m) => m.status === "removed");
  if (removed) {
    return { status: "removed", user, profile: profileSnapshot };
  }

  return {
    status: "needs_membership",
    canClaimPlatformAdmin: await countCanClaimPlatformAdmin(),
    profile: profileSnapshot,
    user,
  };
});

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
