import "server-only";

import { logActivityAfterResponse } from "@/lib/activity-log";
import type { ActivityChange } from "@/lib/activity-log-model";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Json } from "@/types/database";

/**
 * 청소 · 청소 배정 활동 로그(docs/product/57 §7 — 3단계 청소).
 *
 * - 방 이름은 원래 이름(정규 이름) 그대로 `metadata.room` · `metadata.rooms` 에 — 화면이 번역한다.
 * - 메모 본문은 남기지 않는다(있었는지만).
 * - 응답을 막지 않게 `logActivityAfterResponse` — 던지지 않는다.
 */

type CleaningActor = { organization: { id: string }; user: { id: string; name?: string | null } };

export type CleaningLogOptions = {
  targetType: string;
  targetId?: string | null;
  targetLabel?: string | null;
  changes?: ActivityChange[];
  metadata?: Record<string, Json>;
  result?: "succeeded" | "failed";
  errorCode?: string | null;
  groupKey?: string | null;
};

export async function logCleaningActivity(session: CleaningActor, action: string, options: CleaningLogOptions): Promise<void> {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name ?? null,
    feature: "cleaning",
    action,
    targetType: options.targetType,
    targetId: options.targetId ?? null,
    targetLabel: options.targetLabel ?? null,
    changes: options.changes,
    metadata: options.metadata,
    result: options.result,
    errorCode: options.errorCode ?? null,
    groupKey: options.groupKey ?? null,
  });
}

/** 로그에 적을 사람 이름(이미 이 조직 현장 멤버로 확인한 id 만 넘긴다). 읽기 실패면 빈 표 — 로그만 이름이 빠진다. */
/** 기록에 적을 직원 이름 — 이 회사 구성원(지난 구성원 포함)만. 다른 회사 사람 이름은 기록에 들어가지 않는다. */
export async function cleaningPersonNames(organizationId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = [...new Set(ids)].slice(0, 50);
  if (unique.length === 0) return names;
  const client = getSupabaseServiceClient();
  const members = await client.from("memberships").select("user_id").eq("organization_id", organizationId).in("user_id", unique);
  const memberIds = [...new Set(((members.data ?? []) as { user_id: string }[]).map((row) => row.user_id))];
  if (memberIds.length === 0) return names;
  const { data } = await client.from("profiles").select("id, name").in("id", memberIds);
  for (const row of (data ?? []) as { id: string; name: string | null }[]) if (row.name) names.set(row.id, row.name);
  return names;
}
