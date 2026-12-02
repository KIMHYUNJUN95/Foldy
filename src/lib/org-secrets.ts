// 회사별 비밀값(Vault) 서버 감싸기 — write/read/delete_org_secret RPC(마이그레이션 202612020009).
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」 · 05-rls-permissions.md 「organization_secret_refs」.
//
//   * 서버 전용 · service 클라이언트만. RPC 는 service_role 만 EXECUTE 가 있다.
//   * 돌려주는 값 · 로그에는 비밀 원문을 절대 넣지 않는다 — 끝 4자리(last4) · 오류 코드 · purpose 만.
//   * 읽기 실패는 「없음」(null) — 부르는 쪽이 다음 경로로 넘어간다.

import "server-only";

import { isOrgSecretPurpose } from "@/lib/org-integration-rules";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type WriteOrgSecretResult =
  | { ok: true; last4: string }
  | { ok: false; error: "invalid_purpose" | "invalid_organization" | "empty_secret" | "write_failed" };

/** 화면 · 목록에 보이는 끝 4자리. 4자 미만이면 있는 만큼. */
export function secretLast4(secret: string): string {
  return secret.trim().slice(-4);
}

function validOrganization(organizationId: string): boolean {
  return Boolean(organizationId) && organizationId !== "platform";
}

export async function writeOrgSecret(
  organizationId: string,
  purpose: string,
  secret: string,
  actorId: string | null,
): Promise<WriteOrgSecretResult> {
  if (!validOrganization(organizationId)) return { ok: false, error: "invalid_organization" };
  if (!isOrgSecretPurpose(purpose)) return { ok: false, error: "invalid_purpose" };
  const value = secret.trim();
  if (!value) return { ok: false, error: "empty_secret" };
  const last4 = secretLast4(value);
  try {
    const { error } = await getSupabaseServiceClient().rpc("write_org_secret", {
      p_organization_id: organizationId,
      p_purpose: purpose,
      p_secret: value,
      p_last4: last4,
      p_actor: actorId,
    } as never);
    if (error) {
      console.error("[org-secrets] write failed", { code: error.code, purpose });
      return { ok: false, error: "write_failed" };
    }
    return { ok: true, last4 };
  } catch {
    console.error("[org-secrets] write threw", { purpose });
    return { ok: false, error: "write_failed" };
  }
}

export async function readOrgSecret(organizationId: string, purpose: string): Promise<string | null> {
  if (!validOrganization(organizationId) || !isOrgSecretPurpose(purpose)) return null;
  try {
    const { data, error } = await getSupabaseServiceClient().rpc("read_org_secret", {
      p_organization_id: organizationId,
      p_purpose: purpose,
    } as never);
    if (error) {
      console.error("[org-secrets] read failed", { code: error.code, purpose });
      return null;
    }
    return typeof data === "string" && data.length > 0 ? data : null;
  } catch {
    console.error("[org-secrets] read threw", { purpose });
    return null;
  }
}

export async function deleteOrgSecret(organizationId: string, purpose: string): Promise<boolean> {
  if (!validOrganization(organizationId) || !isOrgSecretPurpose(purpose)) return false;
  try {
    const { data, error } = await getSupabaseServiceClient().rpc("delete_org_secret", {
      p_organization_id: organizationId,
      p_purpose: purpose,
    } as never);
    if (error) {
      console.error("[org-secrets] delete failed", { code: error.code, purpose });
      return false;
    }
    return data === true;
  } catch {
    console.error("[org-secrets] delete threw", { purpose });
    return false;
  }
}

/** 회사의 비밀 이름 · 끝 4자리 목록(원문 없음). prefix 예: 'slack.webhook.' */
export async function listOrgSecretLast4(
  organizationId: string,
  prefix: string,
): Promise<Array<{ purpose: string; last4: string | null; updatedAt: string | null }>> {
  if (!validOrganization(organizationId)) return [];
  try {
    const { data, error } = await getSupabaseServiceClient()
      .from("organization_secret_refs")
      .select("purpose, last4, updated_at")
      .eq("organization_id", organizationId)
      .like("purpose", `${prefix}%`);
    if (error) {
      console.error("[org-secrets] list failed", { code: error.code });
      return [];
    }
    return ((data ?? []) as Array<{ purpose: string; last4: string | null; updated_at: string | null }>).map((r) => ({
      purpose: r.purpose,
      last4: r.last4,
      updatedAt: r.updated_at,
    }));
  } catch {
    console.error("[org-secrets] list threw");
    return [];
  }
}
