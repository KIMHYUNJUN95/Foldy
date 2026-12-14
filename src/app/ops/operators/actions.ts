"use server";

/**
 * 운영자 관리(`/ops/operators`) — 활성 운영자가 다른 운영자를 추가 · 해제한다(17e G-D5 범위 변경, 2026-12-14).
 * 보호는 두 겹(notice-actions · service-pause 와 같다): ① 로그인한 사람이 활성 운영자인지 서버에서 확인(아니면 `forbidden`,
 * redirect 없음) · ② 사용자 클라이언트로 RPC 를 불러 DB 가 is_platform_admin() 을 다시 본다 — service role 을 쓰지 않는다.
 * 마지막 운영자 보호 · 잠금 · 기록은 모두 DB(`202612240201_platform_operators.sql`)가 한다. 여기는 결과 글자를 오류 코드로 옮기기만.
 * 바뀐 권한은 다른 사람 쪽 미들웨어 캐시 때문에 최대 30초 뒤에 반영된다(docs/product/58).
 */

import { actionResult } from "@/lib/action-result";
import { getIdentityRows } from "@/lib/identity-rows";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type OpsOperatorActionError =
  | "forbidden"
  | "email_invalid"
  | "not_found"
  | "already"
  | "not_operator"
  | "last_operator"
  | "last_owner"
  | "failed";
export type OpsOperatorActionResult = { ok: true } | { ok: false; error: OpsOperatorActionError };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function operatorClient() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const identity = await getIdentityRows(user.id);
  if (identity.platformAdminRole === null) return null;
  return supabase;
}

/** DB 오류 → 결과 코드. 42501 = 운영자 아님, P0001 'last_owner' = 그 사람이 어느 회사의 하나뿐인 실제 어드민(R-J21 트리거). */
function dbError(error: { code?: string; message?: string }): OpsOperatorActionError {
  if (error.code === "42501") return "forbidden";
  if (error.code === "P0001" && error.message === "last_owner") return "last_owner";
  return "failed";
}

function statusOf(data: unknown): string | null {
  if (data && typeof data === "object" && "status" in data) {
    const status = (data as { status: unknown }).status;
    return typeof status === "string" ? status : null;
  }
  return null;
}

export async function addOpsOperator(email: string): Promise<OpsOperatorActionResult> {
  return actionResult(async (): Promise<OpsOperatorActionResult> => {
    const supabase = await operatorClient();
    if (!supabase) return { ok: false, error: "forbidden" };
    const value = typeof email === "string" ? email.trim() : "";
    if (!EMAIL.test(value) || value.length > 320) return { ok: false, error: "email_invalid" };
    const { data, error } = await supabase.rpc("ops_add_operator", { p_email: value });
    if (error) return { ok: false, error: dbError(error) };
    const status = statusOf(data);
    if (status === "added") return { ok: true };
    if (status === "already") return { ok: false, error: "already" };
    if (status === "not_found") return { ok: false, error: "not_found" };
    return { ok: false, error: "failed" };
  }, "failed");
}

export async function removeOpsOperator(userId: string): Promise<OpsOperatorActionResult> {
  return actionResult(async (): Promise<OpsOperatorActionResult> => {
    const supabase = await operatorClient();
    if (!supabase) return { ok: false, error: "forbidden" };
    if (typeof userId !== "string" || !UUID.test(userId)) return { ok: false, error: "not_operator" };
    const { data, error } = await supabase.rpc("ops_remove_operator", { p_user_id: userId });
    if (error) return { ok: false, error: dbError(error) };
    const status = statusOf(data);
    if (status === "removed") return { ok: true };
    if (status === "last_operator") return { ok: false, error: "last_operator" };
    if (status === "not_operator") return { ok: false, error: "not_operator" };
    return { ok: false, error: "failed" };
  }, "failed");
}
