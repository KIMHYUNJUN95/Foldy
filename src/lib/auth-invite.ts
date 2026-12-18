// 서버 전용 헬퍼다 — "use server" 로 두면 service role 로 아무 userId 나 가입시키는 함수가
// 공개 서버 액션이 된다(2026-10-28 보안 점검). 호출은 onboarding 서버 액션에서만.
import "server-only";

import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { OrgTier } from "@/config/capabilities";
import type { EmploymentType } from "@/lib/attendance";
import { issuerCanStillIssue } from "@/lib/invite-list";
import { effectiveInviteTier, readIssuerRanks } from "@/lib/invite-codes-server";

export type InviteValidationResult =
  | { ok: true; organizationId: string; tier: OrgTier; employmentType: EmploymentType | null }
  | { ok: false; error: "invalid" | "expired" | "inactive" | "maxed_out" };

/**
 * 초대 코드를 소비하지 않고 검증한다.
 * 코드가 쓸 수 있으면 대상 조직 · 단계 · 고용 형태(비면 null — 가입 뒤 「나중에」)를 돌려준다(0-J J6c — 역할 없음).
 */
export async function validateInviteCode(
  code: string,
): Promise<InviteValidationResult> {
  if (!code?.trim()) return { ok: false, error: "invalid" };

  type InviteRow = {
    organization_id: string;
    expires_at: string;
    max_uses: number;
    used_count: number;
    is_active: boolean;
    tier: OrgTier | null;
    employment_type: string | null;
    issued_by_user_id: string | null;
  };

  const service = getSupabaseServiceClient();
  const { data: rawData, error } = await service
    .from("invite_codes")
    .select("*")
    .eq("code", code.trim().toUpperCase())
    .maybeSingle();

  if (error || !rawData) return { ok: false, error: "invalid" };
  const data = rawData as unknown as InviteRow;
  // 판정 순서는 가입 RPC(202612220103 join_organization_with_invite_code)와 같다: 회사 → 꺼짐 → 책임자 → 기한 → 횟수.
  // 화면에는 모두 같은 `invalid_invite` 문구로 보이지만(2026-11-11), 순서를 맞춰 두 판정이 어긋나지 않게 한다.
  // 정지 · 보관 조직의 코드는 쓸 수 없다(2026-11-11) — 가입 RPC 도 같은 확인을 한다(202611110003).
  const { data: org, error: orgError } = await service
    .from("organizations")
    .select("status")
    .eq("id", data.organization_id)
    .maybeSingle();
  if (orgError || (org as { status: string } | null)?.status !== "active") return { ok: false, error: "invalid" };
  if (!data.is_active) return { ok: false, error: "inactive" };
  // 단계가 빈 옛 코드는 사용 불가(0-J J6c) — 빈 값을 어떤 단계로도 짐작하지 않는다.
  const inviteTier = effectiveInviteTier(data);
  if (inviteTier === null) return { ok: false, error: "inactive" };
  // 표시 전용 — 실제 허용/거절은 DB(가입 RPC). 여기는 미리보기 화면에 미리 알려 줄 뿐이다.
  // 책임자(issued_by)가 지금도 이 단계 · 고용 형태를 줄 수 있어야 한다(0-J J5 ⑦ i35 ②) — 가입 RPC 가 같은 규칙으로 다시 막는다(invite_inactive).
  // 칸이 없는 DB(0103 전 — 배포 창)에는 책임자 개념이 없다: 확인을 건너뛰어 예전 가입 RPC 로 합류가 계속 되게 한다(07 「J5 ⑦」 창 표).
  if ("issued_by_user_id" in (rawData as object)) {
    const issuerRanks = data.issued_by_user_id ? await readIssuerRanks(data.organization_id, [data.issued_by_user_id]) : new Map();
    const issuerRank = data.issued_by_user_id ? (issuerRanks.get(data.issued_by_user_id) ?? null) : null;
    if (!issuerCanStillIssue(issuerRank, inviteTier, data.employment_type)) return { ok: false, error: "inactive" };
  }
  if (data.expires_at && new Date(data.expires_at) < new Date()) {
    return { ok: false, error: "expired" };
  }
  if (data.max_uses !== null && data.used_count >= data.max_uses) {
    return { ok: false, error: "maxed_out" };
  }

  return {
    ok: true,
    organizationId: data.organization_id,
    tier: inviteTier,
    employmentType: data.employment_type === "hourly" || data.employment_type === "salaried" ? data.employment_type : null,
  };
}
