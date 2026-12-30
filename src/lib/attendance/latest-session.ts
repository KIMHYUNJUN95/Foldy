import "server-only";

import type { AttendanceSessionRow } from "@/lib/attendance";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

export type LatestSession = Pick<AttendanceSessionRow, "id" | "status" | "operating_date" | "clock_in_at" | "clock_in_site_id" | "clock_in_method" | "clock_out_at">;

/**
 * 이 회사에서 내 **마지막에 만든** 근무 — 앱 출근의 `basis`(docs/planning/23a §7-22). 주는 쪽(`GET /attendance`)과 확인하는
 * 쪽(`punchAttendance`)이 이 함수 하나를 쓴다. 날짜가 아니라 만든 순서라, 어떤 근무든 새로 생기면 값이 바뀐다.
 */
export async function readLatestSession(
  service: ReturnType<typeof getSupabaseServiceClient>,
  organizationId: string,
  userId: string,
): Promise<{ ok: true; row: LatestSession | null } | { ok: false; error: { message: string } }> {
  const { data, error } = await service
    .from("attendance_sessions")
    .select("id, status, operating_date, clock_in_at, clock_in_site_id, clock_in_method, clock_out_at")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  return error ? { ok: false, error } : { ok: true, row: data };
}
