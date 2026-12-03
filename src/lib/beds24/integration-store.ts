import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  BEDS24_RECONNECT_LOCK_TTL_MS,
  BEDS24_REFRESH_LOCK_TTL_MS,
  BEDS24_SECRET_PURPOSES,
  isBeds24IntegrationPurpose,
  type Beds24IntegrationPurpose,
} from "@/lib/beds24/integration-rules";
import type {
  Beds24InsertResult,
  Beds24IntegrationInsert,
  Beds24IntegrationMetadata,
  Beds24IntegrationMethod,
  Beds24IntegrationRecord,
  Beds24IntegrationStore,
  Beds24MarkResult,
  Beds24ReconnectPatch,
  Beds24RefreshFailure,
  Beds24RowGuard,
} from "@/lib/beds24/integration-store-types";
import type { IntegrationStatus } from "@/lib/org-integration-rules";
import { invalidateBeds24EnvAdoptCache } from "@/lib/beds24/env-adopt-guard";
import { expireStalePriceJobs } from "@/lib/beds24/price-job-stale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database, Json } from "@/types/database";

/**
 * Beds24 연결 저장소 — service 클라이언트(RLS 우회)로 organization_integrations · 회사 비밀 RPC 를 쓴다(PMS 0-C-1).
 * 서버 전용. 부르는 쪽(서버 액션)이 권한 · 회사를 먼저 확인한다 — 여기서는 받은 회사 id 로만 거른다.
 * 비밀값은 write_org_secret · read_org_secret 로만 오가고, 로그에는 오류 코드만 남긴다.
 */

type ServiceClient = SupabaseClient<Database>;
type IntegrationRow = Database["public"]["Tables"]["organization_integrations"]["Row"];

const BEDS24_RECONNECT_LOCK = "beds24_reconnect";
const BEDS24_REFRESH_LOCK = "beds24_refresh";

const COLUMNS = "id, organization_id, purpose, method, status, external_account_id, scopes, metadata, last_error_code";

function toRecord(row: Pick<IntegrationRow, "id" | "organization_id" | "purpose" | "method" | "status" | "external_account_id" | "scopes" | "metadata" | "last_error_code">): Beds24IntegrationRecord | null {
  if (!isBeds24IntegrationPurpose(row.purpose)) return null;
  const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Beds24IntegrationMetadata) : {};
  return {
    id: row.id,
    organizationId: row.organization_id,
    purpose: row.purpose,
    method: row.method as Beds24IntegrationMethod,
    status: row.status as IntegrationStatus,
    externalAccountId: row.external_account_id,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    metadata,
    lastErrorCode: row.last_error_code,
  };
}

type IntegrationUpdate = Database["public"]["Tables"]["organization_integrations"]["Update"];

/**
 * 회사 · 연결 id 로 거른 update + (있으면) guard 조건. 몇 줄 바뀌었는지로 applied / no_match 를 가른다.
 * guard 의 metadata 칸은 PostgREST `metadata->>칸=eq.값` · `is.null` 로 건다(값은 refresh 시작 때 읽은 글자 그대로).
 */
async function guardedUpdate(
  db: ServiceClient,
  organizationId: string,
  id: string,
  patch: IntegrationUpdate,
  guard: Beds24RowGuard | undefined,
  label: string,
): Promise<Beds24MarkResult> {
  let query = db
    .from("organization_integrations")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .eq("provider", "beds24")
    .neq("status", "disconnected");
  if (guard) {
    query = query.eq("status", guard.status);
    for (const [key, value] of Object.entries(guard.metadata)) {
      if (!/^[a-z_]+$/.test(key)) throw new Error("beds24_guard_key_invalid");
      query = value === null ? query.filter(`metadata->>${key}`, "is", null) : query.filter(`metadata->>${key}`, "eq", value);
    }
  }
  const { data, error } = await query.select("id");
  if (error) {
    console.error(`[beds24/integration-store] ${label} failed`, error.code);
    return "failed";
  }
  return (data ?? []).length > 0 ? "applied" : "no_match";
}

function last4(value: string): string | null {
  return value.length >= 8 ? value.slice(-4) : null;
}

