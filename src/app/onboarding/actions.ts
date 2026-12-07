"use server";

import { INVITE_CODE_MIN_LENGTH } from "@/lib/invite-code-gen";
import { takeInviteAttempt } from "@/lib/invite-attempt-limiter";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { roleToInviteCategory } from "@/config/roles";
import { validateInviteCode } from "@/lib/auth-invite";
import { getDeviceSurfaceFromHeaders, type DeviceSurface } from "@/lib/mobile-device";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  getDefaultRouteForRole,
  getOnboardingState,
  isProfileGender,
  isValidBirthDate,
  isValidPhone,
} from "@/lib/onboarding";
import { commitActiveOrganization, hasActiveMembership } from "@/lib/organization-switch-server";
import { isLocale } from "@/lib/i18n";
import { logActivity } from "@/lib/activity-log";
import {
  displayNameFrom,
  normalizeIdentityNames,
  validateIdentityNames,
  type IdentityErrorKey,
  type IdentityField,
  type IdentityNames,
} from "@/lib/identity-names";
import { resolveInviteRpcError } from "@/lib/invite-errors";
import { normalizeNextPathForSurface, normalizePathForSurface } from "@/lib/surface-routing";
import type { Database } from "@/types/database";

type ProfileInsert = Database["public"]["Tables"]["profiles"]["Insert"];

// 프로젝트의 database.ts 는 모든 테이블에서 Relationships 를 생략해
// Database["public"] 이 GenericSchema 를 만족하지 못한다. service.from() 에는 타입 없는
// 폴백 오버로드가 있어 그래도 동작하지만 service.rpc() 는 그렇지 않다. 이 인터페이스는
// 우리가 호출하는 RPC 하나에 필요한 최소한의 타입만 제공한다.
type JoinRpcRow = {
  organization_id: string;
  role: Database["public"]["Enums"]["organization_role"];
  status: string;
};
type RpcClient = {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: JoinRpcRow[] | null; error: { message: string } | null }>;
};

type ClaimRpcClient = {
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: string | null; error: { message: string } | null }>;
};

/** 초대 코드로 회사에 들어온 한 줄 — 회사 · 역할은 가입 RPC 가 돌려준 값(클라이언트 값 아님). 초대 코드는 넣지 않는다. */
async function logMemberJoin(userId: string, organizationId: string, role: string) {
  await logActivity({
    organizationId,
    actorUserId: userId,
    feature: "users",
    action: "member.join",
    targetType: "membership",
    targetId: userId,
    metadata: { role },
  });
}

function cleanText(value: FormDataEntryValue | null) {
  return String(value ?? "").trim();
}

function sanitizeNext(value: FormDataEntryValue | null, surface: DeviceSurface): string {
  return normalizeNextPathForSurface(cleanText(value), surface);
}

function normalizeInviteCode(value: FormDataEntryValue | null) {
  return cleanText(value).toUpperCase();
}

/** `/onboarding` 으로 에러 키와 함께 리디렉트하며, 안전한 `next` 경로가 있으면 유지한다. */
function onboardingError(errorKey: string, next: string): never {
  const nextSuffix = next ? `&next=${encodeURIComponent(next)}` : "";
  redirect(`/onboarding?error=${errorKey}${nextSuffix}`);
}

async function requireUser() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/login");
  }

  return user;
}

async function getCurrentSurface() {
  return getDeviceSurfaceFromHeaders(await headers());
}

/**
 * 초대 코드를 소모하지 않고 검증하며 대상
 * 조직 이름 + 사용자에게 보이는 역할 카테고리를 풀어내, 온보딩이
 * 가입을 확정하기 전에 "조직·역할 미리보기" 확인을 보여줄 수 있게 한다.
 *
 * 직렬화 가능한 데이터를 반환한다(클라이언트 컴포넌트에서 직접 호출 가능).
 * 에러 키는 `onboarding.errors.*` i18n 키에 대응한다.
 */
type InvitePreviewResult =
  | { ok: true; organizationName: string; roleCategory: string }
  | { ok: false; errorKey: string };

