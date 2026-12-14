"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { defaultTierForRole } from "@/config/capabilities";
import { resolveOrgLocaleForNewOrganization, type OrgLocaleValues } from "@/config/country-presets";
import { createInviteCodeAs, deleteInviteCodeAs, setInviteCodeActiveAs } from "@/lib/invite-codes-server";
import type { Role } from "@/config/roles";
import { getCurrentAppSession } from "@/lib/session";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type OrganizationRow = Database["public"]["Tables"]["organizations"]["Row"];
type MembershipInsert = Database["public"]["Tables"]["memberships"]["Insert"];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function getCurrentUserId() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id ?? null;
}

// 회사 만들기 · 이름 바꾸기 · 지우기는 회사 일이 아니라 **플랫폼 일**(모든 회사 · service role)이라 회사 권한 키로 열지 않고
// 활성 플랫폼 운영자(`session.user.platformOperator`)만 연다(0-G G1, 17e §5-1 — G5 에서 `/ops` 로 옮김).
async function isCurrentPlatformOperator(userId: string): Promise<boolean> {
  const session = await getCurrentAppSession();
  if (!session || session.user.id !== userId) return false;
  return session.user.platformOperator;
}

export async function createOrganization(formData: FormData) {
  const userId = await getCurrentUserId();
  if (!userId) {
    redirect("/auth/login?next=/admin/settings/organization");
  }

  if (!(await isCurrentPlatformOperator(userId))) {
    redirect("/admin/settings/organization?error=forbidden");
  }

  const name = String(formData.get("name") ?? "").trim();
  const rawSlug = String(formData.get("slug") ?? "");
  const slug = normalizeSlug(rawSlug || name);
  const addOwner = formData.get("addOwner") === "on";

  if (!name || !slug) {
    redirect("/admin/settings/organization?error=invalid_organization");
  }

  // PMS 0-E — 나라 · 시간대 · 통화 · 기본 언어는 DB 기본값이 없다. 나라 프리셋(출시된 나라만)으로 채운다.
  // 폼에 나라 칸이 아직 없어, 출시 나라가 하나일 때만 그 나라(src/config/country-presets.ts).
  let orgLocale: OrgLocaleValues;
  try {
    orgLocale = resolveOrgLocaleForNewOrganization(
      String(formData.get("countryCode") ?? ""),
      String(formData.get("timezone") ?? "") || undefined,
    );
  } catch {
    redirect("/admin/settings/organization?error=invalid_organization");
  }

  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("organizations")
    .insert({
      name,
      slug,
      timezone: orgLocale.timezone,
      currency_code: orgLocale.currencyCode,
      country_code: orgLocale.countryCode,
      default_locale: orgLocale.defaultLocale,
    })
    .select("id, name, slug, status, created_at, updated_at")
    .single();

  if (error || !data) {
    redirect("/admin/settings/organization?error=save_failed");
  }

  const organization = data as OrganizationRow;

  if (addOwner) {
    const membership: MembershipInsert = {
      organization_id: organization.id,
      user_id: userId,
      role: "owner",
      // 0-J J2 — 대표는 어드민 단계. 빠져도 DB 트리거가 같은 값으로 채우지만, 만드는 길에서 직접 넣는다.
      tier: defaultTierForRole("owner"),
      status: "active",
      joined_at: new Date().toISOString(),
    };

    const { error: membershipError } = await service
      .from("memberships")
      .upsert(membership, { onConflict: "organization_id,user_id" });

    if (membershipError) {
      redirect("/admin/settings/organization?error=save_failed");
    }
  }

  redirect("/admin/settings/organization?created=1");
}