export function createSupabaseBeds24IntegrationStore(db: ServiceClient = getSupabaseServiceClient()): Beds24IntegrationStore {
  return {
    async listActive(organizationId) {
      const { data, error } = await db
        .from("organization_integrations")
        .select(COLUMNS)
        .eq("organization_id", organizationId)
        .eq("provider", "beds24")
        .neq("status", "disconnected");
      if (error) throw new Error(`beds24_integration_list_failed:${error.code ?? "unknown"}`);
      return (data ?? []).map(toRecord).filter((r): r is Beds24IntegrationRecord => r !== null);
    },

    async getById(organizationId, id) {
      const { data, error } = await db
        .from("organization_integrations")
        .select(COLUMNS)
        .eq("id", id)
        .eq("organization_id", organizationId)
        .eq("provider", "beds24")
        .maybeSingle();
      if (error) throw new Error(`beds24_integration_get_failed:${error.code ?? "unknown"}`);
      return data ? toRecord(data) : null;
    },

    async isAccountActiveInOtherOrg(organizationId, externalAccountId) {
      const { data, error } = await db
        .from("organization_integrations")
        .select("id")
        .eq("provider", "beds24")
        .eq("external_account_id", externalAccountId)
        .neq("status", "disconnected")
        .neq("organization_id", organizationId)
        .limit(1);
      if (error) throw new Error(`beds24_integration_account_check_failed:${error.code ?? "unknown"}`);
      return (data ?? []).length > 0;
    },

    async insertConnection(row: Beds24IntegrationInsert): Promise<Beds24InsertResult> {
      const { error } = await db.from("organization_integrations").insert({
        id: row.id,
        organization_id: row.organizationId,
        provider: "beds24",
        purpose: row.purpose,
        method: row.method,
        status: "connected",
        external_account_id: row.externalAccountId,
        scopes: row.scopes,
        metadata: row.metadata as Json,
        created_by: row.createdBy,
        last_success_at: new Date().toISOString(),
      });
      if (!error) {
        invalidateBeds24EnvAdoptCache();
        return { ok: true };
      }
      // 회사 · 제공자 · 용도마다 살아 있는 연결 하나(부분 유니크 색인) — 사전 확인과 동시 저장 사이의 경합.
      if (error.code === "23505") return { ok: false, reason: "already_connected" };
      // 202612020012 트리거 — 같은 Beds24 계정을 다른 회사가 쓰는 중.
      if ((error.message ?? "").includes("external_account_in_other_org")) return { ok: false, reason: "other_org" };
      throw new Error(`beds24_integration_insert_failed:${error.code ?? "unknown"}`);
    },

    async deleteConnection(organizationId, id) {
      const { error } = await db
        .from("organization_integrations")
        .delete()
        .eq("id", id)
        .eq("organization_id", organizationId)
        .eq("provider", "beds24");
      invalidateBeds24EnvAdoptCache();
      if (error) throw new Error(`beds24_integration_delete_failed:${error.code ?? "unknown"}`);
    },

    async writeRefreshToken(organizationId, purpose: Beds24IntegrationPurpose, token, actorUserId) {
      const { error } = await db.rpc("write_org_secret", {
        p_organization_id: organizationId,
        p_purpose: BEDS24_SECRET_PURPOSES[purpose],
        p_secret: token,
        p_last4: last4(token),
        p_actor: actorUserId,
      });
      if (error) throw new Error(`beds24_secret_write_failed:${error.code ?? "unknown"}`);
    },

    async readRefreshToken(organizationId, purpose: Beds24IntegrationPurpose) {
      const { data, error } = await db.rpc("read_org_secret", {
        p_organization_id: organizationId,
        p_purpose: BEDS24_SECRET_PURPOSES[purpose],
      });
      if (error) throw new Error(`beds24_secret_read_failed:${error.code ?? "unknown"}`);
      return typeof data === "string" && data ? data : null;
    },

    async deleteRefreshToken(organizationId, purpose: Beds24IntegrationPurpose) {
      const { error } = await db.rpc("delete_org_secret", {
        p_organization_id: organizationId,
        p_purpose: BEDS24_SECRET_PURPOSES[purpose],
      } as never);
      if (error) throw new Error(`beds24_secret_delete_failed:${error.code ?? "unknown"}`);
    },

    async writeWebhookSecret(organizationId, secret, actorUserId) {
      const { error } = await db.rpc("write_org_secret", {
        p_organization_id: organizationId,
        p_purpose: BEDS24_SECRET_PURPOSES.webhook,
        p_secret: secret,
        p_last4: last4(secret),
        p_actor: actorUserId,
      });
      if (error) throw new Error(`beds24_webhook_secret_write_failed:${error.code ?? "unknown"}`);
    },

    async deleteWebhookSecret(organizationId) {
      const { error } = await db.rpc("delete_org_secret", {
        p_organization_id: organizationId,
        p_purpose: BEDS24_SECRET_PURPOSES.webhook,
      } as never);
      if (error) throw new Error(`beds24_webhook_secret_delete_failed:${error.code ?? "unknown"}`);
    },

    async markDisconnected(organizationId, id) {
      // 줄은 남기고 상태만 끊김으로(이력 · 다시 연결 안내용). 이미 끊긴 줄은 건드리지 않는다.
      const { data, error } = await db
        .from("organization_integrations")
        .update({ status: "disconnected", updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("organization_id", organizationId)
        .eq("provider", "beds24")
        .neq("status", "disconnected")
        .select("id");
      invalidateBeds24EnvAdoptCache();
      if (error) throw new Error(`beds24_integration_disconnect_failed:${error.code ?? "unknown"}`);
      return (data ?? []).length === 1;
    },

    async markRefreshSuccess(organizationId, id, options) {
      const patch: IntegrationUpdate = { last_success_at: new Date().toISOString(), last_error_code: null, last_error_at: null };
      if (options?.metadata) patch.metadata = options.metadata as Json;
      return guardedUpdate(db, organizationId, id, patch, options?.guard, "mark success");
    },

    async markRefreshFailure(organizationId, id, failure: Beds24RefreshFailure, guard) {
      const patch: IntegrationUpdate = {
        last_error_code: failure.code,
        last_error_at: new Date().toISOString(),
      };
      if (failure.status) patch.status = failure.status;
      if (failure.metadata) patch.metadata = failure.metadata as Json;
      return guardedUpdate(db, organizationId, id, patch, guard, "mark failure");
    },

    async expireStalePriceJobs(organizationId) {
      return expireStalePriceJobs(db, { organizationId, reason: "reconnected" });
    },

    async markReconnected(organizationId, id, patch: Beds24ReconnectPatch) {
      const now = new Date().toISOString();
      const { data, error } = await db
        .from("organization_integrations")
        .update({
          status: "connected",
          scopes: patch.scopes,
          metadata: patch.metadata as Json,
          last_success_at: now,
          last_error_code: null,
          last_error_at: null,
        })
        .eq("id", id)
        .eq("organization_id", organizationId)
        .eq("provider", "beds24")
        .neq("status", "disconnected")
        .select("id");
      if (error) throw new Error(`beds24_integration_reconnect_failed:${error.code ?? "unknown"}`);
      if ((data ?? []).length !== 1) throw new Error("beds24_integration_reconnect_failed:no_row");
    },

    async tryReconnectLock(integrationId, lockId) {
      const { data, error } = await db.rpc("beds24_try_integration_lock", {
        p_integration_id: integrationId,
        p_name: BEDS24_RECONNECT_LOCK,
        p_locked_by: "reconnect",
        p_ttl_ms: BEDS24_RECONNECT_LOCK_TTL_MS,
        p_lock_id: lockId,
      });
      if (error) throw new Error(`beds24_reconnect_lock_failed:${error.code ?? "unknown"}`);
      return data === true;
    },

    async releaseReconnectLock(integrationId, lockId) {
      const { error } = await db.rpc("beds24_release_lock", {
        p_lock_id: lockId,
        p_name: `${BEDS24_RECONNECT_LOCK}:${integrationId}`,
      });
      if (error) console.error("[beds24/integration-store] reconnect lock release failed", error.code);
    },

    async tryRefreshLock(integrationId, lockId) {
      const { data, error } = await db.rpc("beds24_try_integration_lock", {
        p_integration_id: integrationId,
        p_name: BEDS24_REFRESH_LOCK,
        p_locked_by: "refresh",
        p_ttl_ms: BEDS24_REFRESH_LOCK_TTL_MS,
        p_lock_id: lockId,
      });
      if (error) throw new Error(`beds24_refresh_lock_failed:${error.code ?? "unknown"}`);
      return data === true;
    },

    async releaseRefreshLock(integrationId, lockId) {
      const { error } = await db.rpc("beds24_release_lock", {
        p_lock_id: lockId,
        p_name: `${BEDS24_REFRESH_LOCK}:${integrationId}`,
      });
      if (error) console.error("[beds24/integration-store] refresh lock release failed", error.code);
    },

    async readGuestMessagesFallback(organizationId) {
      const { data, error } = await db
        .from("organization_settings")
        .select("guest_messages_fallback_to_primary")
        .eq("organization_id", organizationId)
        .maybeSingle();
      // 못 읽으면 닫힌 쪽(대신 쓰지 않음).
      if (error) {
        console.error("[beds24/integration-store] fallback read failed", error.code);
        return false;
      }
      return data?.guest_messages_fallback_to_primary === true;
    },
  };
}

/**
 * 손님 메시지 연결이 없을 때 예약용 연결로 대신 쓸지 — 회사 설정 한 칸. 부르는 쪽이 integrations.manage 를 확인한다.
 * PostgREST upsert 는 보낸 칸만 ON CONFLICT DO UPDATE 한다 → 이미 줄이 있으면 이 칸 하나만 바뀐다.
 * 줄이 없던 회사는 나머지 칸이 칸 기본값(= 앱의 「줄 없음 = 새 회사 기본값」 NEW_ORG_SETTINGS)으로 새로 생긴다
 * — 202612020007 의 칸 기본과 같다는 것을 beds24-integration-sql.test.ts 가 고정한다(2026-12-02 검토 A5).
 */
export async function writeGuestMessagesFallbackSetting(
  db: ServiceClient | null,
  organizationId: string,
  enabled: boolean,
): Promise<void> {
  if (!db) throw new Error("service_client_unavailable");
  const { error } = await db
    .from("organization_settings")
    .upsert({ organization_id: organizationId, guest_messages_fallback_to_primary: enabled }, { onConflict: "organization_id" });
  if (error) throw new Error(`guest_messages_fallback_write_failed:${error.code ?? "unknown"}`);
}
