import "server-only";


// 현장(모바일) 수리·점검 처리 — 상태 변경 + 처리 메모 + 완료 사진.
// 2026-07-14 신설. 그 전까지 모바일 상세는 상태를 "보여주기만" 했고, 상태를 바꿀 수 있는 경로는
// 어드민 상세 페이지 하나뿐이었다 — 문서(08-maintenance-workflow.md → Status Change Permission)가
// 못박은 "현장이 모바일에서 처리한다"가 구현된 적이 없었다.
//
// 권한: 권한 키 `maintenance_status_change` 하나(역할 기본: 대표 · 전무 · 오피스 · CS · 현장 관리자. 아르바이트 · 아르바이트 리더는
// 역할로 못 받고 사람마다 켠다, 2026-10-21). 신고자 본인이라고 상태를 바꿀 수 있는 건 아니다 — DB 트리거
// `enforce_maintenance_report_processing`(202611100001)이 키 없는 사람의 처리 칸 변경을 막는다. 앱 레벨에서 먼저 막고, DB의 RLS
// UPDATE 정책 · 트리거가 최종 게이트다. RLS가 진짜 방어선이므로 영향 행 수를 반드시 확인한다 —
// RLS가 행을 걸러내면 Supabase는 "0행 업데이트 + 에러 없음"을 돌려주기 때문에, 행 수를 안 보면
// 권한 없는 사용자에게도 "변경됨"이라고 응답하게 된다(구 어드민 액션의 실제 버그).

import { revalidatePath } from "next/cache";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { scheduleMaintenanceUrgentClose } from "@/lib/notifications/maintenance-urgent";
import { maintenanceBecameResolved, scheduleMaintenanceResolved } from "@/lib/notifications/sources/maintenance-resolved";
import {
  isMaintenanceStatus,
  isMaintenanceTerminal,
  MAINTENANCE_RESOLUTION_IMAGE_LIMIT,
  type MaintenanceStatus,
} from "@/lib/maintenance-constants";
import { canHandleMaintenance } from "@/lib/maintenance-access";
import type { AppSession } from "@/lib/session";
import { isOwnStoragePublicUrl } from "@/lib/storage-url-guard";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

const REQUEST_IMAGE_BUCKET = "request-images";
const RESOLUTION_FOLDER = "maintenance-resolutions";

export type MaintenanceHandlingInput = {
  reportId: string;
  status: MaintenanceStatus;
  /** 화면을 열 때 본 상태. 그 사이 다른 사람이 바꿨으면 덮어쓰지 않고 conflict(2026-10-26). */
  expectedStatus?: MaintenanceStatus;
  memo: string;
  /** 이번에 새로 올린 완료 사진만. 서버가 이미 저장된 사진 뒤에 붙인다(덮어쓰지 않음, 2026-10-26). */
  resolutionImageUrls: string[];
};

export type MaintenanceHandlingResult =
  | { ok: true }
  | {
      ok: false;
      error: "forbidden" | "not_found" | "invalid" | "save_failed" | "too_many_photos" | "conflict";
    };

function isValidUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** 완료 사진 URL이 반드시 우리 Storage 의 {orgId}/maintenance-resolutions/{reportId}/{file} 아래인지 검증한다. */
function isOwnResolutionImage(url: string, organizationId: string, reportId: string): boolean {
  return isOwnStoragePublicUrl(url, REQUEST_IMAGE_BUCKET, `${organizationId}/${RESOLUTION_FOLDER}/${reportId}/`);
}

/**
 * 현장(모바일) 고장 신고 처리의 **본체** — 웹 액션(`src/app/mobile/requests/maintenance/actions.ts`)과 직원 앱 API(`/api/app/v1/requests/**`, 묶음 1부터)가
 * 같은 함수를 부른다(docs/planning/23a §7-30).
 *
 * **서버 액션 파일이 아니다**(`"use server"` 없음). 누가 하는지(`session`)와 DB 클라이언트를 인자로 받는다 — 쿠키를 읽지 않는다.
 * 권한 판정 · 입력 검증 · 회사 조건 · 활동 로그 · 알림 예약 · 화면 다시 그리기(`revalidatePath`)는 모두 여기 안에 있어서,
 * 어느 쪽에서 불러도 빠지지 않는다. 회사는 늘 `session.organization.id` 다(입력으로 받지 않는다) — 읽기 · 쓰기 모두
 * `.eq("organization_id", …)` 를 건다(두 회사 소속자가 고른 회사가 아닌 곳의 기록을 만지지 못하게, RLS 와 별개로).
 * `supabase` 는 **사용자 권한(RLS) 클라이언트**여야 한다 — 웹은 쿠키 세션 클라이언트, 앱은 Bearer 토큰 클라이언트. service-role 을 넘기지 않는다.
 */