export async function updateOrganization(formData: FormData) {
  const userId = await getCurrentUserId();
  if (!userId) {
    redirect("/auth/login?next=/admin/settings/organization");
  }

  if (!(await isCurrentPlatformOperator(userId))) {
    redirect("/admin/settings/organization?error=forbidden");
  }

  const organizationId = String(formData.get("organizationId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!organizationId || !UUID_RE.test(organizationId) || !name) {
    redirect("/admin/settings/organization?error=invalid_organization");
  }

  // 이름만 변경 — slug 는 링크/캐시에서 참조될 수 있어 고정한다(조직 설정 UI 참고).
  const { error } = await getSupabaseServiceClient()
    .from("organizations")
    .update({ name })
    .eq("id", organizationId);

  if (error) {
    redirect("/admin/settings/organization?error=save_failed");
  }

  redirect("/admin/settings/organization?updated=1");
}

export async function deleteOrganization(formData: FormData) {
  const userId = await getCurrentUserId();
  if (!userId) {
    redirect("/auth/login?next=/admin/settings/organization");
  }

  if (!(await isCurrentPlatformOperator(userId))) {
    redirect("/admin/settings/organization?error=forbidden");
  }

  const organizationId = String(formData.get("organizationId") ?? "");
  if (!organizationId || !UUID_RE.test(organizationId)) {
    redirect("/admin/settings/organization?error=invalid_organization");
  }

  const service = getSupabaseServiceClient();

  // 가드: 빈 조직(멤버 0명)만 삭제할 수 있다. 조직 단위 테이블은 모두
  // organization_id 를 ON DELETE CASCADE 로 참조하므로, 멤버가 있는 조직을 지우면
  // 모든 데이터(멤버, 근태, 청소, 예약 등)가 조용히 사라진다. 여기서 막는다.
  const { count, error: countError } = await service
    .from("memberships")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId);

  if (countError) {
    redirect("/admin/settings/organization?error=save_failed");
  }
  if ((count ?? 0) > 0) {
    redirect("/admin/settings/organization?error=org_not_empty");
  }

  const { error } = await service
    .from("organizations")
    .delete()
    .eq("id", organizationId);

  if (error) {
    redirect("/admin/settings/organization?error=save_failed");
  }

  redirect("/admin/settings/organization?deleted=1");
}

/** 대시보드 폼 액션 — 본체는 `src/lib/invite-codes-server.ts`(모바일과 같음), 결과를 주소 쿼리로 넘긴다. */
async function inviteActorOrRedirect() {
  const userId = await getCurrentUserId();
  if (!userId) redirect("/auth/login?next=/admin/users/invites");
  const session = await getCurrentAppSession();
  if (!session || session.user.id !== userId) redirect("/admin/users/invites?error=forbidden");
  // 세션 조직도 함께 — 본체가 폼의 organizationId 가 세션 조직인지 다시 본다(PMS 0-F 3단계).
  return { userId, role: session.user.role as Role, sessionOrganizationId: sessionOrganizationId(session) };
}

/**
 * 초대 만들기 — **결과를 돌려준다**(2026-11-11). 전에는 주소 쿼리로만 넘겨, 폼이 성공 · 실패를 몰라 실패(`invalid_code` ·
 * `duplicate_code`)에도 입력한 코드 · 이름을 비웠다. 폼(invite-create-form.tsx)이 결과를 보고 같은 주소 쿼리(`?created=1` ·
 * `?error=키`)로 옮겨 배너를 그대로 띄우고, 성공일 때만 비운다. 로그인 없음 · 권한 없음은 예전처럼 redirect.
 */
export async function createInviteCode(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await inviteActorOrRedirect();
  const result = await createInviteCodeAs(actor, {
    organizationId: String(formData.get("organizationId") ?? ""),
    tier: String(formData.get("tier") ?? ""),
    employmentType: String(formData.get("employmentType") ?? ""),
    code: String(formData.get("code") ?? ""),
    name: String(formData.get("name") ?? ""),
    expiresAt: String(formData.get("expiresAt") ?? ""),
    maxUses: String(formData.get("maxUses") ?? ""),
  });
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/admin/users/invites");
  return { ok: true };
}

async function toggleInvite(formData: FormData, active: boolean) {
  const actor = await inviteActorOrRedirect();
  const result = await setInviteCodeActiveAs(actor, {
    inviteCodeId: String(formData.get("inviteCodeId") ?? ""),
    organizationId: String(formData.get("organizationId") ?? ""),
    active,
  });
  if (!result.ok) redirect(`/admin/users/invites?error=${result.error}`);
  redirect(active ? "/admin/users/invites?activated=1" : "/admin/users/invites?deactivated=1");
}

export async function deactivateInviteCode(formData: FormData) {
  await toggleInvite(formData, false);
}

export async function activateInviteCode(formData: FormData) {
  await toggleInvite(formData, true);
}

export async function deleteInviteCode(formData: FormData) {
  const actor = await inviteActorOrRedirect();
  const result = await deleteInviteCodeAs(actor, {
    inviteCodeId: String(formData.get("inviteCodeId") ?? ""),
    organizationId: String(formData.get("organizationId") ?? ""),
  });
  redirect(result.ok ? "/admin/users/invites?deleted=1" : `/admin/users/invites?error=${result.error}`);
}
