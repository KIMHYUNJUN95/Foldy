"use server";

/**
 * 서비스 점검 켜기 · 고치기 · 끄기 — 운영자 콘솔 `/ops` 전용(17e §7-1).
 * 보호는 두 겹(notice-actions 와 같다): ① 로그인한 사람이 활성 운영자인지 서버에서 확인(아니면 `forbidden`, redirect 없음) ·
 * ② 사용자 클라이언트로 써서 DB 정책(is_platform_admin())이 다시 막는다 — service role 을 쓰지 않는다.
 * 시작 시각 · 누가 켰는지는 DB 트리거가 정한다(받은 값 없음). 회사 데이터 없음.
 */

import { actionResult } from "@/lib/action-result";
import { getIdentityRows } from "@/lib/identity-rows";
import { clearServicePauseStateCache } from "@/lib/service-pause/state";
import { SERVICE_PAUSE_COLUMNS, servicePauseStateFromRow } from "@/lib/service-pause/core";
import type { ServicePauseState } from "@/lib/service-pause/types";
import {
  validateServicePauseInput,
  type ServicePauseInput,
  type ServicePauseInvalid,
  type ServicePauseValues,
} from "@/lib/service-pause/validate";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type ServicePauseActionError = "forbidden" | "not_active" | "failed" | ServicePauseInvalid;
export type ServicePauseActionResult = { ok: true; state: ServicePauseState } | { ok: false; error: ServicePauseActionError };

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

function dbError(code: string | undefined): ServicePauseActionError {
  if (code === "42501") return "forbidden";
  if (code === "22023") return "ends_at_past";
  if (code === "23514") return "message_too_long";
  return "failed";
}

type OperatorClient = NonNullable<Awaited<ReturnType<typeof operatorClient>>>;

async function writePause(
  supabase: OperatorClient,
  patch: Partial<ServicePauseValues> & { active?: boolean },
  { requireActive }: { requireActive: boolean },
): Promise<ServicePauseActionResult> {
  let query = supabase.from("platform_service_pause").update(patch).eq("id", 1);
  if (requireActive) query = query.eq("active", true);
  const { data, error } = await query.select(SERVICE_PAUSE_COLUMNS).maybeSingle();
  if (error) return { ok: false, error: dbError(error.code) };
  // 0줄 = 켜짐 조건에 안 맞음(고치기) 또는 정책이 막음(운영자 줄이 방금 빠짐).
  if (!data) return { ok: false, error: requireActive ? "not_active" : "forbidden" };
  clearServicePauseStateCache();
  return { ok: true, state: servicePauseStateFromRow(data) };
}

export async function startServicePause(input: ServicePauseInput): Promise<ServicePauseActionResult> {
  return actionResult(async (): Promise<ServicePauseActionResult> => {
    const supabase = await operatorClient();
    if (!supabase) return { ok: false, error: "forbidden" };
    const parsed = validateServicePauseInput(input);
    if (!parsed.ok) return parsed;
    return writePause(supabase, { active: true, ...parsed.values }, { requireActive: false });
  }, "failed");
}

/** 켜진 점검의 문구 · 끝 시각만 고친다(시작 시각은 그대로). 꺼져 있으면 `not_active`. */
export async function updateServicePauseMessage(input: ServicePauseInput): Promise<ServicePauseActionResult> {
  return actionResult(async (): Promise<ServicePauseActionResult> => {
    const supabase = await operatorClient();
    if (!supabase) return { ok: false, error: "forbidden" };
    const parsed = validateServicePauseInput(input);
    if (!parsed.ok) return parsed;
    return writePause(supabase, parsed.values, { requireActive: true });
  }, "failed");
}

export async function endServicePause(): Promise<ServicePauseActionResult> {
  return actionResult(async (): Promise<ServicePauseActionResult> => {
    const supabase = await operatorClient();
    if (!supabase) return { ok: false, error: "forbidden" };
    return writePause(supabase, { active: false }, { requireActive: false });
  }, "failed");
}
