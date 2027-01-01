import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppSession } from "@/lib/session";
import { getTimestampRange, type RequestDateFilter } from "@/lib/request-filters";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

/**
 * 읽기 함수에 넘길 수 있는 DB 클라이언트(2027-01-02, docs/planning/23a §7-30). 웹은 넘기지 않는다(지금처럼 쿠키 세션 클라이언트를 만든다).
 * 직원 앱 API 는 Bearer 토큰으로 만든 **사용자 권한(RLS) 클라이언트**를 넘긴다 — 쿠키가 없어서다. service-role 을 넘기지 않는다.
 * 어느 쪽이든 회사 조건(`organization_id = session.organization.id`)은 함수 안에서 건다.
 */
export type RequestReadClient = SupabaseClient<Database>;
import type { MaintenanceStatus } from "@/lib/maintenance-constants";

export type MaintenanceReportRow =
  Database["public"]["Tables"]["maintenance_reports"]["Row"];

// 도메인 상수는 클라이언트 안전 모듈에 둔다 (이 모듈은 서버 Supabase 클라이언트를 끌어오고,
// 그러면 이를 쓰는 클라이언트 컴포넌트에 `next/headers` 가 딸려 온다). 기존 호출처를 위해 다시 내보낸다.
export {
  maintenanceCategories,
  maintenancePriorities,
  maintenanceStatuses,
  isMaintenanceCategory,
  isMaintenancePriority,
  isMaintenanceStatus,
  isMaintenanceTerminal,
  MAINTENANCE_AGING_HOURS,
  MAINTENANCE_RESOLUTION_IMAGE_LIMIT,
  type MaintenanceCategory,
  type MaintenancePriority,
  type MaintenanceStatus,
} from "@/lib/maintenance-constants";

export type MaintenanceReportWithReporter = MaintenanceReportRow & {
  reporter_name: string;
  /** 완료/무효를 실제로 처리한 사람. 아직 처리 전이면 null. */
  completed_by_name: string | null;
};

type ProfileName = { id: string; name: string };

type MaintenanceReportFilters = RequestDateFilter & {
  status?: MaintenanceStatus;
};

// 신고자 + 완료 처리자 이름을 한 번의 profiles 조회로 붙인다 (PostgREST join 대신 배치 조회 —
// 이 코드베이스의 기존 패턴).
async function attachNames(
  items: MaintenanceReportRow[],
  client?: RequestReadClient,
): Promise<MaintenanceReportWithReporter[]> {
  if (items.length === 0) return [];
  const supabase = client ?? (await getSupabaseServerClient());
  const ids = new Set<string>();
  for (const item of items) {
    ids.add(item.reported_by_user_id);
    if (item.completed_by) ids.add(item.completed_by);
  }
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, name")
    .in("id", [...ids]);
  const names = new Map(
    ((profiles ?? []) as ProfileName[]).map((p) => [p.id, p.name] as const),
  );
  return items.map((item) => ({
    ...item,
    reporter_name: names.get(item.reported_by_user_id) ?? "",
    completed_by_name: item.completed_by ? (names.get(item.completed_by) ?? null) : null,
  }));
}

export async function getOrgMaintenanceReports(
  session: AppSession,
  filters: MaintenanceReportFilters = {},
  client?: RequestReadClient,
): Promise<MaintenanceReportWithReporter[]> {
  const supabase = client ?? (await getSupabaseServerClient());
  const range = getTimestampRange(filters);
  let query = supabase
    .from("maintenance_reports")
    .select("*")
    .eq("organization_id", session.organization.id);
  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (range.from) {
    query = query.gte("created_at", range.from);
  }
  if (range.to) {
    query = query.lt("created_at", range.to);
  }
  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return attachNames((data ?? []) as MaintenanceReportRow[], client);
}

export async function getMaintenanceReportById(
  session: AppSession,
  id: string,
  client?: RequestReadClient,
  /** `throwOnError`: DB 오류를 「없음」과 구분해 던진다(앱 API — 다시 시도할 수 있는 500). 웹은 넘기지 않아 예전 그대로다. */
  options?: { throwOnError?: boolean },
): Promise<MaintenanceReportWithReporter | null> {
  const supabase = client ?? (await getSupabaseServerClient());
  const { data, error } = await supabase
    .from("maintenance_reports")
    .select("*")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  // 22P02 = id 모양이 아님 → 없음.
  if (error && options?.throwOnError && error.code !== "22P02") throw new Error("maintenance_reports read failed");
  if (!data) return null;
  const [withNames] = await attachNames([data as MaintenanceReportRow], client);
  return withNames ?? null;
}

export async function getMyMaintenanceReportById(
  session: AppSession,
  id: string,
  client?: RequestReadClient,
): Promise<MaintenanceReportRow | null> {
  const supabase = client ?? (await getSupabaseServerClient());
  const { data } = await supabase
    .from("maintenance_reports")
    .select("*")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .eq("reported_by_user_id", session.user.id)
    .maybeSingle();
  return (data as MaintenanceReportRow | null) ?? null;
}

export async function getMyMaintenanceReports(
  session: AppSession,
  filters: RequestDateFilter = {},
  client?: RequestReadClient,
): Promise<MaintenanceReportRow[]> {
  const supabase = client ?? (await getSupabaseServerClient());
  const range = getTimestampRange(filters);
  let query = supabase
    .from("maintenance_reports")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("reported_by_user_id", session.user.id);
  if (range.from) {
    query = query.gte("created_at", range.from);
  }
  if (range.to) {
    query = query.lt("created_at", range.to);
  }
  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as MaintenanceReportRow[];
}
