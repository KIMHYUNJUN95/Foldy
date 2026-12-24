import "server-only";

/**
 * 메시지 출처 · 근거 읽기 / 잇기(묶음 D) — 화면(① 메시지함 근거 칩 · 출처 표시)이 쓸 서버 계약. docs/product/51a §11.
 *
 * - 출처 표시값: `auto_rule`(자동 안내) · `staff`(사람) · `ai_draft`(AI 초안) · `ai_auto`(AI 자동). 손님 · 시스템 줄은 표시 없음(null).
 * - 근거: `guest_messages.ai_run_id` → `ai_runs.kb_evidence`(스냅샷). 지금 없는 항목은 `deleted: true` 로 이름만 남긴다.
 * - 모든 읽기 · 쓰기에 조직 조건 — 남의 회사 run 을 가리키지 못한다(DB 도 (ai_run_id, organization_id) 외래 키).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { loadTopicNames, type KbEvidenceSnapshot } from "@/lib/ai/kb-search";
import {
  MESSAGE_SOURCE_LABELS,
  sourceLabelOf,
  type EvidenceChip,
  type MessageProvenance,
  type MessageSourceLabel,
} from "@/lib/ai/provenance-types";

type Service = SupabaseClient<Database>;

export { MESSAGE_SOURCE_LABELS, sourceLabelOf, type EvidenceChip, type MessageProvenance, type MessageSourceLabel };

type ReferenceSnapshot = { id: string; sourceId: string; title: string; page: number | null; scope: KbEvidenceSnapshot["scope"] };
type Snapshot = { kb: KbEvidenceSnapshot[]; references: ReferenceSnapshot[] };

function scopeOf(value: unknown): KbEvidenceSnapshot["scope"] {
  return value === "room" || value === "building" ? value : "org";
}

/** `ai_runs.kb_evidence` — KB 줄(kind 없음 · 예전 기록)과 자료 줄(`kind: "reference"`, E2-c)이 섞여 있다. */
function parseSnapshot(value: unknown): Snapshot {
  const out: Snapshot = { kb: [], references: [] };
  if (!Array.isArray(value)) return out;
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string") continue;
    if (row.kind === "reference") {
      if (typeof row.sourceId !== "string") continue;
      out.references.push({
        id: row.id,
        sourceId: row.sourceId,
        title: typeof row.title === "string" ? row.title : "",
        page: typeof row.page === "number" && Number.isInteger(row.page) && row.page > 0 ? row.page : null,
        scope: scopeOf(row.scope),
      });
      continue;
    }
    if (typeof row.topicKey !== "string") continue;
    out.kb.push({
      id: row.id,
      topicKey: row.topicKey,
      scope: scopeOf(row.scope),
      buildingId: typeof row.buildingId === "string" ? row.buildingId : null,
      roomId: typeof row.roomId === "string" ? row.roomId : null,
    });
  }
  return out;
}

type RunProvenance = { decision: MessageProvenance["decision"]; conflict: boolean; evidence: EvidenceChip[] };

