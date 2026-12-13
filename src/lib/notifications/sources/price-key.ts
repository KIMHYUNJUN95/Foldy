import "server-only";

/**
 * 가격 반영 실패 알림(N3, 24a 2순위 `integration.price_key_error`) — 가격 · 최소 숙박 작업이 Beds24 에 다 들어가지 못하면
 * (실패 · 일부 실패) 연결 관리 권한자에게. 시스템 사건이라 뺄 사람이 없다.
 *
 * 작업마다 울리면 시끄럽다 — 회사 날짜 하루에 실패 · 일부 실패 각각 한 번(dedupe 키에 회사 날짜). 오류 코드 · 토큰은 싣지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import { readOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

type Service = SupabaseClient<Database>;

export type PriceJobFailedInput = {
  organizationId: string;
  jobId: string;
  partial: boolean;
  failed: number;
  total: number;
};

export function priceJobFailedEvent(input: PriceJobFailedInput, dayKey: string): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "integration.price_key_error",
    href: "/mobile/settings/integrations",
    sourceType: "price_job",
    sourceId: input.jobId,
    dedupeKey: `price_job_failed:${input.organizationId}:${dayKey}:${input.partial ? "partial" : "failed"}`,
    payload: { jobId: input.jobId, partial: input.partial, failed: input.failed, total: input.total, dayKey },
  };
}

export async function notifyPriceJobFailed(service: Service, input: PriceJobFailedInput, now: Date = new Date()): Promise<EnqueueResult> {
  const { timezone } = await readOrgLocale(service, input.organizationId);
  return enqueueNotification(service, priceJobFailedEvent(input, zonedToday(timezone, now)));
}

export function schedulePriceJobFailedNotification(input: PriceJobFailedInput): void {
  scheduleNotificationSource("price job failed", () => notifyPriceJobFailed(getSupabaseServiceClient(), input));
}
