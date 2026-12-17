// 「단계마다 한 번」 알림의 이미 보냄 표시(묶음 4-b, 2026-12-16) — `notification_sent_marks`.
// 알림 줄의 dedupe 키는 보관 기간(30~365일)이 지나거나 받은 사람이 알림함에서 지우면 함께 잊힌다. 같은 조건을 매일 다시 훑는 알림
// (재류카드 만료 단계 · 번역 한도 · 안 닫힌 근무 단계)은 이 표시를 먼저 본다 — 기기 끊김의 `offline_notified_at` 와 같은 생각.
// 표가 아직 없으면(마이그레이션 202701100101 전) 표시 없이 예전처럼 dedupe 키만으로 돈다.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

type Service = SupabaseClient<Database>;
type MaybeError = { code?: string | null } | null | undefined;

/** 표 없음(42P01 · PGRST205 · PGRST106) — 마이그레이션 전. */
function isMissingTable(error: MaybeError): boolean {
  const code = error?.code ?? "";
  return code === "42P01" || code === "PGRST205" || code === "PGRST106";
}

/** `.in()` 한 번에 넣는 키 수 — 키가 많아도 요청 주소 길이 한도를 넘지 않게 나눠 읽는다. */
export const SENT_MARK_READ_CHUNK = 100;

/** 이미 보낸 키. 표가 없으면 빈 집합. 그 밖의 읽기 오류는 던진다(부르는 크론이 다음 틱에 다시). */
export async function loadSentMarks(service: Service, organizationId: string, keys: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(keys)];
  const sent = new Set<string>();
  for (let from = 0; from < unique.length; from += SENT_MARK_READ_CHUNK) {
    const { data, error } = await service
      .from("notification_sent_marks")
      .select("mark_key")
      .eq("organization_id", organizationId)
      .in("mark_key", unique.slice(from, from + SENT_MARK_READ_CHUNK));
    if (error) {
      if (isMissingTable(error)) return new Set();
      throw new Error(`notification_sent_marks_read_failed:${error.code ?? "unknown"}`);
    }
    for (const row of data ?? []) sent.add(row.mark_key);
  }
  return sent;
}

/** 보냄 표시 하나. 이미 있으면(23505) 그대로 · 표가 없으면 건너뜀 · 다른 오류는 코드만 남긴다(알림은 이미 갔다). */
export async function recordSentMark(service: Service, organizationId: string, key: string): Promise<void> {
  const { error } = await service.from("notification_sent_marks").insert({ organization_id: organizationId, mark_key: key });
  if (!error || error.code === "23505" || isMissingTable(error)) return;
  console.error("[notifications] sent mark write failed", error.code ?? "unknown");
}
