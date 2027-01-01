import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppSession } from "@/lib/session";
import { getTimestampRange, type RequestDateFilter } from "@/lib/request-filters";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * 읽기 함수에 넘길 수 있는 DB 클라이언트(2027-01-02, docs/planning/23a §7-30). 웹은 넘기지 않는다(지금처럼 쿠키 세션 클라이언트를 만든다).
 * 직원 앱 API 는 Bearer 토큰으로 만든 **사용자 권한(RLS) 클라이언트**를 넘긴다 — 쿠키가 없어서다. service-role 을 넘기지 않는다.
 * 어느 쪽이든 회사 조건(`organization_id = session.organization.id`)은 함수 안에서 건다.
 */
export type RequestReadClient = SupabaseClient<Database>;
import type { Database, Json } from "@/types/database";

export type OrderRequestRow = Database["public"]["Tables"]["order_requests"]["Row"];
export type OrderRequestStatus = Database["public"]["Enums"]["order_request_status"];
export type OrderRequestUrgency = Database["public"]["Enums"]["order_request_urgency"];

export const orderRequestStatuses: readonly OrderRequestStatus[] = [
  "requested",
  "approved",
  "ordered",
  "received",
  "closed",
];

export type OrderRequestItem = {
  id: string;
  imageUrls?: string[];
  link: string;
  memo: string;
  name: string;
  quantity: string;
};

export type OrderRequestWithReporter = OrderRequestRow & {
  reporter_name: string;
};

type ProfileName = { id: string; name: string };
type OrderRequestFilters = RequestDateFilter & { status?: OrderRequestStatus };

export function parseOrderItems(value: Json): OrderRequestItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    const name = String(record.name ?? "").trim();
    const quantity = String(record.quantity ?? "").trim();
    if (!name || !quantity) return [];
    const rawImageUrls = record.imageUrls;
    const imageUrls =
      Array.isArray(rawImageUrls)
        ? rawImageUrls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : undefined;
    return [{
      id: String(record.id ?? ""),
      imageUrls: imageUrls && imageUrls.length > 0 ? imageUrls : undefined,
      link: String(record.link ?? ""),
      memo: String(record.memo ?? ""),
      name,
      quantity,
    }];
  });
}

/**
 * 화면에 그릴 품목 — 이름만 있어도 남기고 수량이 비면 "1" 로 본다(옛 주문의 품목이 목록 제목 · 상세에서 사라지지 않게).
 * 읽기 함수(`getOrgOrderRequests` · `getOrderRequestById`)가 이 규칙으로 돌려주므로 웹과 앱 API 가 같은 품목을 본다.
 * 저장 · 검증 · 관리자 집계에는 위의 `parseOrderItems`(이름 · 수량 모두 필요)를 쓴다.
 */
export function parseOrderItemsForDisplay(value: Json): OrderRequestItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    const name = String(record.name ?? "").trim();
    if (!name) return [];
    const rawImageUrls = record.imageUrls;
    const imageUrls = Array.isArray(rawImageUrls)
      ? rawImageUrls.filter((u): u is string => typeof u === "string" && u.length > 0)
      : undefined;
    return [{
      id: String(record.id ?? ""),
      imageUrls: imageUrls && imageUrls.length > 0 ? imageUrls : undefined,
      link: String(record.link ?? "").trim(),
      memo: String(record.memo ?? "").trim(),
      name,
      quantity: String(record.quantity ?? "").trim() || "1",
    }];
  });
}

async function attachReporterNames(
  items: OrderRequestRow[],
  client?: RequestReadClient,
): Promise<OrderRequestWithReporter[]> {
  if (items.length === 0) return [];
  const supabase = client ?? (await getSupabaseServerClient());
  const reporterIds = Array.from(new Set(items.map((i) => i.reported_by_user_id)));
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, name")
    .in("id", reporterIds);
  const names = new Map(
    ((profiles ?? []) as ProfileName[]).map((p) => [p.id, p.name] as const),
  );
  return items.map((item) => ({
    ...item,
    items: parseOrderItemsForDisplay(item.items) as unknown as Json,
    reporter_name: names.get(item.reported_by_user_id) ?? "",
  }));
}

export async function getOrgOrderRequests(
  session: AppSession,
  filters: OrderRequestFilters = {},
  client?: RequestReadClient,
): Promise<OrderRequestWithReporter[]> {
  const supabase = client ?? (await getSupabaseServerClient());
  const range = getTimestampRange(filters);
  let query = supabase
    .from("order_requests")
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
  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("does not exist") || msg.includes("schema cache")) {
      console.warn("[order-requests] table unavailable, returning empty list:", msg);
      return [];
    }
    throw new Error(msg);
  }
  return attachReporterNames((data ?? []) as OrderRequestRow[], client);
}

export async function getOrderRequestById(
  session: AppSession,
  id: string,
  client?: RequestReadClient,
): Promise<OrderRequestWithReporter | null> {
  const supabase = client ?? (await getSupabaseServerClient());
  const { data, error } = await supabase
    .from("order_requests")
    .select("*")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("does not exist") || msg.includes("schema cache")) {
      console.warn("[order-requests] detail unavailable, returning null:", msg);
      return null;
    }
    // URL 의 잘못된(UUID 아닌) id → 500 오류가 아니라 없음으로 처리한다.
    if (error.code === "22P02") return null;
    throw new Error(msg);
  }
  if (!data) return null;
  const row = data as OrderRequestRow;
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, name")
    .eq("id", row.reported_by_user_id)
    .maybeSingle();
  return {
    ...row,
    items: parseOrderItemsForDisplay(row.items) as unknown as Json,
    reporter_name: (profile as ProfileName | null)?.name ?? "",
  };
}
