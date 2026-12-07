// 서버 전용 헬퍼다 — "use server" 로 두면 service role 로 아무 userId 나 가입시키는 함수가
// 공개 서버 액션이 된다(2026-10-28 보안 점검). 호출은 onboarding 서버 액션에서만.
import "server-only";

import type { OrganizationRole } from "@/config/roles";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type InviteValidationResult =
  | { ok: true; organizationId: string; defaultRole: OrganizationRole }
  | { ok: false; error: "invalid" | "expired" | "inactive" | "maxed_out" };

/**
 * 초대 코드를 소비하지 않고 검증한다.
 * 코드가 쓸 수 있으면 대상 조직과 기본 역할을 돌려준다.
 */
export async function validateInviteCode(
  code: string,
): Promise<InviteValidationResult> {
  if (!code?.trim()) return { ok: false, error: "invalid" };

  type InviteRow = {
    organization_id: string;
    default_role: string;
    expires_at: string;
    max_uses: number;
    used_count: number;
    is_active: boolean;
  };

  const service = getSupabaseServiceClient();
  const { data: rawData, error } = await service
    .from("invite_codes")
    .select("*")
    .eq("code", code.trim().toUpperCase())
    .maybeSingle();

  if (error || !rawData) return { ok: false, error: "invalid" };
  const data = rawData as unknown as InviteRow;
  if (!data.is_active) return { ok: false, error: "inactive" };
  if (data.expires_at && new Date(data.expires_at) < new Date()) {
    return { ok: false, error: "expired" };
  }
  if (data.max_uses !== null && data.used_count >= data.max_uses) {
    return { ok: false, error: "maxed_out" };
  }
  // 정지 · 보관 조직의 코드는 쓸 수 없다(2026-11-11) — 가입 RPC 도 같은 확인을 한다(202611110003).
  const { data: org, error: orgError } = await service
    .from("organizations")
    .select("status")
    .eq("id", data.organization_id)
    .maybeSingle();
  if (orgError || (org as { status: string } | null)?.status !== "active") return { ok: false, error: "invalid" };

  return {
    ok: true,
    organizationId: data.organization_id as string,
    defaultRole: data.default_role as OrganizationRole,
  };
}
