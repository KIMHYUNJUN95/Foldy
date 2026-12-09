"use server";

/**
 * Foldy 안내(platform_notices) 쓰기 — 운영자 콘솔 `/ops` 전용 서버 액션(0-G G4, 17e §7 · §8 ⑥). 쓰는 화면은 G5.
 * 보호는 두 겹: ① 여기서 로그인한 사람이 활성 운영자(platform_admins)인지 서버에서 확인(아니면 `forbidden`, redirect 없음) ·
 * ② 사용자 클라이언트로 써서 DB 정책(is_platform_admin())이 다시 막는다 — service role 을 쓰지 않는다.
 * 입력 검사는 `validatePlatformNoticeInput`(세 언어 모두 · 길이 · 심각도 · 기간). 회사 데이터 없음.
 */

import { actionResult } from "@/lib/action-result";
import { getIdentityRows } from "@/lib/identity-rows";
import {
  validatePlatformNoticeInput,
  type PlatformNoticeInput,
  type PlatformNoticeInvalid,
} from "@/lib/platform-notices";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type PlatformNoticeActionError = "forbidden" | "not_found" | "failed" | PlatformNoticeInvalid;
export type PlatformNoticeActionResult = { ok: true; id: string } | { ok: false; error: PlatformNoticeActionError };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function operatorClient() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const identity = await getIdentityRows(user.id);
  if (identity.platformAdminRole === null) return null;
  return { supabase, userId: user.id };
}

export async function createPlatformNotice(input: PlatformNoticeInput): Promise<PlatformNoticeActionResult> {
  return actionResult(async (): Promise<PlatformNoticeActionResult> => {
    const operator = await operatorClient();
    if (!operator) return { ok: false, error: "forbidden" };
    const parsed = validatePlatformNoticeInput(input);
    if (!parsed.ok) return parsed;
    const { data, error } = await operator.supabase
      .from("platform_notices")
      .insert({ ...parsed.values, created_by: operator.userId })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: error?.code === "42501" ? "forbidden" : "failed" };
    return { ok: true, id: data.id };
  }, "failed");
}

export async function updatePlatformNotice(id: string, input: PlatformNoticeInput): Promise<PlatformNoticeActionResult> {
  return actionResult(async (): Promise<PlatformNoticeActionResult> => {
    const operator = await operatorClient();
    if (!operator) return { ok: false, error: "forbidden" };
    if (!UUID.test(id)) return { ok: false, error: "not_found" };
    const parsed = validatePlatformNoticeInput(input);
    if (!parsed.ok) return parsed;
    const { data, error } = await operator.supabase
      .from("platform_notices")
      .update(parsed.values)
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : "failed" };
    return data ? { ok: true, id: data.id } : { ok: false, error: "not_found" };
  }, "failed");
}

export async function deletePlatformNotice(id: string): Promise<PlatformNoticeActionResult> {
  return actionResult(async (): Promise<PlatformNoticeActionResult> => {
    const operator = await operatorClient();
    if (!operator) return { ok: false, error: "forbidden" };
    if (!UUID.test(id)) return { ok: false, error: "not_found" };
    const { data, error } = await operator.supabase.from("platform_notices").delete().eq("id", id).select("id").maybeSingle();
    if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : "failed" };
    return data ? { ok: true, id: data.id } : { ok: false, error: "not_found" };
  }, "failed");
}
