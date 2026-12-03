/**
 * 메시지 → 조직. 우리 DB 매핑(건물 · 객실 → 조직)만 쓴다 — 페이로드의 조직 id 는 믿지 않는다(`webhook-organization.ts`).
 *
 * 예약 처리와 달리 **서버 기본값(`BEDS24_DEFAULT_ORGANIZATION_ID`)으로 떨어지지 않는다**(2026-12-03 점검 수정): 손님 말은
 * 한 번 잘못 들어가면 다른 회사 직원이 읽는다. 매핑이 정확히 한 회사일 때만 그 회사, 없거나 여럿이면 넣지 않는다.
 * 매핑을 **못 읽은** 경우는 「매핑 없음」이 아니라 실패(`readFailed`) — 부르는 쪽이 실패로 세고 다음 보정 조회가 다시 본다.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { pickWebhookOrganizationId, readMappedOrganizationIds } from "@/lib/beds24/webhook-organization";

export type ResolvedOrganization = { organizationId: string | null; readFailed?: boolean };

/** 연결 주소(0-C-2a) — 그 연결의 회사 · 연결이 본 숙소 번호. */
export type MessageOrganizationPin = { organizationId: string; propertyIds: readonly string[] };

/**
 * 순수 — 매핑이 정확히 한 회사일 때만 그 회사. `pinned`(연결 주소)면 그 회사만 고른다 — 매핑에 그 회사가 있거나, 매핑이 없고
 * 숙소 번호가 연결이 본 숙소일 때(`pickWebhookOrganizationId`). 그 밖은 null.
 */
export function decideMessageOrganization(
  mapped: readonly string[],
  pinned?: MessageOrganizationPin & { externalPropertyId: string | null },
): ResolvedOrganization {
  if (pinned) {
    return {
      organizationId: pickWebhookOrganizationId({
        mappedOrganizationIds: mapped,
        fallbackOrganizationId: pinned.organizationId,
        pinned: { propertyIds: pinned.propertyIds, externalPropertyId: pinned.externalPropertyId },
      }),
    };
  }
  const unique = [...new Set(mapped.filter(Boolean))];
  return { organizationId: unique.length === 1 ? unique[0] : null };
}

export async function resolveMessageOrganization(
  supabase: SupabaseClient<Database>,
  ids: { externalPropertyId: string | null; externalRoomId: string | null },
  pin?: MessageOrganizationPin,
): Promise<ResolvedOrganization> {
  try {
    const mapped = await readMappedOrganizationIds(supabase, ids, { strict: true });
    return decideMessageOrganization(mapped, pin ? { ...pin, externalPropertyId: ids.externalPropertyId } : undefined);
  } catch (error) {
    console.error("[guest-messages/org] mapping read failed", error instanceof Error ? error.message : "unknown");
    return { organizationId: null, readFailed: true };
  }
}

/**
 * 예약 하나의 조직 정하기 — 순수. `mapped` = 매핑 조직들, `existing` = 그 예약 번호의 기존 대화가 있는 조직들.
 * 매핑이 한 회사면 그 회사(기존 대화가 다른 회사면 섞임 — 넣지 않음). 매핑으로 못 정하면 기존 대화가 한 회사일 때만 그 회사.
 * `fallback` 은 받지 않는다(항상 null — 옛 호출 모양만 남김).
 */
export function decideReconcileOrganization(args: {
  mapped: readonly string[];
  existing: readonly string[];
  fallback?: null;
}): { organizationId: string | null; mismatch: boolean } {
  const byMapping = decideMessageOrganization(args.mapped).organizationId;
  const existing = [...new Set(args.existing)];
  if (byMapping) {
    const mismatch = existing.length > 0 && !existing.includes(byMapping);
    return { organizationId: mismatch ? null : byMapping, mismatch };
  }
  if (existing.length === 1) return { organizationId: existing[0], mismatch: false };
  if (existing.length > 1) return { organizationId: null, mismatch: true };
  return { organizationId: null, mismatch: false };
}
