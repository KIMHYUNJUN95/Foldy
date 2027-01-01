import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { isYuraBundleLevel, type YuraBundleLevelRead } from "./bundle-levels";
import type { YuraOwner } from "../chat/chat-model";
import type { YuraBundleLevel } from "./types";

/**
 * 회사 스위치 읽기(Y5-0) · 저장(Y6-0) — `yura_bundle_settings`(문서 51c §6-2). 규칙은 `bundle-levels.ts`.
 *
 * - 회사 id 는 세션에서 온 값만 넘긴다. 서비스 키로 읽으므로 회사 칸을 여기서 직접 건다.
 * - 던지지 않는다. 오류 · 표 없음(마이그레이션 전) = `{ ok: false }` → 읽기는 기본값, 쓰기는 닫힘.
 * - 모르는 값의 줄은 `off` 로 본다(열려 있는 쪽으로 읽지 않는다).
 */

export async function loadYuraBundleSettings(service: SupabaseClient<Database>, organizationId: string): Promise<YuraBundleLevelRead> {
  try {
    const { data, error } = await service.from("yura_bundle_settings").select("bundle_key, level").eq("organization_id", organizationId);
    if (error) {
      console.error("[yura-chat] bundle settings read failed", error.code ?? "unknown");
      return { ok: false };
    }
    const levels = new Map<string, YuraBundleLevel>();
    for (const { bundle_key: key, level } of data ?? []) levels.set(key, isYuraBundleLevel(level) ? level : "off");
    return { levels, ok: true };
  } catch (error) {
    console.error("[yura-chat] bundle settings read threw", error instanceof Error ? error.name : "unknown");
    return { ok: false };
  }
}

/** 여러 묶음을 한 번의 쓰기로 저장한다(모두 되거나 모두 안 된다). 권한 · 고를 수 있는 단계인지는 부르는 쪽(서버 액션)이 먼저 본다. */
export async function saveYuraBundleSettings(service: SupabaseClient<Database>, owner: YuraOwner, levels: ReadonlyArray<{ key: string; level: YuraBundleLevel }>): Promise<boolean> {
  const { error } = await service
    .from("yura_bundle_settings")
    .upsert(levels.map(({ key, level }) => ({ bundle_key: key, level, organization_id: owner.organizationId, updated_by: owner.userId })), { onConflict: "organization_id,bundle_key" });
  if (error) console.error("[yura-chat] bundle settings save failed", error.code ?? "unknown");
  return !error;
}