export async function updateMaintenanceHandlingCore(
  session: AppSession,
  supabase: SupabaseClient<Database>,
  input: MaintenanceHandlingInput,
): Promise<MaintenanceHandlingResult> {
  // 파트타임은 상태를 바꿀 수 없다 (기존 규칙 + `maintenance_status_change` 오버라이드 예외).
  // RLS도 같은 결론을 내지만 여기서 먼저 끊는다.
  if (
    !(await canHandleMaintenance(session.organization.id, session.user.id))
  ) {
    return { ok: false, error: "forbidden" };
  }

  const { reportId, memo, resolutionImageUrls } = input;
  if (!isValidUuid(reportId)) return { ok: false, error: "invalid" };
  if (!isMaintenanceStatus(input.status)) return { ok: false, error: "invalid" };
  if (!Array.isArray(resolutionImageUrls) || typeof memo !== "string") return { ok: false, error: "invalid" };
  if (resolutionImageUrls.length > MAINTENANCE_RESOLUTION_IMAGE_LIMIT) {
    return { ok: false, error: "invalid" };
  }
  for (const url of resolutionImageUrls) {
    if (!isOwnResolutionImage(url, session.organization.id, reportId)) {
      return { ok: false, error: "invalid" };
    }
  }

  const { data: existingRow } = await supabase
    .from("maintenance_reports")
    .select("id, status, resolution_image_urls, updated_at, issue_title")
    .eq("id", reportId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!existingRow) return { ok: false, error: "not_found" };
  const existing = existingRow as {
    id: string;
    status: MaintenanceStatus;
    resolution_image_urls: string[] | null;
    updated_at: string;
    issue_title: string;
  };

  // 완료 사진은 덮어쓰지 않고 이어 붙인다(2026-10-26) — 예전엔 새로 올린 사진 목록으로 통째로 바꿔서, 상태만 바꾸려고
  // 다시 저장하면 이전 완료 사진이 사라졌다. 합친 장수도 5장 상한을 넘을 수 없다.
  const previousImages = existing.resolution_image_urls ?? [];
  const mergedImages = Array.from(new Set([...previousImages, ...resolutionImageUrls]));
  if (mergedImages.length > MAINTENANCE_RESOLUTION_IMAGE_LIMIT) {
    return { ok: false, error: "too_many_photos" };
  }

  if (input.expectedStatus !== undefined && input.expectedStatus !== existing.status) {
    return { ok: false, error: "conflict" };
  }
  const wasTerminal = isMaintenanceTerminal(existing.status);
  const terminal = isMaintenanceTerminal(input.status);
  const nowIso = new Date().toISOString();

  const update: Database["public"]["Tables"]["maintenance_reports"]["Update"] = {
    status: input.status,
    resolution_memo: memo.trim() || null,
    resolution_image_urls: mergedImages,
  };
  // 완료시각 · 처리자는 "진행 → 종료"로 넘어가는 순간에만 찍는다(2026-10-26). 예전엔 종료 건의 메모 · 사진만 고쳐도
  // 완료시각이 지금으로 바뀌고 처리자가 고친 사람으로 덮였다. 다시 열면(종료 → 진행) 지운다. 종료 → 종료(완료 ↔ 무효)는 그대로.
  if (!wasTerminal && terminal) {
    update.completed_at = nowIso;
    update.completed_by = session.user.id;
    // 현장이 직접 처리한 건 — 관리자 예외 개입이 아니다.
    update.completed_by_admin = false;
  } else if (wasTerminal && !terminal) {
    update.completed_at = null;
    update.completed_by = null;
    update.completed_by_admin = false;
  }

  // 읽은 뒤 다른 사람이 바꿨으면 덮어쓰지 않는다 — 읽은 상태 · 읽은 수정 시각 그대로일 때만 쓴다. 수정 시각까지 보는 건 완료 사진
  // 이어 붙이기 때문이다(2026-11-10): 두 사람이 같은 상태에서 동시에 사진을 올리면 늦게 쓴 쪽이 먼저 쓴 쪽 사진을 지웠다.
  const { data: updated, error } = await supabase
    .from("maintenance_reports")
    .update(update)
    .eq("id", reportId)
    .eq("organization_id", session.organization.id)
    .eq("status", existing.status)
    .eq("updated_at", existing.updated_at)
    .select("id");

  if (error) return { ok: false, error: "save_failed" };
  if (!updated || updated.length === 0) {
    // 0행 = RLS 가 걸렀거나(권한), 그 사이 상태가 바뀌었다(동시 변경). 다시 읽어 구분한다.
    const { data: recheck } = await supabase
      .from("maintenance_reports")
      .select("status, updated_at")
      .eq("id", reportId)
      .eq("organization_id", session.organization.id)
      .maybeSingle();
    const now = recheck as { status: MaintenanceStatus; updated_at: string } | null;
    if (now && (now.status !== existing.status || now.updated_at !== existing.updated_at)) {
      return { ok: false, error: "conflict" };
    }
    return { ok: false, error: "forbidden" };
  }

  // 누군가 상태를 바꿨다 = 맡았다 — ★ 급한 알림 넘기기를 멈춘다(N2). 메모 · 사진만 고친 저장은 그대로 둔다.
  if (input.status !== existing.status) {
    scheduleMaintenanceUrgentClose({ organizationId: session.organization.id, maintenanceId: reportId });
  }

  // 활동 로그(docs/product/57) — 처리 메모는 넣지 않는다.
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "maintenance",
    action: "maintenance.handle",
    targetType: "maintenance_reports",
    targetId: reportId,
    targetLabel: existing.issue_title,
    changes: input.status !== existing.status ? [{ field: "status", before: existing.status, after: input.status }] : [],
    metadata: { photos_added: mergedImages.length - previousImages.length },
  });
  if (maintenanceBecameResolved(existing.status, input.status)) {
    scheduleMaintenanceResolved({ organizationId: session.organization.id, maintenanceId: reportId, actorUserId: session.user.id });
  }
  revalidatePath(`/mobile/requests/maintenance/${reportId}`);
  revalidatePath("/mobile/requests");
  revalidatePath("/admin/maintenance");
  return { ok: true };
}
