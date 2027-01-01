import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import type { ActivityFeature } from "@/config/activity-log-features";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { scheduleMaintenanceUrgentClose } from "@/lib/notifications/maintenance-urgent";
import { canDeleteRequestRecord } from "@/lib/request-delete-rule";
import type { AppSession } from "@/lib/session";
import { LOST_ITEM_PHOTO_COLUMNS, MAINTENANCE_PHOTO_COLUMNS, requestPhotoPaths, type RequestPhotoColumn } from "@/lib/request-photos";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { REQUEST_IMAGE_BUCKET } from "@/lib/task-images";
import type { Database } from "@/types/database";

/**
 * 삭제 후 갱신돼야 하는 화면들.
 *
 * 이 액션들은 **모바일 요청 목록과 어드민 콘솔 양쪽에서** 호출된다. 재검증이 없어서 두 화면 모두
 * 클라이언트가 `router.refresh()` 로 때우고 있었는데, 그러면 (a) 왕복이 한 번 더 들고 (b) 호출한
 * 화면만 갱신되고 다른 쪽은 낡은 채로 남는다. 서버가 재검증하는 편이 옳다 (2026-08-11).
 */
function revalidateAfterDelete(kind: "lost-found" | "maintenance" | "orders") {
  revalidatePath("/mobile/requests");
  revalidatePath(kind === "lost-found" ? "/admin/lost-found" : kind === "maintenance" ? "/admin/maintenance" : "/admin/orders");
}

export type RequestDeleteResult = { ok: true } | { ok: false; error: "unauthorized" | "not_found" | "delete_failed" };

export type RequestTable = "lost_items" | "maintenance_reports" | "order_requests";

const PHOTO_COLUMNS: Partial<Record<RequestTable, ReadonlyArray<RequestPhotoColumn>>> = {
  lost_items: LOST_ITEM_PHOTO_COLUMNS,
  maintenance_reports: MAINTENANCE_PHOTO_COLUMNS,
};

/** 행을 지운 뒤 사진 파일을 지운다. 실패해도 삭제 결과는 바꾸지 않는다(파일이 남는 쪽이 안전). 이 기록의 폴더 아래 한 장짜리 경로만. */
async function removeRequestPhotos(
  row: Record<string, unknown>,
  columns: ReadonlyArray<RequestPhotoColumn>,
  organizationId: string,
  recordId: string,
) {
  const paths = requestPhotoPaths(row, columns, organizationId, recordId);
  if (paths.length === 0) return;
  try {
    const { error } = await getSupabaseServiceClient().storage.from(REQUEST_IMAGE_BUCKET).remove(paths);
    if (error) console.error("[deleteRequestRow] storage remove failed:", error.message);
  } catch (error) {
    console.error("[deleteRequestRow] storage remove threw:", error instanceof Error ? error.message : "unknown");
  }
}

/** 활동 로그(docs/product/57) — 표마다 기능 · 행동 · 이름 칸. 이름(물건 · 증상 · 주문 제목)은 손님 정보가 아니다. */
const ACTIVITY_BY_TABLE: Record<RequestTable, { feature: ActivityFeature; action: string; labelColumn: string }> = {
  lost_items: { feature: "lost_found", action: "lost_item.delete", labelColumn: "item_name" },
  maintenance_reports: { feature: "maintenance", action: "maintenance.delete", labelColumn: "issue_title" },
  order_requests: { feature: "orders", action: "order.delete", labelColumn: "title" },
};

function isValidUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * 세 요청(분실물 · 고장 신고 · 비품 주문) 삭제의 **본체** — 웹 액션(`src/actions/request-delete.ts`)과 직원 앱 API(`/api/app/v1/requests/**`, 묶음 1부터)가
 * 같은 함수를 부른다(docs/planning/23a §7-30).
 *
 * **서버 액션 파일이 아니다**(`"use server"` 없음). 누가 하는지(`session`)와 DB 클라이언트를 인자로 받는다 — 쿠키를 읽지 않는다.
 * 권한 판정 · 입력 검증 · 회사 조건 · 활동 로그 · 알림 · 화면 다시 그리기(`revalidatePath`)는 모두 여기 안에 있어서,
 * 어느 쪽에서 불러도 빠지지 않는다. 회사는 늘 `session.organization.id` 다(입력으로 받지 않는다) — 읽기 · 쓰기 모두
 * `.eq("organization_id", …)` 를 건다(두 회사 소속자가 고른 회사가 아닌 곳의 기록을 만지지 못하게, RLS 와 별개로).
 * `supabase` 는 **사용자 권한(RLS) 클라이언트**여야 한다 — 웹은 쿠키 세션 클라이언트, 앱은 Bearer 토큰 클라이언트. service-role 을 넘기지 않는다.
 */
