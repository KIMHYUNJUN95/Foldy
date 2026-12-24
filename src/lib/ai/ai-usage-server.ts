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
  // 한 번 실행 = 한 줄(`ai_runs`). 시험셋 실행은 회사 사용량이 아니라서 뺀다.
  const runs = (kind: "kb_extract" | "test_chat" | "auto_send" | "yura_chat" | "yura_memory") =>
    service
      .from("ai_runs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("kind", kind)
      .is("eval_set_id", null)
      .gte("created_at", since)
      .lt("created_at", until);
  const [drafts, candidateRuns, kbRuns, testChats, autoReplies, yuraChats, yuraMemories] = await Promise.all([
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
    runs("kb_extract"),
    runs("test_chat"),
    runs("auto_send"),
    runs("yura_chat"),
    runs("yura_memory"),
  ]);
  return {
    drafts: countOf(drafts, "draft count"),
    kbCandidates: countOf(candidateRuns, "candidate count") + countOf(kbRuns, "kb count"),
    testChats: countOf(testChats, "test chat count"),
    // AI 자동 응답(51d) — 답 만들기 · 직원 답과 비교하기. 비교도 회사 월 한도를 쓴다.
    autoReplies: countOf(autoReplies, "auto reply count"),
    // 「유라에게 묻기」(51b) — 질문 · 기억 요약은 저마다 한 줄. 화면에 그리는 것은 Y4.
    yuraChats: countOf(yuraChats, "yura chat count"),
    yuraMemories: countOf(yuraMemories, "yura memory count"),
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
