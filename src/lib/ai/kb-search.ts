import "server-only";

/**
 * KB 검색 · 근거 이름(묶음 D). docs/product/51a §11.
 *
 * - 검색은 DB 함수 `ai_kb_search` 하나 — 첫 인자가 조직(51 §4-3). service_role 만 부를 수 있다.
 * - 회사 KB 가 비어도(빈 회사) 빈 목록을 돌려줄 뿐 깨지지 않는다.
 * - 「근거 이름」 = 주제 이름(회사가 만든 주제는 그 이름 · 아니면 주제 키) + 범위. 항목에 제목 칸이 없다(51a §3-2).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { isDefaultTopicKey } from "@/lib/ai/kb-model";
import { getDictionary, isLocale } from "@/lib/i18n";

type Service = SupabaseClient<Database>;

export type KbHit = {
  itemId: string;
  scope: "org" | "building" | "room";
  topicKey: string;
  audience: "booked" | "inquiry";
  buildingId: string | null;
  roomId: string | null;
  validFrom: string | null;
  validUntil: string | null;
  status: "approved";
  /** 고른 언어 글(없으면 다른 언어 · 사람이 쓴 글 먼저). 글이 하나도 없으면 null. */
  lang: string | null;
  body: string | null;
};

export type KbSearchInput = {
  organizationId: string;
  buildingId: string | null;
  roomId: string | null;
  /** 손님 단계 — 확정 예약 = booked · 그 밖(문의 · 요청) = inquiry. */
  audience: "booked" | "inquiry";
  lang?: string | null;
  topicKeys?: readonly string[] | null;
  now?: Date;
  limit?: number;
  /**
   * 층으로 읽기(51a §10-18) — 주제마다 회사 · 건물 · 방 답을 같이 돌려준다(좁은 답 먼저).
   * 빼면 예전처럼 주제마다 가장 좁은 답 하나.
   */
  layered?: boolean;
};

export async function searchKnowledge(service: Service, input: KbSearchInput): Promise<KbHit[]> {
  const { data, error } = await service.rpc("ai_kb_search", {
    p_organization_id: input.organizationId,
    p_building_id: input.buildingId ?? undefined,
    p_room_id: input.roomId ?? undefined,
    p_audience: input.audience,
    p_lang: input.lang ?? undefined,
    p_topic_keys: input.topicKeys && input.topicKeys.length > 0 ? [...input.topicKeys] : undefined,
    p_now: (input.now ?? new Date()).toISOString(),
    p_limit: input.limit ?? 20,
    // 안 쓸 때는 인자를 보내지 않는다 — 함수가 아직 옛 서명인 DB 에서도 예전 읽기는 그대로 돈다.
    ...(input.layered ? { p_layered: true } : {}),
  });
  if (error) throw new Error(`kb search failed: ${error.code ?? "unknown"}`);
  return (data ?? []).map((row) => ({
    itemId: row.item_id,
    scope: row.scope as KbHit["scope"],
    topicKey: row.topic_key,
    audience: row.audience as KbHit["audience"],
    buildingId: row.building_id ?? null,
    roomId: row.room_id ?? null,
    validFrom: row.valid_from ?? null,
    validUntil: row.valid_until ?? null,
    status: "approved",
    lang: row.lang ?? null,
    body: row.body ?? null,
  }));
}

/** 회사 KB 항목 수(승인 여부 무관) — 0 이면 화면이 「KB 를 채워 주세요」. */
export async function countKnowledgeItems(service: Service, organizationId: string): Promise<number> {
  const { count, error } = await service
    .from("knowledge_items")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId);
  if (error) throw new Error(`kb count failed: ${error.code ?? "unknown"}`);
  return count ?? 0;
}

/** `ai_runs.kb_evidence` 한 줄 — 항목이 지워져도 주제 · 범위가 남는다. */
export type KbEvidenceSnapshot = {
  id: string;
  topicKey: string;
  scope: KbHit["scope"];
  buildingId: string | null;
  roomId: string | null;
};

export function evidenceSnapshot(hits: readonly KbHit[], ids: readonly string[]): KbEvidenceSnapshot[] {
  const wanted = new Set(ids);
  return hits
    .filter((hit) => wanted.has(hit.itemId))
    .map((hit) => ({ id: hit.itemId, topicKey: hit.topicKey, scope: hit.scope, buildingId: hit.buildingId, roomId: hit.roomId }));
}

/**
 * 주제 이름(언어별) — 기본 주제는 늘 사전(표 · 대시보드와 같게, 저장된 줄 이름은 안 씀 — 사전이 바뀌면 따라감),
 * 회사 주제는 회사가 붙인 이름, 없으면 주제 키 그대로.
 */
export async function loadTopicNames(
  service: Service,
  organizationId: string,
  topicKeys: readonly string[],
  locale: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>(topicKeys.map((key) => [key, key]));
  const dictionaryNames = getDictionary(isLocale(locale) ? locale : "en").guestMessages.aiState.topics as Record<string, string>;
  for (const key of topicKeys) {
    if (isDefaultTopicKey(key) && dictionaryNames[key]) out.set(key, dictionaryNames[key]);
  }
  const customKeys = [...new Set(topicKeys)].filter((key) => !isDefaultTopicKey(key));
  if (customKeys.length === 0) return out;
  const { data, error } = await service
    .from("knowledge_topics_custom")
    .select("key, name")
    .eq("organization_id", organizationId)
    .in("key", customKeys);
  if (error) throw new Error(`kb topic names failed: ${error.code ?? "unknown"}`);
  for (const row of data ?? []) {
    const names = (row.name ?? {}) as Record<string, unknown>;
    const picked = [names[locale], names.en, ...Object.values(names)].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    );
    if (picked) out.set(row.key, picked);
  }
  return out;
}

/** 회사가 「자동 금지」로 둔 주제 키. */
export async function loadNeverAutoTopics(service: Service, organizationId: string): Promise<string[]> {
  const { data, error } = await service
    .from("knowledge_topics_custom")
    .select("key")
    .eq("organization_id", organizationId)
    .eq("never_auto", true);
  if (error) throw new Error(`kb never-auto read failed: ${error.code ?? "unknown"}`);
  return (data ?? []).map((row) => row.key);
}
