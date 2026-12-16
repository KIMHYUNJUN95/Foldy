"use server";

/**
 * 참고 자료 한 건 상세(묶음 E2 화면) — 오른쪽 패널의 읽은 기록 · 가린 대목 · 열린 「가리기가 틀림」 신고. 읽기 전용 · PC · 모바일 공용.
 *
 * - 권한은 목록과 같다(`referenceList` = 보기, 지원 보기도). 조직 id 는 세션에서, 읽기는 service_role + 조직 조건.
 * - 대목 글은 저장 전에 이미 가린 글이다(진짜 값 없음). 가린 곳이 있는 대목만 보낸다(패널 「가린 값」).
 * - 신고 처리(`resolveReferenceMaskReport`)는 신고 id 가 있어야 해서 열린 신고 목록을 같이 준다.
 */

import { canDoKbAction } from "@/config/ai-guest-policy";
import { isUuid } from "@/lib/ai/kb-model";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type ReferenceReadRecord = {
  id: string;
  at: string;
  outcome: "imported" | "skipped" | "failed" | "deferred" | "other";
  reasonKey: string | null;
  trigger: "daily" | "manual" | null;
};

export type ReferenceMaskedChunk = { id: string; page: number | null; ord: number; body: string };

export type ReferenceOpenReport = { id: string; chunkId: string | null; page: number | null; note: string | null; createdAt: string };

export type ReferenceDetailResult =
  | { ok: true; history: ReferenceReadRecord[]; masked: ReferenceMaskedChunk[]; reports: ReferenceOpenReport[] }
  | { ok: false; error: "forbidden" | "invalid" | "not_found" | "failed" };

const HISTORY_MAX = 12;
const CHUNK_SCAN_MAX = 400;
const MASKED_MAX = 20;
const MASK_RE = /\[…\]|\{wifi\}|\{entry_code_room\}/;

export async function getReferenceSourceDetail(sourceId: unknown): Promise<ReferenceDetailResult> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "forbidden" };
  if (!canDoKbAction("referenceList", session.capabilities, session.supportMode)) return { ok: false, error: "forbidden" };
  if (!isUuid(sourceId)) return { ok: false, error: "invalid" };
  const organizationId = session.organization.id;
  try {
    const service = getSupabaseServiceClient();
    const source = await service.from("knowledge_sources").select("id").eq("organization_id", organizationId).eq("id", sourceId).limit(1);
    if (source.error) throw new Error(`source read: ${source.error.code ?? "unknown"}`);
    if (!source.data?.length) return { ok: false, error: "not_found" };

    const [items, chunks, reports] = await Promise.all([
      service
        .from("ai_import_job_items")
        .select("id, job_id, outcome, reason_key, created_at")
        .eq("organization_id", organizationId)
        .eq("source_id", sourceId)
        .order("created_at", { ascending: false })
        .limit(HISTORY_MAX),
      service
        .from("knowledge_source_chunks")
        .select("id, page, ord, body")
        .eq("organization_id", organizationId)
        .eq("source_id", sourceId)
        .order("ord", { ascending: true })
        .limit(CHUNK_SCAN_MAX),
      service
        .from("knowledge_mask_reports")
        .select("id, chunk_id, page, note, created_at")
        .eq("organization_id", organizationId)
        .eq("source_id", sourceId)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
    if (items.error) throw new Error(`items read: ${items.error.code ?? "unknown"}`);
    if (chunks.error) throw new Error(`chunks read: ${chunks.error.code ?? "unknown"}`);
    if (reports.error) throw new Error(`reports read: ${reports.error.code ?? "unknown"}`);

    const itemRows = (items.data ?? []) as Array<{ id: string; job_id: string; outcome: string; reason_key: string | null; created_at: string }>;
    const jobIds = [...new Set(itemRows.map((row) => row.job_id))];
    const triggers = new Map<string, { trigger: "daily" | "manual" | null; at: string | null }>();
    if (jobIds.length > 0) {
      const jobs = await service
        .from("ai_import_jobs")
        .select("id, trigger, started_at, finished_at")
        .eq("organization_id", organizationId)
        .in("id", jobIds);
      if (jobs.error) throw new Error(`jobs read: ${jobs.error.code ?? "unknown"}`);
      for (const job of (jobs.data ?? []) as Array<{ id: string; trigger: "daily" | "manual" | null; started_at: string | null; finished_at: string | null }>) {
        triggers.set(job.id, { trigger: job.trigger, at: job.finished_at ?? job.started_at });
      }
    }
    const outcomes = new Set(["imported", "skipped", "failed", "deferred"]);
    const history: ReferenceReadRecord[] = itemRows.map((row) => {
      const job = triggers.get(row.job_id);
      return {
        id: row.id,
        at: job?.at ?? row.created_at,
        outcome: outcomes.has(row.outcome) ? (row.outcome as ReferenceReadRecord["outcome"]) : "other",
        reasonKey: row.reason_key,
        trigger: job?.trigger ?? null,
      };
    });

    const reportRows = (reports.data ?? []) as Array<{ id: string; chunk_id: string | null; page: number | null; note: string | null; created_at: string }>;
    const reported = new Set(reportRows.map((row) => row.chunk_id).filter(Boolean));
    const masked = ((chunks.data ?? []) as ReferenceMaskedChunk[])
      .filter((chunk) => MASK_RE.test(chunk.body) || reported.has(chunk.id))
      .slice(0, MASKED_MAX);

    return {
      ok: true,
      history,
      masked,
      reports: reportRows.map((row) => ({ id: row.id, chunkId: row.chunk_id, page: row.page, note: row.note, createdAt: row.created_at })),
    };
  } catch (error) {
    console.error("[knowledge-reference-detail]", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "failed" };
  }
}
