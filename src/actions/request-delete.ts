"use server";

// 세 요청(분실물 · 고장 신고 · 비품 주문) 삭제 — 모바일 요청 목록과 어드민 콘솔이 같이 부른다.
// 본체는 `src/lib/request-delete-ops.ts` 에 있다(2027-01-02, docs/planning/23a §7-30) — 직원 앱 API 도 같은 함수를 부른다.
// 이 파일은 쿠키 세션을 읽어 넘기는 껍데기다: 세션이 없으면 `unauthorized`, 있으면 지금까지 쓰던 클라이언트를 그대로 넘긴다.

import { deleteRequestRowCore, type RequestDeleteResult, type RequestTable } from "@/lib/request-delete-ops";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

async function deleteRequestRow(table: RequestTable, id: string): Promise<RequestDeleteResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) {
    return { ok: false, error: "unauthorized" };
  }
  return deleteRequestRowCore(session, await getSupabaseServerClient(), table, id);
}

export async function deleteLostItem(id: string): Promise<RequestDeleteResult> {
  return deleteRequestRow("lost_items", id);
}

export async function deleteMaintenanceReport(id: string): Promise<RequestDeleteResult> {
  return deleteRequestRow("maintenance_reports", id);
}

export async function deleteOrderRequest(id: string): Promise<RequestDeleteResult> {
  return deleteRequestRow("order_requests", id);
}
