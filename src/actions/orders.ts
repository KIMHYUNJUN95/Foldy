"use server";

// 비품 주문 처리(상태 바꾸기 · 배송일 고치기) — 모바일 요청 상세와 어드민 주문 콘솔이 같이 부른다.
// 본체는 `src/lib/order-ops.ts` 에 있다(2027-01-02, docs/planning/23a §7-30) — 직원 앱 API 도 같은 함수를 부른다.
// 이 파일은 쿠키 세션을 읽어 넘기는 껍데기다: 세션이 없으면 `unauthorized`, 있으면 지금까지 쓰던 클라이언트를 그대로 넘긴다.

import { canProcessOrders } from "@/lib/order-permissions";
import {
  updateOrderDeliveryCore,
  updateOrderStatusCore,
  type UpdateDeliveryInput,
  type UpdateOrderStatusInput,
  type UpdateOrderStatusResult,
} from "@/lib/order-ops";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * 현재 사용자가 주문 상태를 처리할 수 있는지 — UI(상세 액션 바 노출)와 서버 게이트가 같은 판정을
 * 쓰도록 노출한다. 판단 로직을 화면 쪽에 복제하면 역할 집합이 두 곳에서 어긋난다.
 */
export async function canCurrentUserProcessOrders(): Promise<boolean> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return false;
  return canProcessOrders(session.organization.id, session.user.id);
}

export async function updateOrderRequestStatus(
  input: UpdateOrderStatusInput,
): Promise<UpdateOrderStatusResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) {
    return { ok: false, error: "unauthorized" };
  }
  return updateOrderStatusCore(session, await getSupabaseServerClient(), input);
}

// 이미 ordered 인 요청의 배송일을 고친다(사무 이상 역할). 상태는 그대로 두고 배송일 칸만 갱신한다.
export async function updateOrderDeliveryDate(
  input: UpdateDeliveryInput,
): Promise<UpdateOrderStatusResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) {
    return { ok: false, error: "unauthorized" };
  }
  return updateOrderDeliveryCore(session, await getSupabaseServerClient(), input);
}
