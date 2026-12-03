import "server-only";

import { isBeds24IntegrationPurpose, type Beds24IntegrationPurpose } from "@/lib/beds24/integration-rules";
import type { IntegrationStatus } from "@/lib/org-integration-rules";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 연결 화면(PMS 0-C-3)이 보는 Beds24 연결 상태 — 회사의 살아 있는 연결 줄(끊긴 줄 제외)을 화면용 모양으로.
 * 비밀값 · 계정 번호(external_account_id)는 넣지 않는다 — 숙소 번호 · 숫자 · 상태 · 시각 · 오류 코드만.
 * 부르는 쪽(서버 액션)이 integrations.read 와 회사를 먼저 확인한다.
 */

export type Beds24ConnectionView = {
  id: string;
  purpose: Beds24IntegrationPurpose;
  method: string;
  status: IntegrationStatus;
  connectedAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  /** Beds24 숙소 번호(이름은 저장하지 않는다 — 숙소 짝짓기는 2차). */
  propertyIds: string[];
  visiblePropertyCount: number | null;
  totalPropertyCount: number | null;
  roomCount: number | null;
  partialView: boolean;
};

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** 줄(행) 하나 → 화면 모양. 모르는 용도는 null. 테스트가 직접 부른다. */
export function toBeds24ConnectionView(row: Record<string, unknown>): Beds24ConnectionView | null {
  if (typeof row.id !== "string" || !isBeds24IntegrationPurpose(row.purpose)) return null;
  const meta = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {};
  const ids = Array.isArray(meta.property_ids) ? meta.property_ids.filter((v): v is string | number => typeof v === "string" || typeof v === "number").map(String) : [];
  return {
    id: row.id,
    purpose: row.purpose,
    method: typeof row.method === "string" ? row.method : "invite_code",
    status: row.status as IntegrationStatus,
    connectedAt: typeof row.created_at === "string" ? row.created_at : null,
    lastSuccessAt: typeof row.last_success_at === "string" ? row.last_success_at : null,
    lastErrorAt: typeof row.last_error_at === "string" ? row.last_error_at : null,
    lastErrorCode: typeof row.last_error_code === "string" ? row.last_error_code : null,
    propertyIds: ids,
    visiblePropertyCount: num(meta.visible_property_count),
    totalPropertyCount: num(meta.total_property_count),
    roomCount: num(meta.room_count),
    partialView: meta.partial_view === true,
  };
}

/** 예약용이 먼저, 그다음 손님 메시지. 읽기 실패는 throw(액션이 load_failed 로). */
export async function readBeds24Connections(organizationId: string): Promise<Beds24ConnectionView[]> {
  const db = getSupabaseServiceClient();
  if (!db) throw new Error("service_client_unavailable");
  const { data, error } = await db
    .from("organization_integrations")
    .select("id, purpose, method, status, created_at, last_success_at, last_error_at, last_error_code, metadata")
    .eq("organization_id", organizationId)
    .eq("provider", "beds24")
    .neq("status", "disconnected");
  if (error) throw new Error(`beds24_status_read_failed:${error.code ?? "unknown"}`);
  const order: Record<Beds24IntegrationPurpose, number> = { reservations: 0, guest_messages: 1 };
  return ((data ?? []) as Record<string, unknown>[])
    .map(toBeds24ConnectionView)
    .filter((v): v is Beds24ConnectionView => v !== null)
    .sort((a, b) => order[a.purpose] - order[b.purpose]);
}
