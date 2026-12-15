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

type Service = SupabaseClient<Database>;

export const MESSAGE_SOURCE_LABELS = ["auto_rule", "staff", "ai_draft", "ai_auto"] as const;
export type MessageSourceLabel = (typeof MESSAGE_SOURCE_LABELS)[number];

export type EvidenceChip = {
  id: string;
  /** 주제 이름(회사 주제면 그 이름 · 아니면 주제 키). */
  name: string;
  topicKey: string;
  scope: KbEvidenceSnapshot["scope"];
  buildingId: string | null;
  roomId: string | null;
  /** 지금은 지워진(또는 보관된) 항목. */
  deleted: boolean;
};

export type MessageProvenance = {
  messageId: string;
  source: MessageSourceLabel | null;
  runId: string | null;
  decision: "draft" | "auto" | "handoff" | null;
  evidence: EvidenceChip[];
};

export function sourceLabelOf(origin: string | null): MessageSourceLabel | null {
  return (MESSAGE_SOURCE_LABELS as readonly string[]).includes(origin ?? "") ? (origin as MessageSourceLabel) : null;
}

function parseSnapshot(value: unknown): KbEvidenceSnapshot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.topicKey !== "string") return [];
    const scope = row.scope === "room" || row.scope === "building" ? row.scope : "org";
    return [{
      id: row.id,
      topicKey: row.topicKey,
      scope,
      buildingId: typeof row.buildingId === "string" ? row.buildingId : null,
      roomId: typeof row.roomId === "string" ? row.roomId : null,
    }];
  });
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

  const runIds = [...new Set((messages ?? []).map((row) => row.ai_run_id).filter((id): id is string => Boolean(id)))];
  const runs = new Map<string, { decision: string | null; snapshot: KbEvidenceSnapshot[] }>();
  if (runIds.length > 0) {
    const { data, error: runError } = await service
      .from("ai_runs")
      .select("id, decision, kb_evidence")
      .eq("organization_id", input.organizationId)
      .in("id", runIds);
    if (runError) throw new Error(`provenance runs read failed: ${runError.code ?? "unknown"}`);
    for (const row of data ?? []) runs.set(row.id, { decision: row.decision, snapshot: parseSnapshot(row.kb_evidence) });
  }

  const snapshots = [...runs.values()].flatMap((run) => run.snapshot);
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

  for (const row of messages ?? []) {
    const run = row.ai_run_id ? runs.get(row.ai_run_id) : undefined;
    const decision = run?.decision === "draft" || run?.decision === "auto" || run?.decision === "handoff" ? run.decision : null;
    out.set(row.id, {
      messageId: row.id,
      source: sourceLabelOf(row.origin),
      runId: run ? row.ai_run_id : null,
      decision,
      evidence: (run?.snapshot ?? []).map((item) => ({
        ...item,
        name: names.get(item.topicKey) ?? item.topicKey,
        deleted: !alive.has(item.id),
      })),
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
