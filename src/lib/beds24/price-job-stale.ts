import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

/**
 * 가격 · 최소숙박 작업의 최대 나이(PMS 0-C-2b-2 마지막 수정 2 · 세 번째 수정) — 7일 넘게 못 보낸 쓰기는 그 사이 화면 · OTA 에서
 * 바뀐 값을 옛 값으로 덮을 수 있어 보내지 않는다. 보내는 순간(`claimNextJob`) · 다시 연결 성공 때 · 기다리는 회사 계획 때 끝낸다.
 */
export const PRICE_JOB_STALE_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

export function priceJobStaleCutoffIso(nowMs: number = Date.now()): string {
  return new Date(nowMs - PRICE_JOB_STALE_WAIT_MS).toISOString();
}

/** 7일 넘은 `queued` 작업을 `failed` · `stale:<reason>` 으로. 회사를 주면 그 회사만. 끝낸 수를 돌려준다. */
export async function expireStalePriceJobs(
  db: SupabaseClient<Database>,
  options: { organizationId?: string; reason: string },
): Promise<number> {
  const nowIso = new Date().toISOString();
  let query = db
    .from("beds24_price_jobs")
    .update({ status: "failed", error: `stale:${options.reason}`, completed_at: nowIso, updated_at: nowIso })
    .eq("status", "queued")
    .lt("created_at", priceJobStaleCutoffIso());
  if (options.organizationId) query = query.eq("organization_id", options.organizationId);
  const { data, error } = await query.select("id");
  if (error) throw new Error(`[beds24/price-job] stale expire failed: ${error.message}`);
  const count = (data ?? []).length;
  if (count > 0) console.warn("[beds24/price-job] 오래된 작업을 끝냄(stale)", { reason: options.reason, jobs: count });
  return count;
}
