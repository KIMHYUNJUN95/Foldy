import "server-only";

import { memberCapabilities } from "@/lib/capabilities-server";

/**
 * 주문 처리 문 — 그 회사 멤버십 단계의 권한 키 `order_processor`(0-J J3 · 단계 표, DB 트리거와 같은 판정).
 * docs/product/10-order-request-workflow.md → "Status Change Permission".
 */
export async function canProcessOrders(organizationId: string, userId: string): Promise<boolean> {
  return (await memberCapabilities(organizationId, userId)).includes("order_processor");
}
