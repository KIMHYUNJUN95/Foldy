"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createInviteCodeAs, deleteInviteCodeAs, setInviteCodeActiveAs } from "@/lib/invite-codes-server";
import type { Role } from "@/config/roles";
import { getCurrentAppSession } from "@/lib/session";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { getSupabaseServerClient } from "@/lib/supabase/server";

async function getCurrentUserId() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id ?? null;
}

// 회사 만들기 · 이름 바꾸기 · 지우기는 G5 에서 운영자 콘솔(src/app/ops/console-actions.ts)로 옮겼다 — 여기는 초대만.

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
