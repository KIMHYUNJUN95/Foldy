import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppSession } from "@/lib/session";
import { getTimestampRange, type RequestDateFilter } from "@/lib/request-filters";
import type { LostItemStatus } from "@/lib/lost-found-constants";
import { getSessionSupabaseClient } from "@/lib/supabase/server";

/**
 * 읽기 함수에 넘길 수 있는 DB 클라이언트(2027-01-02, docs/planning/23a §7-30). 웹은 넘기지 않는다(지금처럼 쿠키 세션 클라이언트를 만든다).
 * 직원 앱 API 는 Bearer 토큰으로 만든 **사용자 권한(RLS) 클라이언트**를 넘긴다 — 쿠키가 없어서다. service-role 을 넘기지 않는다.
 * 어느 쪽이든 회사 조건(`organization_id = session.organization.id`)은 함수 안에서 건다.
 */
export type RequestReadClient = SupabaseClient<Database>;
import type { Database } from "@/types/database";

// 상태 배열·가드·상한은 client-safe 파일 하나에서만 정의하고 여기서 재수출한다
// (서버 lib을 client가 import 하면 next/headers가 클라 번들로 새기 때문).
export {
  lostItemStatuses,
  lostItemLinearStatuses,
  isLostItemStatus,
  isLostItemTerminal,
  LOST_FOUND_HANDLING_IMAGE_LIMIT,
  lostItemCategories,
  lostReturnMethods,
  isLostItemCategory,
  isLostReturnMethod,
  LOST_FOUND_STORAGE_DAYS,
  LOST_FOUND_DUE_SOON_DAYS,
  LOST_FOUND_DISPOSAL_RETENTION_DAYS,
  LOST_FOUND_PURGE_SOON_DAYS,
} from "@/lib/lost-found-constants";
export type {
  LostItemStatus,
  LostItemCategory,
  LostReturnMethod,
} from "@/lib/lost-found-constants";

export type LostItemRow = Database["public"]["Tables"]["lost_items"]["Row"];

// reporter_name = 등록자, handled_by_name = 마지막 처리자(반환·폐기 등). 종결 이력 표시에 쓴다.
export type LostItemWithReporter = LostItemRow & {
  reporter_name: string;
  handled_by_name: string | null;
};

type ProfileName = { id: string; name: string };

type LostItemFilters = RequestDateFilter & {
  status?: LostItemStatus;
};

async function attachReporterNames(
  session: Pick<AppSession, "organization">,
  items: LostItemRow[],
  client?: RequestReadClient,
): Promise<LostItemWithReporter[]> {
  if (items.length === 0) return [];
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const ids = new Set<string>();
  for (const item of items) {
    ids.add(item.reported_by_user_id);
    if (item.handled_by) ids.add(item.handled_by);
  }
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, name")
    .in("id", Array.from(ids));
  const names = new Map(
    ((profiles ?? []) as ProfileName[]).map((p) => [p.id, p.name] as const),
  );
  return items.map((item) => ({
    ...item,
    reporter_name: names.get(item.reported_by_user_id) ?? "",
    handled_by_name: item.handled_by ? (names.get(item.handled_by) ?? null) : null,
  }));
}

export async function getOrgLostItems(
  session: AppSession,
  filters: LostItemFilters = {},
  client?: RequestReadClient,
): Promise<LostItemWithReporter[]> {
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const range = getTimestampRange(filters);
  let query = supabase
    .from("lost_items")
    .select("*")
    .eq("organization_id", session.organization.id);
  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (range.from) {
    query = query.gte("found_at", range.from);
  }
  if (range.to) {
    query = query.lt("found_at", range.to);
  }
  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return attachReporterNames(session, (data ?? []) as LostItemRow[], client);
}

// 반환완료(returned) 분실물만 — 전용 목록 화면(/mobile/requests/lost-found/returned)용.
// found_at 기간 제한 없이 전량 반환하고, 처리 시각(handled_at) 최신순으로 정렬한다
// (오래전에 발견됐어도 최근에 반환된 건이 위로).
export async function getReturnedLostItems(
  session: AppSession,
  client?: RequestReadClient,
): Promise<LostItemWithReporter[]> {
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const { data, error } = await supabase
    .from("lost_items")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("status", "returned")
    .order("handled_at", { ascending: false, nullsFirst: false })
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return attachReporterNames(session, (data ?? []) as LostItemRow[], client);
}

// 폐기(disposed) 분실물만 — 전용 목록 화면(/mobile/requests/lost-found/disposed)용.
// getReturnedLostItems 미러. 자동 폐기(handled_by null)·수동 폐기 모두 포함하고, 처리 시각
// (handled_at) 최신순으로 정렬한다. 90일 자동삭제 전까지의 폐기 내역을 현장에서 조회한다.
export async function getDisposedLostItems(
  session: AppSession,
  client?: RequestReadClient,
): Promise<LostItemWithReporter[]> {
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const { data, error } = await supabase
    .from("lost_items")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("status", "disposed")
    .order("handled_at", { ascending: false, nullsFirst: false })
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return attachReporterNames(session, (data ?? []) as LostItemRow[], client);
}

export async function getLostItemById(
  session: AppSession,
  id: string,
  client?: RequestReadClient,
  /** `throwOnError`: DB 오류를 「없음」과 구분해 던진다(앱 API — 다시 시도할 수 있는 500). 웹은 넘기지 않아 예전 그대로다. */
  options?: { throwOnError?: boolean },
): Promise<LostItemWithReporter | null> {
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const { data, error } = await supabase
    .from("lost_items")
    .select("*")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  // 22P02 = id 모양이 아님 → 없음.
  if (error && options?.throwOnError && error.code !== "22P02") throw new Error("lost_items read failed");
  if (!data) return null;
  const item = data as LostItemRow;
  const ids = new Set<string>([item.reported_by_user_id]);
  if (item.handled_by) ids.add(item.handled_by);
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, name")
    .in("id", Array.from(ids));
  const names = new Map(
    ((profiles ?? []) as ProfileName[]).map((p) => [p.id, p.name] as const),
  );
  return {
    ...item,
    reporter_name: names.get(item.reported_by_user_id) ?? "",
    handled_by_name: item.handled_by ? (names.get(item.handled_by) ?? null) : null,
  };
}

export async function getMyLostItemById(
  session: AppSession,
  id: string,
  client?: RequestReadClient,
): Promise<LostItemRow | null> {
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const { data } = await supabase
    .from("lost_items")
    .select("*")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .eq("reported_by_user_id", session.user.id)
    .maybeSingle();
  return (data as LostItemRow | null) ?? null;
}

export async function getMyLostItems(
  session: AppSession,
  filters: RequestDateFilter = {},
  client?: RequestReadClient,
): Promise<LostItemRow[]> {
  const supabase = client ?? (await getSessionSupabaseClient(session));
  const range = getTimestampRange(filters);
  let query = supabase
    .from("lost_items")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("reported_by_user_id", session.user.id);
  if (range.from) {
    query = query.gte("found_at", range.from);
  }
  if (range.to) {
    query = query.lt("found_at", range.to);
  }
  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as LostItemRow[];
}
