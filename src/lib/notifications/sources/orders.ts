import "server-only";

/**
 * 주문 알림(N3, 24a 2순위) — `order.requested`(주문 처리 권한자, 건물 범위) · `order.rejected`(주문한 사람).
 *
 * - 요청: 저장이 끝난 뒤. 주문한 사람은 엔진이 뺀다. 건물 범위는 회사 건물 사전으로 id 를 찾는다(모르는 건물 = 범위 없음).
 * - 반려: 종결한 사람이 아니라 주문한 사람에게. 반려 사유 글은 싣지 않는다(화면에서 본다).
 * - payload 에는 첫 품목 이름 · 건물(정규 이름) · 품목 수 · 급함만 — 잠금 화면 글은 고정 문구.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

type Service = SupabaseClient<Database>;

export type OrderRequestedInput = {
  organizationId: string;
  orderId: string;
  requesterUserId: string;
  orderTitle: string;
  buildingName: string;
  itemCount: number;
  urgent: boolean;
};

export function orderRequestedEvent(input: OrderRequestedInput, buildingId: string | null): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "order.requested",
    actorUserId: input.requesterUserId,
    buildingId,
    href: `/mobile/requests/orders/${input.orderId}`,
    sourceType: "order_request",
    sourceId: input.orderId,
    dedupeKey: `order_requested:${input.orderId}`,
    payload: {
      orderId: input.orderId,
      orderTitle: input.orderTitle,
      buildingName: input.buildingName,
      itemCount: input.itemCount,
      urgent: input.urgent,
    },
  };
}

export async function notifyOrderRequested(service: Service, input: OrderRequestedInput): Promise<EnqueueResult> {
  const catalog = await getOrgBuildingCatalog(input.organizationId);
  return enqueueNotification(service, orderRequestedEvent(input, catalog.lookup(input.buildingName)?.id ?? null));
}

export type OrderRejectedInput = {
  organizationId: string;
  orderId: string;
  rejecterUserId: string;
  requesterUserId: string;
  orderTitle: string;
  buildingName: string;
};

export function orderRejectedEvent(input: OrderRejectedInput, rejectedAt: string): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "order.rejected",
    actorUserId: input.rejecterUserId,
    subjectUserIds: [input.requesterUserId],
    href: `/mobile/requests/orders/${input.orderId}`,
    sourceType: "order_request",
    sourceId: input.orderId,
    // 다시 열기 → 다시 반려도 알린다(반려 시각마다 한 번).
    dedupeKey: `order_rejected:${input.orderId}:${rejectedAt}`,
    payload: { orderId: input.orderId, orderTitle: input.orderTitle, buildingName: input.buildingName },
  };
}

export async function notifyOrderRejected(
  service: Service,
  input: { organizationId: string; orderId: string; rejecterUserId: string; rejectedAt: string },
): Promise<EnqueueResult | null> {
  const { data, error } = await service
    .from("order_requests")
    .select("reported_by_user_id, title, building_name")
    .eq("organization_id", input.organizationId)
    .eq("id", input.orderId)
    .maybeSingle();
  if (error) throw new Error(`order_rejected_read_failed:${error.code ?? "unknown"}`);
  if (!data?.reported_by_user_id) return null;
  return enqueueNotification(
    service,
    orderRejectedEvent(
      {
        organizationId: input.organizationId,
        orderId: input.orderId,
        rejecterUserId: input.rejecterUserId,
        requesterUserId: data.reported_by_user_id,
        orderTitle: data.title,
        buildingName: data.building_name,
      },
      input.rejectedAt,
    ),
  );
}

export function scheduleOrderRequestedNotification(input: OrderRequestedInput): void {
  scheduleNotificationSource("order requested", () => notifyOrderRequested(getSupabaseServiceClient(), input));
}

export function scheduleOrderRejectedNotification(input: { organizationId: string; orderId: string; rejecterUserId: string }): void {
  const rejectedAt = new Date().toISOString();
  scheduleNotificationSource("order rejected", () =>
    notifyOrderRejected(getSupabaseServiceClient(), { ...input, rejectedAt }),
  );
}
