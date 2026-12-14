import "server-only";

import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { ServicePauseOperatorMeta } from "./types";

export {
  clearServicePauseStateCache,
  getServicePauseState,
  isServicePauseExemptPath,
  servicePauseBlockKind,
  servicePauseRetryAfterSeconds,
} from "./core";

/**
 * 누가 켰는지 — 운영자 화면(`/ops`)만 부른다. 감사 기록 표(platform_service_pause_events)는 RLS 가 운영자에게만 보여 주므로
 * 운영자가 아니면 늘 `{ startedByName: null }`. 이름은 켤 때 값(트리거가 남김).
 */
export async function getServicePauseOperatorMeta(): Promise<ServicePauseOperatorMeta> {
  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase
      .from("platform_service_pause_events")
      .select("actor_name")
      .eq("action", "start")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.warn("[service-pause] operator meta read failed", error.code);
      return { startedByName: null };
    }
    return { startedByName: data?.actor_name ?? null };
  } catch (error) {
    console.warn("[service-pause] operator meta read threw", error instanceof Error ? error.name : typeof error);
    return { startedByName: null };
  }
}
