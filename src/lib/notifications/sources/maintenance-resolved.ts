import "server-only";

/**
 * 3순위 「수리 완료」 알림 원본(연결 묶음 3-c, 24a §3-3 `maintenance.resolved`) — 수리 건이 완료(`closed`)로 바뀐 뒤:
 * 현장 처리(`maintenance.handle`) · 대시보드 강제 완료(`maintenance.force_close`). 무효(`cancelled`)는 울리지 않는다.
 *
 * - 받는 사람은 엔진: 신고자(당사자, 따라가기 없이) · 그 수리 건 또는 그 건물을 따라가기한 사람(`maintenance_status_change` 다시 판정) ·
 *   개인 설정에서 켠 사람. 처리한 사람 본인은 빠지고, 건물 범위로 줄인 사람은 범위 안 건물만.
 * - 키는 수리 건마다 하나 — 다시 열었다가 다시 완료해도 또 울리지 않는다.
 * - 제목 · 내용 · 처리 메모는 싣지 않는다 — 건물(기준 이름) · 방만.
 * - 응답 다음에(`after`) 넣는다 — 실패해도 저장은 그대로(로그만).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { loadBuildingFollowers, loadTargetFollowers } from "@/lib/notifications/sources/activity-feed";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

const EVENT = "maintenance.resolved";

export type MaintenanceResolvedNotice = {
  organizationId: string;
  maintenanceId: string;
  actorUserId: string;
};

/** 진행 중(open · in_progress)이던 건이 완료로 바뀐 때만 — 무효였던 건을 완료로 돌리는 건 해결 소식이 아니다. */
export function maintenanceBecameResolved(previous: string, next: string): boolean {
  return next === "closed" && (previous === "open" || previous === "in_progress");
}

export async function notifyMaintenanceResolved(service: Service, notice: MaintenanceResolvedNotice): Promise<EnqueueResult | null> {
  const { data, error } = await service
    .from("maintenance_reports")
    .select("id, status, property_name, room_label, is_building_only, reported_by_user_id")
    .eq("organization_id", notice.organizationId)
    .eq("id", notice.maintenanceId)
    .maybeSingle();
  if (error) throw new Error(`maintenance read failed: ${error.message}`);
  // 응답 뒤에 읽는다 — 그 사이 다시 열렸으면 보내지 않는다.
  if (!data || data.status !== "closed") return null;

  const catalog = await getOrgBuildingCatalog(notice.organizationId).catch((error: unknown) => {
    console.error("[notifications] maintenance.resolved building catalog read failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  const building = data.property_name ? (catalog?.lookup(data.property_name) ?? null) : null;
  // 그 수리 건 따라가기 + 그 건물 따라가기(건물을 알 때만) — 겹치는 사람은 한 번.
  const [itemFollowers, buildingFollowers] = await Promise.all([
    loadTargetFollowers(service, notice.organizationId, "maintenance", [notice.maintenanceId], EVENT),
    building ? loadBuildingFollowers(service, notice.organizationId, building.id, EVENT) : Promise.resolve([]),
  ]);
  const followerUserIds = [...new Set([...itemFollowers, ...buildingFollowers])];

  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: EVENT,
    actorUserId: notice.actorUserId,
    subjectUserIds: [data.reported_by_user_id],
    followerUserIds,
    buildingId: building?.id ?? null,
    buildingUnknown: !building,
    href: `/mobile/requests/maintenance/${notice.maintenanceId}`,
    sourceType: "maintenance_report",
    sourceId: notice.maintenanceId,
    dedupeKey: `maintenance_resolved:${notice.maintenanceId}`,
    payload: {
      maintenanceId: notice.maintenanceId,
      buildingName: building?.canonicalName ?? data.property_name ?? "",
      roomLabel: data.room_label,
      isBuildingOnly: data.is_building_only,
    },
  });
}

export function scheduleMaintenanceResolved(notice: MaintenanceResolvedNotice): void {
  scheduleNotificationSource(EVENT, () => notifyMaintenanceResolved(getSupabaseServiceClient(), notice));
}