export async function previewInviteCode(
  code: string,
): Promise<InvitePreviewResult> {
  // 인증된 온보딩 사용자만 허용해 이 액션이 열린
  // 초대 코드 탐색 엔드포인트가 되지 않게 한다.
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, errorKey: "profile_required" };

  const trimmed = code.trim();
  if (!trimmed) return { ok: false, errorKey: "missing_invite" };
  if (trimmed.length < INVITE_CODE_MIN_LENGTH) return { ok: false, errorKey: "invalid_invite" };
  if (!(await takeInviteAttempt(user.id))) return { ok: false, errorKey: "invite_rate_limited" };

  // 없음 · 만료 · 꺼짐 · 다 씀 · 정지 조직을 **같은 오류**로 돌려준다(2026-11-11) — 이 액션에는 횟수 제한이 없어, 사유가 갈리면
  // 「이 코드는 있다(만료됐을 뿐)」를 하나씩 맞혀 볼 수 있다. 가입하는 사람에게는 「코드를 다시 확인해 달라」 한 문구면 충분하다.
  const validation = await validateInviteCode(trimmed);
  if (!validation.ok) {
    return { ok: false, errorKey: "invalid_invite" };
  }

  const service = getSupabaseServiceClient();
  const { data: org } = await service
    .from("organizations")
    .select("name")
    .eq("id", validation.organizationId)
    .maybeSingle();

  const organizationName = (org as { name: string } | null)?.name ?? "";
  // 원시 DB 역할 슬러그가 아니라 사용자에게 보이는 초대 카테고리(예: "office_staff")를
  // 노출한다. cs_staff(초대 카테고리 아님)는 슬러그로 대체된다.
  const roleCategory =
    roleToInviteCategory[validation.defaultRole] ?? validation.defaultRole;

  return { ok: true, organizationName, roleCategory };
}

// attemptTaken: 부르는 쪽이 프로필 저장 전에 시도를 이미 셌다 — 두 번 세지 않는다(내부 도우미라 서버 액션 인자가 아니다).
async function joinInviteCode(userId: string, code: string, next: string, attemptTaken = false) {
  if (!code) {
    return null;
  }
  if (code.length < INVITE_CODE_MIN_LENGTH) onboardingError("invalid_invite", next);
  if (!attemptTaken && !(await takeInviteAttempt(userId))) onboardingError("invite_rate_limited", next);

  const service = getSupabaseServiceClient();
  const { data, error } = await (service as unknown as RpcClient).rpc(
    "join_organization_with_invite_code",
    { p_user_id: userId, p_code: code },
  );

  if (error) {
    onboardingError(resolveInviteRpcError(error.message), next);
  }

  const row = data?.[0];
  if (!row) onboardingError("invite_join_failed", next);

  return row;
}

export async function completeProfile(formData: FormData) {
  const user = await requireUser();
  const surface = await getCurrentSurface();
  const next = sanitizeNext(formData.get("next"), surface);
  const name = cleanText(formData.get("name"));
  const birthDate = cleanText(formData.get("birthDate"));
  const gender = cleanText(formData.get("gender"));
  const phoneNumber = cleanText(formData.get("phoneNumber"));
  const preferredLanguage = cleanText(formData.get("preferredLanguage"));
  const inviteCode = normalizeInviteCode(formData.get("inviteCode"));

  if (!name || !phoneNumber) {
    onboardingError("missing_profile_fields", next);
  }

  if (!birthDate || !isValidBirthDate(birthDate)) {
    onboardingError("missing_birth_date", next);
  }

  if (!isProfileGender(gender)) {
    onboardingError("missing_gender", next);
  }

  if (!isValidPhone(phoneNumber)) {
    onboardingError("phone_invalid", next);
  }

  if (!isLocale(preferredLanguage)) {
    onboardingError("invalid_language", next);
  }

  // 초대 코드가 있으면 프로필을 쓰기 「전에」 시도를 센다 — 한도를 넘은 시도는 아무것도 저장하지 않는다.
  if (inviteCode && inviteCode.length >= INVITE_CODE_MIN_LENGTH && !(await takeInviteAttempt(user.id))) {
    onboardingError("invite_rate_limited", next);
  }
  const service = getSupabaseServiceClient();
  const profile: ProfileInsert = {
    id: user.id,
    name,
    birth_date: birthDate,
    gender,
    phone_number: phoneNumber,
    preferred_language: preferredLanguage,
  };

  const { error } = await service.from("profiles").upsert(profile);

  if (error) {
    if (
      error.code === "23505" ||
      error.message.toLowerCase().includes("profiles_phone_number_unique")
    ) {
      onboardingError("phone_duplicate", next);
    }
    onboardingError("profile_failed", next);
  }

  // 가입 「전」 소속을 센다 — 다른 회사에서 넘어오면 회사 바꾸기와 같은 감사 한 줄(PMS 0-B).
  const hadActive = inviteCode ? await hasActiveMembership(user.id) : false;
  const membership = await joinInviteCode(user.id, inviteCode, next, true);

  if (membership) {
    await commitActiveOrganization(user.id, membership.organization_id, { audit: hadActive });
    await logMemberJoin(user.id, membership.organization_id, membership.role);
    redirect(next || normalizePathForSurface(getDefaultRouteForRole(membership.role), surface));
  }

  // 초대 코드가 제출되지 않음 — 멤버십 단계가 필요하다. 가입 폼에서 쓸 next 를 보존한다.
  redirect(next ? `/onboarding?next=${encodeURIComponent(next)}` : "/onboarding");
}

