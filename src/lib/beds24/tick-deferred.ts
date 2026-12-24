import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { priceWebhookRunLockName, refreshBeds24Property } from "@/lib/beds24/price-webhook";
import { acquireBeds24Lock, getBeds24Cooldown, releaseBeds24Lock } from "@/lib/beds24/sync-locks";
import { withBeds24OrganizationCredential } from "@/lib/beds24/sync-targets-server";
import type { Database } from "@/types/database";

/**
 * 틱의 「미룬 가격 새로 읽기」(`beds24_deferred_refreshes`). 줄마다 **그 회사 자격 범위 안에서** 읽는다(PMS 0-C-2b-2 ⑨) —
 * 잠금 · 쿨다운 · 토큰이 그 회사 연결 것이다. 연결이 없는 회사 줄은 env 토큰으로 읽지 않고 시도 횟수만 올려 언젠가 빠지게 한다.
 * 한 회사가 물러나면(쿨다운 · 가격 작업) 그 회사 줄만 이번 차례에서 멈춘다.
 */

type Client = SupabaseClient<Database>;

export type DeferredRefreshRow = {
  external_property_id: string;
  organization_id: string;
  attempts: number;
};

export type DeferredRefreshOutcome =
  | { externalPropertyId: string; result: "refreshed"; rows: number }
  | { externalPropertyId: string; result: "yielded"; reason: "cooldown" | "price_job" }
  | { externalPropertyId: string; result: "failed"; attempts: number }
  | { externalPropertyId: string; result: "busy" };

const MAX_RUNTIME_MS = 45_000;
const REFRESH_LOCK_TTL_MS = 55_000;

async function recordFailure(supabase: Client, row: DeferredRefreshRow, error: string): Promise<DeferredRefreshOutcome> {
  const attempts = row.attempts + 1;
  const updated = await supabase
    .from("beds24_deferred_refreshes")
    .update({ attempts, last_error: error.slice(0, 500), reason: "failed", updated_at: new Date().toISOString() })
    .eq("organization_id", row.organization_id)
    .eq("external_property_id", row.external_property_id);
  if (updated.error) {
    console.error("[beds24/tick] attempt count update failed", {
      code: updated.error.code,
      externalPropertyId: row.external_property_id,
    });
  }
  return { attempts, externalPropertyId: row.external_property_id, result: "failed" };
}

export async function refreshDeferredBeds24Properties(
  supabase: Client,
  rows: DeferredRefreshRow[],
  startedAt: number,
): Promise<DeferredRefreshOutcome[]> {
  const outcomes: DeferredRefreshOutcome[] = [];
  const stopped = new Set<string>();
  for (const row of rows) {
    if (Date.now() - startedAt > MAX_RUNTIME_MS) break;
    if (stopped.has(row.organization_id)) continue;
    const externalPropertyId = row.external_property_id;

    const scoped = await withBeds24OrganizationCredential(supabase, row.organization_id, async () => {
      // 웹훅이 지금 이 건물을 읽고 있으면 넘긴다 — 그 읽기가 끝나며 이 줄을 지운다.
      const lockName = priceWebhookRunLockName(row.organization_id, externalPropertyId);
      const lock = await acquireBeds24Lock(supabase, lockName, "beds24-tick", REFRESH_LOCK_TTL_MS);
      if (!lock.acquired) return { outcome: { externalPropertyId, result: "busy" } as DeferredRefreshOutcome, stop: false };
      try {
        const refreshed = await refreshBeds24Property(supabase, row.organization_id, externalPropertyId, "tick");
        if (refreshed.yielded) {
          // 그 회사(연결)의 쿨다운이 켜졌거나 새 가격 작업이 들어왔다. 그 회사 나머지 줄도 똑같이 물러난다.
          return { outcome: { externalPropertyId, reason: refreshed.yielded, result: "yielded" } as DeferredRefreshOutcome, stop: true };
        }
        if (refreshed.skipped.length === 0) {
          return { outcome: { externalPropertyId, result: "refreshed", rows: refreshed.rows } as DeferredRefreshOutcome, stop: false };
        }
        const outcome = await recordFailure(supabase, row, refreshed.skipped.join(","));
        // 429 로 실패했다면 그 연결의 쿨다운이 방금 켜졌다. 그 회사 나머지 건물도 같은 벽에 부딪친다.
        return { outcome, stop: (await getBeds24Cooldown(supabase)).active };
      } finally {
        await releaseBeds24Lock(supabase, lockName, lock.lockId);
      }
    });

    if (!scoped.ok) {
      outcomes.push(await recordFailure(supabase, row, scoped.reason));
      continue;
    }
    outcomes.push(scoped.value.outcome);
    if (scoped.value.stop) stopped.add(row.organization_id);
  }
  return outcomes;
}
