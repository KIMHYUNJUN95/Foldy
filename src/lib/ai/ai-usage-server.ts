import "server-only";

/**
 * 설정 › AI 「이번 달 사용량」 — 51a §12-1(2026-12-18 결정 1).
 * 한도 중 쓴 만큼(%) · 종류별 횟수만 돌려준다. 돈(micro USD)은 화면으로 보내지 않는다.
 * 달은 도쿄 달(`tokyoMonthBounds`), 횟수는 비용 합계(`guest_reply_assist_cost_since_org`)와 같은 기록을 센다.
 */
import { aiUsagePercent, type AiUsageCounts, type AiUsageSummary } from "@/lib/ai/ai-settings-model";
import { guestAiCapsFor, orgMonthlyCostMicroUsd } from "@/lib/guest-messages/ai-assist-server";
import { tokyoMonthBounds } from "@/lib/guest-messages/ai-assist-model";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

function countOf(result: { count: number | null; error: { code?: string } | null }, what: string): number {
  if (result.error) throw new Error(`${what}: ${result.error.code ?? "unknown"}`);
  return result.count ?? 0;
}

async function loadCounts(service: Service, organizationId: string, since: string, until: string): Promise<AiUsageCounts> {
  const [drafts, candidateRuns, kbRuns, testChats] = await Promise.all([
    service
      .from("guest_reply_assist_events")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .in("kind", ["draft", "direct"])
      .gte("created_at", since)
      .lt("created_at", until),
    service
      .from("guest_reply_candidate_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .gte("started_at", since)
      .lt("started_at", until),
    service
      .from("ai_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("kind", "kb_extract")
      .is("eval_set_id", null)
      .gte("created_at", since)
      .lt("created_at", until),
    service
      .from("ai_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("kind", "test_chat")
      .is("eval_set_id", null)
      .gte("created_at", since)
      .lt("created_at", until),
  ]);
  return {
    drafts: countOf(drafts, "draft count"),
    kbCandidates: countOf(candidateRuns, "candidate count") + countOf(kbRuns, "kb count"),
    testChats: countOf(testChats, "test chat count"),
  };
}

/** 읽기 실패는 던지지 않고 그 칸만 비운다(설정 화면은 사용량을 못 읽어도 열린다). */
export async function loadAiUsageSummary(
  service: Service,
  organizationId: string,
  capBlocked: "zero" | "reached" | null,
  now: Date,
): Promise<AiUsageSummary> {
  const { start, endExclusive } = tokyoMonthBounds(now);
  const [counts, spent, caps] = await Promise.all([
    loadCounts(service, organizationId, start, endExclusive).catch((error: unknown) => {
      console.error("[ai-usage] counts failed", error instanceof Error ? error.message : "unknown");
      return null;
    }),
    orgMonthlyCostMicroUsd(service, organizationId, now).catch(() => null),
    guestAiCapsFor(service, organizationId).catch(() => null),
  ]);
  return {
    percent: aiUsagePercent({ spentMicroUsd: spent, capMicroUsd: caps?.orgCapMicroUsd ?? null, capBlocked }),
    counts,
  };
}
