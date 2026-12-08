// 연결 주소 웹훅 인증(PMS 0-C-2a, K2) — `/api/beds24/webhook/[integrationId]`.
// 주소의 연결 id(끊기지 않은 Beds24 연결 줄) + 비밀 = 그 줄 회사의 `beds24.webhook_secret`(Vault).
// 비밀은 헤더 `x-beds24-webhook-secret`(비어 있지 않으면 이것), 없으면 `?secret=`. Beds24 는 予約Webhook 의 カスタムヘッダー 칸에
// `x-beds24-webhook-secret: <값>` 한 줄(콜론 포함)로 보낸다(2026-12-08 운영 확인). `?secret=` 는 헤더를 못 넣는 다른 PMS 용으로 둔다.
// 주소 · 쿼리 · 비밀은 앱 로그에는 남기지 않는다(Vercel 같은 플랫폼 요청 기록에는 `?secret=` 가 남음 — 새었다고 보이면 「비밀값 다시 만들기」).
// 회사는 연결 줄에서만 정한다. 실패는 모두 `{ ok: false }` 하나 — 어느 단계에서 떨어졌는지 밖에 알리지 않는다.
// 설계: docs/engineering/17-appendix/17b-0C.md §6 · 「0-C-2a」.

import "server-only";

import { safeEqualSecret } from "@/lib/api-secret";
import { BEDS24_SECRET_PURPOSES } from "@/lib/beds24/integration-rules";
import { readOrgSecret } from "@/lib/org-secrets";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER = "x-beds24-webhook-secret";

/** 받은 비밀 — 헤더가 비어 있지 않으면 헤더(둘 다 있으면 헤더가 이긴다), 아니면 `?secret=`. 값은 앱 로그에 남기지 않는다. */
export function beds24IntegrationWebhookProvidedSecret(request: {
  headers: Headers;
  nextUrl?: { searchParams: URLSearchParams };
}): string | null {
  const header = request.headers.get(BEDS24_INTEGRATION_WEBHOOK_SECRET_HEADER)?.trim();
  if (header) return header;
  return request.nextUrl?.searchParams.get("secret")?.trim() || null;
}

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
