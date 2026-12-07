import "server-only";

import { BEDS24_SECRET_PURPOSES, isBeds24IntegrationPurpose, type Beds24IntegrationPurpose } from "@/lib/beds24/integration-rules";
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
  /** 연결 주소 웹훅이 마지막으로 받은 때(1분 단위 · 마이그레이션 202612070401). */
  lastWebhookAt: string | null;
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
    lastWebhookAt: typeof row.last_webhook_at === "string" ? row.last_webhook_at : null,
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
    .select("id, purpose, method, status, created_at, last_success_at, last_error_at, last_error_code, last_webhook_at, metadata")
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

/**
 * 실시간 받기(웹훅) 설정 상태 — 화면용. **비밀값은 읽지 않는다**: `organization_secret_refs` 의 끝 4자리 · 만든 때 · 만든 사람만.
 * 회사당 비밀 하나(`beds24.webhook_secret`). 주소 · 마지막 신호는 예약용 연결 줄 기준(부르는 쪽이 넘김).
 */
export type Beds24WebhookSetupView = {
  configured: boolean;
  last4: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
  lastReceivedAt: string | null;
  url: string;
};

/**
 * 비밀값을 (다시) 만든 때보다 앞선 신호는 예전 비밀값으로 받은 것 — 새 값이 Beds24 에 들어갔다는 증거가 아니라 버린다
 * (「아직 받은 신호 없음」으로). 시각을 못 읽으면 그대로 둔다.
 */
export function signalAfterSecret(lastReceivedAt: string | null, secretUpdatedAt: string | null): string | null {
  if (!lastReceivedAt || !secretUpdatedAt) return lastReceivedAt;
  const signal = Date.parse(lastReceivedAt);
  const made = Date.parse(secretUpdatedAt);
  if (Number.isNaN(signal) || Number.isNaN(made)) return lastReceivedAt;
  return signal < made ? null : lastReceivedAt;
}

/** 행 → 화면 모양(테스트가 직접 부른다). secretRow 가 없으면 설정 안 됨. */
export function toBeds24WebhookSetupView(input: {
  secretRow: { last4?: unknown; updated_at?: unknown } | null;
  updatedByName: string | null;
  lastReceivedAt: string | null;
  url: string;
}): Beds24WebhookSetupView {
  const row = input.secretRow;
  const updatedAt = row && typeof row.updated_at === "string" ? row.updated_at : null;
  return {
    configured: Boolean(row),
    last4: row && typeof row.last4 === "string" ? row.last4 : null,
    updatedAt,
    updatedByName: row ? input.updatedByName : null,
    lastReceivedAt: row ? signalAfterSecret(input.lastReceivedAt, updatedAt) : null,
    url: input.url,
  };
}

/** 읽기 실패는 throw(액션이 load_failed 로). 만든 사람 이름 읽기 실패는 이름 없이. */
export async function readBeds24WebhookSetup(
  organizationId: string,
  reservations: Pick<Beds24ConnectionView, "lastWebhookAt">,
  url: string,
): Promise<Beds24WebhookSetupView> {
  const db = getSupabaseServiceClient();
  if (!db) throw new Error("service_client_unavailable");
  const { data, error } = await db
    .from("organization_secret_refs")
    .select("last4, updated_at, updated_by")
    .eq("organization_id", organizationId)
    .eq("purpose", BEDS24_SECRET_PURPOSES.webhook)
    .maybeSingle();
  if (error) throw new Error(`beds24_webhook_setup_read_failed:${error.code ?? "unknown"}`);
  const row = (data ?? null) as { last4: string | null; updated_at: string | null; updated_by: string | null } | null;
  let updatedByName: string | null = null;
  if (row?.updated_by) {
    const { data: profile } = await db.from("profiles").select("name").eq("id", row.updated_by).maybeSingle();
    const name = (profile as { name?: unknown } | null)?.name;
    updatedByName = typeof name === "string" && name.trim() ? name.trim() : null;
  }
  return toBeds24WebhookSetupView({ secretRow: row, updatedByName, lastReceivedAt: reservations.lastWebhookAt, url });
}
