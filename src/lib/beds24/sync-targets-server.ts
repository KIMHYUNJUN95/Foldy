import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  currentBeds24Credential,
  currentBeds24EnvOrganizationId,
  withBeds24Credential,
  type Beds24Credential,
} from "@/lib/beds24/credential-context";
import { runAsBeds24Env } from "@/lib/beds24/credit-ledger";
import {
  recheckBeds24IntegrationProperties,
  refreshBeds24Integration,
  type Beds24PropertyRecheckResult,
} from "@/lib/beds24/integration-adapter";
import { beds24IntegrationAdapterDeps } from "@/lib/beds24/integration-deps";
import { beds24ApiBaseUrl, isBeds24IntegrationPurpose } from "@/lib/beds24/integration-rules";
import {
  planBeds24ReservationTargets,
  pickBeds24OrganizationTarget,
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
export function beds24IntegrationCredential(
  organizationId: string,
  integrationId: string,
  options: { deadlineMs?: number } = {},
): Beds24Credential {
  return {
    organizationId,
    integrationId,
    baseUrl: beds24ApiBaseUrl(process.env.BEDS24_API_BASE_URL),
    resolveToken: async () => {
      // 대상 몫 안에서 — 잠금 대기 · 토큰 요청이 몫을 넘지 않게(세 번째 수정). 넘으면 `integration:time_budget` 으로 건너뜀.
      const refreshed = await refreshBeds24Integration({ organizationId, integrationId }, beds24IntegrationAdapterDeps(), {
        deadlineMs: options.deadlineMs,
      });
      return refreshed.ok ? { ok: true, token: refreshed.accessToken } : { ok: false, skipped: `integration:${refreshed.error}` };
    },
  };
}

/** 연결 대상이 돌기 전 숙소 다시 보기(PMS 0-C-2b-2 ⑦) — 그 연결 범위 안에서 부른다(크레딧 · 쉬기가 그 연결로). */
export function recheckBeds24TargetProperties(
  organizationId: string,
  integrationId: string,
  deadlineMs?: number,
): Promise<Beds24PropertyRecheckResult> {
  return recheckBeds24IntegrationProperties({ organizationId, integrationId }, beds24IntegrationAdapterDeps(), { deadlineMs });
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

export type Beds24OrganizationScope =
  | { kind: "env" }
  | { kind: "integration"; credential: Beds24Credential }
  | { kind: "none"; reason: string };

/** 회사 하나의 Beds24 자격(PMS 0-C-2b-2 ⑨) — 기본 회사의 env 는 연결 줄이 생기기 전까지만, 다른 회사는 그 회사 연결로만. */
export async function resolveBeds24OrganizationScope(db: Client, organizationId: string): Promise<Beds24OrganizationScope> {
  const picked = pickBeds24OrganizationTarget(await resolveBeds24ReservationTargets(db, organizationId));
  if (picked.kind !== "integration") return picked;
  return { kind: "integration", credential: beds24IntegrationCredential(organizationId, picked.integrationId) };
}

/** `fn` 을 그 회사 자격 범위 안에서 — 잠금 · 쿨다운 · 커서 · 토큰이 그 연결로 묶인다. 자격이 없으면 부르지 않고 이유만. */
export async function withBeds24OrganizationCredential<T>(
  db: Client,
  organizationId: string,
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  const scope = await resolveBeds24OrganizationScope(db, organizationId);
  if (scope.kind === "none") return { ok: false, reason: scope.reason };
  const value = scope.kind === "env" ? await runAsBeds24Env(organizationId, fn) : await withBeds24Credential(scope.credential, fn);
  return { ok: true, value };
}

/**
 * 사람이 누른 쓰기(판매 캘린더)와 화면 읽기용 — 연결이 있으면 그 범위 안에서, 기본 회사 env 면 바깥 범위를 비우고 기본 회사 이름으로.
 * 쓸 자격이 없으면(연결 없음 · 「다시 연결 필요」 — 기본 회사도) `fn` 을 부르지 않고 `onNone(이유)` 로 끝낸다(PMS 0-C-2b-2 수정 B · C).
 */
export async function inBeds24OrganizationScope<T>(
  db: Client,
  organizationId: string,
  fn: () => Promise<T>,
  onNone: (reason: string) => T | Promise<T>,
): Promise<T> {
  const scope = await resolveBeds24OrganizationScope(db, organizationId);
  if (scope.kind === "none") return onNone(scope.reason);
  return scope.kind === "env" ? runAsBeds24Env(organizationId, fn) : withBeds24Credential(scope.credential, fn);
}

/**
 * 이미 그 회사 범위(연결 · env) 안이면 그대로, 아니면 회사 범위를 골라 감싼다(PMS 0-C-2b-2 마지막 수정 1a) — 웹훅 안에서도 ·
 * 백필 · 다른 진입점에서도 부르는 공용 동기화(최소숙박 등)가 범위 없이 env 토큰으로 나가지 않게.
 */
export async function ensureBeds24OrganizationScope<T>(
  db: Client,
  organizationId: string,
  fn: () => Promise<T>,
  onNone: (reason: string) => T | Promise<T>,
): Promise<T> {
  if (currentBeds24Credential()?.organizationId === organizationId || currentBeds24EnvOrganizationId() === organizationId) {
    return fn();
  }
  return inBeds24OrganizationScope(db, organizationId, fn, onNone);
}

/** 손님 메시지 쪽 회사 자격(PMS 0-C-2b-2 ⑨) — 백필 · 이모지 복구 크론과 직원이 누른 백필이 그 회사 연결로만 돈다. */
export async function withGuestMessagesOrganizationCredential<T>(
  organizationId: string,
  fn: () => Promise<T>,
  db: Client = getSupabaseServiceClient(),
): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  const target = await resolveGuestMessagesSendTarget(organizationId, db);
  if (target.kind === "none") return { ok: false, reason: target.reason };
  const value = target.kind === "env" ? await runAsBeds24Env(organizationId, fn) : await withBeds24Credential(target.credential, fn);
  return { ok: true, value };
}