export async function joinOrganizationWithInviteCode(formData: FormData) {
  const user = await requireUser();
  const surface = await getCurrentSurface();
  const next = sanitizeNext(formData.get("next"), surface);
  const inviteCode = normalizeInviteCode(formData.get("inviteCode"));

  if (!inviteCode) {
    onboardingError("missing_invite", next);
  }

  const hadActive = await hasActiveMembership(user.id);
  const membership = await joinInviteCode(user.id, inviteCode, next);
  if (membership) {
    await commitActiveOrganization(user.id, membership.organization_id, { audit: hadActive });
    await logMemberJoin(user.id, membership.organization_id, membership.role);
  }
  redirect(
    next || normalizePathForSurface(getDefaultRouteForRole(membership?.role ?? "staff"), surface),
  );
}

/**
 * 첫 플랫폼 개발자 등록. 「센 다음 넣기」를 한 거래 RPC(`claim_first_platform_admin`, 202611110003)로 한다(2026-11-11) — 전에는 두 사람이
 * 동시에 누르면 둘 다 0 을 보고 둘 다 개발자가 될 수 있었다. RPC 가 표를 잠근 뒤 세고 넣는다.
 */
export async function claimFirstPlatformAdmin() {
  const user = await requireUser();
  const service = getSupabaseServiceClient();

  const { data, error } = await (service as unknown as ClaimRpcClient).rpc("claim_first_platform_admin", { p_user_id: user.id });
  if (error) {
    redirect("/onboarding?error=platform_admin_failed");
  }
  if (data === "profile_required") {
    redirect("/onboarding?error=profile_required");
  }
  if (data === "platform_admin_exists") {
    redirect("/onboarding?error=platform_admin_exists");
  }
  if (data !== "ok") {
    redirect("/onboarding?error=platform_admin_failed");
  }

  redirect("/admin");
}

export type SubmitOnboardingResult =
  /** `orgChanged` — 이미 다른 회사 active 소속이 있던 사람이 새 회사로 넘어옴. 화면은 `finishOrgSwitch()` 로 이동한다. */
  | { ok: true; redirectTo: string; orgChanged?: true }
  | {
      ok: false;
      errorKey: string;
      /** errorKey === "identity_invalid" 일 때 칸별 오류 — 국적 · 이름 세 가지. */
      fieldErrors?: Partial<Record<IdentityField, IdentityErrorKey>>;
    };

/**
 * needs_membership 마법사 제출 — 초대 코드로만 가입한다(프로필은 이미 있음).
 * 리디렉트 대신 목적지를 반환해 마법사가 성공 화면을 보여줄 수 있게 한다.
 */
export async function joinWithInviteCode(input: {
  inviteCode: string;
  next: string;
}): Promise<SubmitOnboardingResult> {
  const user = await requireUser();
  const surface = await getCurrentSurface();
  const code = input.inviteCode.trim().toUpperCase();
  const next = normalizeNextPathForSurface(input.next, surface);

  if (!code) return { ok: false, errorKey: "missing_invite" };

  // 가입 「전」에 센다 — 가입 뒤에 세면 방금 생긴 소속이 섞인다.
  if (!(await takeInviteAttempt(user.id))) return { ok: false, errorKey: "invite_rate_limited" };
  const hadActive = await hasActiveMembership(user.id);
  const service = getSupabaseServiceClient();
  const { data, error } = await (service as unknown as RpcClient).rpc(
    "join_organization_with_invite_code",
    { p_user_id: user.id, p_code: code },
  );
  if (error) return { ok: false, errorKey: resolveInviteRpcError(error.message) };
  const row = data?.[0];
  if (!row) return { ok: false, errorKey: "invite_join_failed" };
  await commitActiveOrganization(user.id, row.organization_id, { audit: hadActive });
  await logMemberJoin(user.id, row.organization_id, row.role);
  return {
    ok: true,
    redirectTo: next || normalizePathForSurface(getDefaultRouteForRole(row.role), surface),
    ...(hadActive ? { orgChanged: true as const } : {}),
  };
}

