import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Beds24Credential } from "@/lib/beds24/credential-context";
import { refreshBeds24Integration } from "@/lib/beds24/integration-adapter";
import { beds24IntegrationAdapterDeps } from "@/lib/beds24/integration-deps";
import { beds24ApiBaseUrl, isBeds24IntegrationPurpose } from "@/lib/beds24/integration-rules";
import {
  planBeds24ReservationTargets,
  planGuestMessagesTargets,
  type Beds24ConnectionRow,
  type Beds24TargetSkip,
  type GuestMessagesTarget,
} from "@/lib/beds24/sync-targets";
import { getOptionalBeds24ApiEnv } from "@/lib/env";
import { INTEGRATION_STATUSES, type IntegrationStatus } from "@/lib/org-integration-rules";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

/**
 * 크론 · 발송이 돌 Beds24 대상 읽기 + 연결 자격 만들기(PMS 0-C-2b-1) — 서버 전용(service 클라이언트, RLS 우회).
 * 회사를 가로지르는 크론이라 연결 줄은 모든 회사에서 읽되, 각 대상은 그 줄의 회사 · 연결로 고정해 돈다.
 */

type Client = SupabaseClient<Database>;

export async function listBeds24Connections(db: Client, organizationId?: string): Promise<Beds24ConnectionRow[]> {
  let query = db
    .from("organization_integrations")
    .select("id, organization_id, purpose, status")
    .eq("provider", "beds24")
    .neq("status", "disconnected")
    .order("created_at", { ascending: true });
  if (organizationId) query = query.eq("organization_id", organizationId);
  const { data, error } = await query;
  if (error) throw new Error(`beds24 connection lookup failed: ${error.message}`);
  const rows: Beds24ConnectionRow[] = [];
  for (const row of (data ?? []) as Array<{ id: string; organization_id: string; purpose: string; status: string }>) {
    if (!isBeds24IntegrationPurpose(row.purpose) || !(INTEGRATION_STATUSES as readonly string[]).includes(row.status)) continue;
    rows.push({ id: row.id, organizationId: row.organization_id, purpose: row.purpose, status: row.status as IntegrationStatus });
  }
  return rows;
}

async function readFallbackByOrganization(db: Client, organizationIds: readonly string[]): Promise<Record<string, boolean>> {
  if (organizationIds.length === 0) return {};
  const { data, error } = await db
    .from("organization_settings")
    .select("organization_id, guest_messages_fallback_to_primary")
    .in("organization_id", [...organizationIds]);
  if (error) throw new Error(`guest messages fallback lookup failed: ${error.message}`);
  const map: Record<string, boolean> = {};
  for (const row of (data ?? []) as Array<{ organization_id: string; guest_messages_fallback_to_primary: boolean | null }>) {
    map[row.organization_id] = row.guest_messages_fallback_to_primary === true;
  }
  return map;
}

/** 연결 하나의 자격 — 토큰은 `refreshBeds24Integration`(회사 비밀 · 캐시)에서만, 실패는 `integration:<코드>` 로 건너뜀. */
export function beds24IntegrationCredential(organizationId: string, integrationId: string): Beds24Credential {
  return {
    organizationId,
    integrationId,
    baseUrl: beds24ApiBaseUrl(process.env.BEDS24_API_BASE_URL),
    resolveToken: async () => {
      const refreshed = await refreshBeds24Integration({ organizationId, integrationId }, beds24IntegrationAdapterDeps());
      return refreshed.ok ? { ok: true, token: refreshed.accessToken } : { ok: false, skipped: `integration:${refreshed.error}` };
    },
  };
}

export async function resolveBeds24ReservationTargets(db: Client, onlyOrganizationId?: string | null) {
  const connections = await listBeds24Connections(db);
  return planBeds24ReservationTargets({
    connections,
    homeOrganizationId: getPlatformHomeOrganizationId(),
    envConfigured: getOptionalBeds24ApiEnv() !== null,
    onlyOrganizationId: onlyOrganizationId ?? null,
  });
}

export async function resolveGuestMessagesTargets(
  db: Client,
  organizationIds: readonly string[],
): Promise<{ targets: GuestMessagesTarget[]; skipped: Beds24TargetSkip[] }> {
  const connections = await listBeds24Connections(db, organizationIds.length === 1 ? organizationIds[0] : undefined);
  const connected = [...new Set(connections.map((r) => r.organizationId))].filter((id) => organizationIds.includes(id));
  return planGuestMessagesTargets({
    organizationIds,
    connections,
    fallbackByOrganization: await readFallbackByOrganization(db, connected),
    homeOrganizationId: getPlatformHomeOrganizationId(),
    envConfigured: getOptionalBeds24ApiEnv() !== null,
  });
}

export type GuestMessagesSendTarget =
  | { kind: "env" }
  | { kind: "integration"; credential: Beds24Credential }
  | { kind: "none"; reason: string };

/** 한 회사의 손님 메시지 발송 · 읽음 표시가 쓸 연결(전용 → 대체 스위치일 때 예약 연결 → 기본 회사만 env). */
export async function resolveGuestMessagesSendTarget(organizationId: string, db: Client = getSupabaseServiceClient()): Promise<GuestMessagesSendTarget> {
  const plan = await resolveGuestMessagesTargets(db, [organizationId]);
  const target = plan.targets[0];
  if (!target) return { kind: "none", reason: plan.skipped[0]?.reason ?? "no_connection" };
  if (target.kind === "env") return { kind: "env" };
  return { kind: "integration", credential: beds24IntegrationCredential(target.organizationId, target.integrationId) };
}