/** run → 근거 칩. 보낸 메시지(출처 줄)와 아직 보내지 않은 AI 답(대기 답)이 같이 쓴다. 이 회사 run 만. */
export async function loadRunProvenance(
  service: Service,
  input: { organizationId: string; runIds: readonly string[]; locale: string },
): Promise<Map<string, RunProvenance>> {
  const out = new Map<string, RunProvenance>();
  const runIds = [...new Set(input.runIds)];
  const runs = new Map<string, { decision: string | null; snapshot: Snapshot; conflict: boolean }>();
  if (runIds.length > 0) {
    const { data, error: runError } = await service
      .from("ai_runs")
      .select("id, decision, decision_reasons, kb_evidence")
      .eq("organization_id", input.organizationId)
      .in("id", runIds);
    if (runError) throw new Error(`provenance runs read failed: ${runError.code ?? "unknown"}`);
    for (const row of data ?? []) {
      runs.set(row.id, {
        decision: row.decision,
        snapshot: parseSnapshot(row.kb_evidence),
        conflict: (row.decision_reasons ?? []).includes("reference_conflict"),
      });
    }
  }

  const snapshots = [...runs.values()].flatMap((run) => run.snapshot.kb);
  const itemIds = [...new Set(snapshots.map((item) => item.id))];
  const alive = new Set<string>();
  if (itemIds.length > 0) {
    const { data, error: itemError } = await service
      .from("knowledge_items")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("status", "approved")
      .in("id", itemIds);
    if (itemError) throw new Error(`provenance items read failed: ${itemError.code ?? "unknown"}`);
    for (const row of data ?? []) alive.add(row.id);
  }
  const names = await loadTopicNames(service, input.organizationId, snapshots.map((item) => item.topicKey), input.locale);
  // 자료 칩 이름은 지금 제목 — 자료가 지워졌으면 기록 때 제목 + deleted.
  const sourceIds = [...new Set([...runs.values()].flatMap((run) => run.snapshot.references.map((ref) => ref.sourceId)))];
  const sourceTitles = new Map<string, string>();
  if (sourceIds.length > 0) {
    const { data, error: sourceError } = await service
      .from("knowledge_sources")
      .select("id, title")
      .eq("organization_id", input.organizationId)
      .in("id", sourceIds);
    if (sourceError) throw new Error(`provenance sources read failed: ${sourceError.code ?? "unknown"}`);
    for (const row of data ?? []) sourceTitles.set(row.id, row.title);
  }

  for (const [id, run] of runs) {
    out.set(id, {
      decision: run.decision === "draft" || run.decision === "auto" || run.decision === "handoff" ? run.decision : null,
      conflict: run.conflict,
      evidence: [
        ...run.snapshot.kb.map((item): EvidenceChip => ({
          ...item,
          kind: "kb",
          sourceId: null,
          page: null,
          name: names.get(item.topicKey) ?? item.topicKey,
          deleted: !alive.has(item.id),
        })),
        ...run.snapshot.references.map((ref): EvidenceChip => ({
          kind: "reference",
          id: ref.id,
          name: sourceTitles.get(ref.sourceId) ?? ref.title,
          topicKey: "",
          sourceId: ref.sourceId,
          page: ref.page,
          scope: ref.scope,
          buildingId: null,
          roomId: null,
          deleted: !sourceTitles.has(ref.sourceId),
        })),
      ],
    });
  }
  return out;
}

export async function loadMessageProvenance(
  service: Service,
  input: { organizationId: string; messageIds: readonly string[]; locale: string },
): Promise<Map<string, MessageProvenance>> {
  const out = new Map<string, MessageProvenance>();
  const ids = [...new Set(input.messageIds)];
  if (ids.length === 0) return out;
  const { data: messages, error } = await service
    .from("guest_messages")
    .select("id, origin, ai_run_id")
    .eq("organization_id", input.organizationId)
    .in("id", ids);
  if (error) throw new Error(`provenance messages read failed: ${error.code ?? "unknown"}`);

  const runs = await loadRunProvenance(service, {
    organizationId: input.organizationId,
    runIds: (messages ?? []).map((row) => row.ai_run_id).filter((id): id is string => Boolean(id)),
    locale: input.locale,
  });
  for (const row of messages ?? []) {
    const run = row.ai_run_id ? runs.get(row.ai_run_id) : undefined;
    out.set(row.id, {
      messageId: row.id,
      source: sourceLabelOf(row.origin),
      runId: run ? row.ai_run_id : null,
      decision: run?.decision ?? null,
      evidence: run?.evidence ?? [],
      referenceConflict: run?.conflict ?? false,
    });
  }
  return out;
}

/**
 * 보낸 메시지를 그 초안의 run 에 잇는다 — 같은 조직 · 같은 대화의 run 과 우리가 보낸(host) 메시지일 때만(아니면 false, 메시지는 그대로).
 * 이미 다른 run 에 이어진 메시지는 바꾸지 않는다.
 */
export async function linkMessageToRun(
  service: Service,
  input: { organizationId: string; messageId: string; runId: string },
): Promise<boolean> {
  const { data: run, error: runError } = await service
    .from("ai_runs")
    .select("id, conversation_id")
    .eq("organization_id", input.organizationId)
    .eq("id", input.runId)
    .maybeSingle();
  if (runError) throw new Error(`run link read failed: ${runError.code ?? "unknown"}`);
  if (!run?.conversation_id) return false;
  const { data, error } = await service
    .from("guest_messages")
    .update({ ai_run_id: input.runId })
    .eq("organization_id", input.organizationId)
    .eq("id", input.messageId)
    .eq("conversation_id", run.conversation_id)
    .eq("direction", "host")
    .is("ai_run_id", null)
    .select("id");
  if (error) throw new Error(`run link failed: ${error.code ?? "unknown"}`);
  return (data ?? []).length > 0;
}