/**
 * 마법사 제출 — 프로필을 upsert 하고 (선택적으로) 초대 코드로 가입한 뒤,
 * 리디렉트하지 않고 목적지를 반환한다. 이렇게 하면 온보딩
 * 마법사가 앱에 들어가기 전에 자체 "환영 / 성공" 화면을 보여줄 수 있다.
 */
export async function submitOnboardingProfile(input: {
  /** 국적 + 한국어 · 일본어 · 영문 · 가타카나 이름 — 앱에 보이는 이름은 여기서 만든다. */
  identity: IdentityNames;
  birthDate: string;
  gender: string;
  phoneNumber: string;
  preferredLanguage: string;
  inviteCode: string;
  next: string;
}): Promise<SubmitOnboardingResult> {
  const user = await requireUser();
  const surface = await getCurrentSurface();
  const identity = normalizeIdentityNames(input.identity);
  const fieldErrors = validateIdentityNames(identity);
  const name = displayNameFrom(identity);
  const birthDate = input.birthDate.trim();
  const gender = input.gender.trim();
  const phoneNumber = input.phoneNumber.trim();
  const lang = input.preferredLanguage.trim();
  const code = input.inviteCode.trim().toUpperCase();
  const next = normalizeNextPathForSurface(input.next, surface);

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, errorKey: "identity_invalid", fieldErrors };
  }
  if (!name || !phoneNumber) return { ok: false, errorKey: "missing_profile_fields" };
  if (!birthDate || !isValidBirthDate(birthDate)) {
    return { ok: false, errorKey: "missing_birth_date" };
  }
  if (!isProfileGender(gender)) return { ok: false, errorKey: "missing_gender" };
  if (!isValidPhone(phoneNumber)) return { ok: false, errorKey: "phone_invalid" };
  if (!isLocale(lang)) return { ok: false, errorKey: "invalid_language" };

  // 초대 코드가 있으면 프로필을 쓰기 「전에」 시도를 센다 — 한도를 넘은 시도는 아무것도 저장하지 않는다.
  if (code && !(await takeInviteAttempt(user.id))) return { ok: false, errorKey: "invite_rate_limited" };
  const service = getSupabaseServiceClient();
  const profile: ProfileInsert = {
    id: user.id,
    name,
    nationality: identity.nationality,
    name_ko: identity.nameKo || null,
    name_ja: identity.nameJa || null,
    name_en: identity.nameEn || null,
    name_katakana: identity.nameKatakana,
    birth_date: birthDate,
    gender,
    phone_number: phoneNumber,
    preferred_language: lang,
  };

  const { error } = await service.from("profiles").upsert(profile);
  if (error) {
    if (
      error.code === "23505" ||
      error.message.toLowerCase().includes("profiles_phone_number_unique")
    ) {
      return { ok: false, errorKey: "phone_duplicate" };
    }
    return { ok: false, errorKey: "profile_failed" };
  }

  if (code) {
    const hadActive = await hasActiveMembership(user.id);
    const { data, error: rpcError } = await (service as unknown as RpcClient).rpc(
      "join_organization_with_invite_code",
      { p_user_id: user.id, p_code: code },
    );
    if (rpcError) return { ok: false, errorKey: resolveInviteRpcError(rpcError.message) };
    const row = data?.[0];
    if (!row) return { ok: false, errorKey: "invite_join_failed" };
    await commitActiveOrganization(user.id, row.organization_id, { audit: hadActive });
    await logMemberJoin(user.id, row.organization_id, row.role);
    return {
      ok: true,
      redirectTo: next || normalizePathForSurface(getDefaultRouteForRole(row.role), surface),
      ...(hadActive ? { orgChanged: true as const } : {}),
    };
  }

  // 초대 코드 없음 — 플랫폼 관리자 / 기존 멤버가 들어갈 수 있도록 다시 평가하고,
  // 아직 팀이 필요한 사용자는 온보딩의 가입 단계로 돌려보낸다.
  const state = await getOnboardingState();
  if (state.status === "ready") {
    return { ok: true, redirectTo: next || normalizePathForSurface(state.redirectTo, surface) };
  }
  return { ok: true, redirectTo: "/onboarding" };
}