/**
 * 세 요청 삭제의 공통 흐름(2026-11-10). 판정은 화면과 같은 `canDeleteRequestRecord`(`@/lib/request-delete-rule`) 하나.
 * - 지울 때 **읽은 상태 그대로**인 행만 지운다 — 읽은 뒤 주문이 `ordered` 로 넘어갔으면 작성자 삭제가 막혀야 하는데, 예전엔 상태
 *   조건 없이 지워서 그 틈에 발주 나간 주문이 지워질 수 있었다.
 * - 지운 행 수를 본다 — RLS 가 거르면 에러 없이 0행이다. 0행이면 그 사이 바뀌었거나 이미 지워진 것이라 `not_found`.
 */
export async function deleteRequestRowCore(
  session: AppSession,
  supabase: SupabaseClient<Database>,
  table: RequestTable,
  id: string,
): Promise<RequestDeleteResult> {
  if (!isValidUuid(id)) {
    return { ok: false, error: "not_found" };
  }
  const photoColumns = PHOTO_COLUMNS[table] ?? [];
  const { data: existing, error: readError } = await supabase
    .from(table)
    .select(
      ["id", "reported_by_user_id", "status", ACTIVITY_BY_TABLE[table].labelColumn, ...photoColumns.map((c) => c.column)].join(", "),
    )
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (readError) {
    console.error("[deleteRequestRow] read failed:", readError.message);
    return { ok: false, error: "delete_failed" };
  }
  if (!existing) {
    return { ok: false, error: "not_found" };
  }
  const row = existing as unknown as { reported_by_user_id: string; status: string } & Record<string, unknown>;
  const allowed = canDeleteRequestRecord({
    canDeleteAny: session.capabilities.includes("request.delete_any"),
    isOwner: row.reported_by_user_id === session.user.id,
    // 상태 제약(docs/product/10 → Status constraint)은 주문만 — 이미 발주 나간 `ordered`/`received` 는 작성자 본인도 못 지운다.
    orderStatus: table === "order_requests" ? row.status : undefined,
  });
  const activity = ACTIVITY_BY_TABLE[table];
  const logDelete = (result: "succeeded" | "failed", errorCode: string | null = null) =>
    logActivityAfterResponse({
      organizationId: session.organization.id,
      actorUserId: session.user.id,
      actorName: session.user.name,
      feature: activity.feature,
      action: activity.action,
      targetType: table,
      targetId: id,
      targetLabel: typeof row[activity.labelColumn] === "string" ? (row[activity.labelColumn] as string) : null,
      metadata: { status: row.status },
      result,
      errorCode,
    });
  if (!allowed) {
    await logDelete("failed", "unauthorized");
    return { ok: false, error: "unauthorized" };
  }

  const { data: deleted, error } = await supabase
    .from(table)
    .delete()
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    // 읽은 상태 그대로일 때만(위 설명). 세 표 모두 status 열이 있어 같은 조건을 건다.
    .eq("status", row.status as never)
    .select("id");
  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("permission") || msg.includes("policy") || msg.includes("denied")) {
      await logDelete("failed", "unauthorized");
      return { ok: false, error: "unauthorized" };
    }
    await logDelete("failed", "delete_failed");
    return { ok: false, error: "delete_failed" };
  }
  if (!deleted || deleted.length === 0) {
    return { ok: false, error: "not_found" };
  }
  await logDelete("succeeded");
  // 지운 수리 신고의 ★ 급한 알림 넘기기를 멈춘다(N2 — 열린 사건이 없으면 아무 일도 없다).
  if (table === "maintenance_reports") scheduleMaintenanceUrgentClose({ organizationId: session.organization.id, maintenanceId: id });
  if (photoColumns.length > 0) await removeRequestPhotos(row, photoColumns, session.organization.id, id);
  revalidateAfterDelete(table === "lost_items" ? "lost-found" : table === "maintenance_reports" ? "maintenance" : "orders");
  return { ok: true };
}
