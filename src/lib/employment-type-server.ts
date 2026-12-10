import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { groupEmploymentHistoryByUser, type EmploymentHistoryRow } from "@/lib/employment-type";

/**
 * 고용 형태 이력 읽기 — 0-J J3d. **회사당 한 번**(사람마다 따로 읽지 않는다): 필요한 사람 목록을 `.in` 으로, 없으면 회사 전체를 1,000행씩 끝까지.
 * 판정은 순수 함수(`resolveEmploymentType` · `isHourlyOn`)가 한다. 읽기 실패는 던진다 — 부르는 쪽이 닫힌 쪽으로 처리한다.
 * service-role 클라이언트를 받는다(이 표의 RLS 는 급여 권한자만 읽게 되어 있어, 연차 · 청소 판정은 서버가 회사로 거른다).
 */

type Client = SupabaseClient<Database>;
export type EmploymentHistoryUserRow = EmploymentHistoryRow & { user_id: string };

const PAGE_SIZE = 1000;

export class EmploymentHistoryReadError extends Error {
  constructor(cause?: unknown) {
    super("employment_type_history read failed");
    this.name = "EmploymentHistoryReadError";
    this.cause = cause;
  }
}

export async function loadEmploymentHistoryByUser(
  client: Client,
  organizationId: string,
  userIds?: readonly string[],
): Promise<Map<string, EmploymentHistoryUserRow[]>> {
  if (userIds && userIds.length === 0) return new Map();
  const ids = userIds ? [...new Set(userIds)] : null;
  const out: EmploymentHistoryUserRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = client
      .from("employment_type_history")
      .select("user_id, employment_type, effective_from, effective_to")
      .eq("organization_id", organizationId);
    if (ids) query = query.in("user_id", ids);
    const { data, error } = await query.order("id", { ascending: true }).range(from, from + PAGE_SIZE - 1);
    if (error) throw new EmploymentHistoryReadError(error);
    const rows = (data ?? []) as EmploymentHistoryUserRow[];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return groupEmploymentHistoryByUser(out);
}
