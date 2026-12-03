// 연결 주소 웹훅 인증(PMS 0-C-2a, K2) — `/api/beds24/webhook/[integrationId]`.
// 주소의 연결 id(끊기지 않은 Beds24 연결 줄) + 헤더 `x-beds24-webhook-secret` = 그 줄 회사의 `beds24.webhook_secret`(Vault).
// 회사는 연결 줄에서만 정한다. 실패는 모두 `{ ok: false }` 하나 — 어느 단계에서 떨어졌는지 밖에 알리지 않는다.
// 설계: docs/engineering/17-appendix/17b-0C.md §6 · 「0-C-2a」.

import "server-only";

import { safeEqualSecret } from "@/lib/api-secret";
import { BEDS24_SECRET_PURPOSES } from "@/lib/beds24/integration-rules";
import { readOrgSecret } from "@/lib/org-secrets";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER = "x-beds24-webhook-secret";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type IntegrationWebhookAuthDeps = {
  loadIntegration(
    integrationId: string,
  ): Promise<{ organizationId: string; status: string; propertyIds: string[] } | null>;
  readWebhookSecret(organizationId: string): Promise<string | null>;
};

/** `propertyIds` = 연결할 때 본 숙소 번호(`metadata.property_ids`) — 없으면 빈 목록(같은 회사 매핑만 받음, `webhook-organization.ts`). */
export type IntegrationWebhookAuthResult =
  | { ok: true; organizationId: string; integrationId: string; propertyIds: string[] }
  | { ok: false };

function readPropertyIds(metadata: unknown): string[] {
  const ids = (metadata as { property_ids?: unknown } | null)?.property_ids;
  if (!Array.isArray(ids)) return [];
  return ids.filter((v): v is string | number => typeof v === "string" || typeof v === "number").map(String);
}

export function defaultIntegrationWebhookAuthDeps(): IntegrationWebhookAuthDeps {
  return {
    async loadIntegration(integrationId) {
      const { data, error } = await getSupabaseServiceClient()
        .from("organization_integrations")
        .select("id, organization_id, status, metadata")
        .eq("id", integrationId)
        .eq("provider", "beds24")
        .maybeSingle();
      if (error || !data) return null;
      const row = data as { organization_id: string; status: string; metadata: unknown };
      return { organizationId: row.organization_id, status: row.status, propertyIds: readPropertyIds(row.metadata) };
    },
    readWebhookSecret: (organizationId) => readOrgSecret(organizationId, BEDS24_SECRET_PURPOSES.webhook),
  };
}

export async function authorizeBeds24IntegrationWebhook(
  input: { integrationId: string; providedSecret: string | null | undefined },
  deps: IntegrationWebhookAuthDeps = defaultIntegrationWebhookAuthDeps(),
): Promise<IntegrationWebhookAuthResult> {
  try {
    const integrationId = input.integrationId.trim().toLowerCase();
    if (!UUID_PATTERN.test(integrationId)) return { ok: false };
    const provided = input.providedSecret?.trim() ?? "";
    if (!provided) return { ok: false };
    const row = await deps.loadIntegration(integrationId);
    if (!row || row.status === "disconnected") return { ok: false };
    const expected = await deps.readWebhookSecret(row.organizationId);
    if (!expected || !safeEqualSecret(provided, expected)) return { ok: false };
    return { ok: true, organizationId: row.organizationId, integrationId, propertyIds: row.propertyIds };
  } catch {
    return { ok: false };
  }
}
