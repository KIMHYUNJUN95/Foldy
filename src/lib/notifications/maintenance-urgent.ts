import "server-only";

/**
 * ★ 급한 수리 알림(단계 N2, 카탈로그 `maintenance.urgent` — 1순위 · 잠금 · 10분 넘기기, 문서 24a §3-1).
 *
 * - 만들기: 수리 신고가 「긴급」으로 저장된 뒤 응답 다음에(`after`) 엔진으로 넣는다. 실패해도 신고 저장은 그대로(로그만).
 * - 닫기: 그 신고의 상태가 바뀌거나(진행 · 완료 · 취소 · 강제 처리) 지워지면 사건을 닫아 넘기기를 멈춘다.
 * - 받는 사람 = `maintenance_status_change` 를 가진 사람(건물 범위 적용), 신고한 사람은 엔진이 뺀다.
 * - 알림에는 건물(정규 이름) · 방만 — 손님 이름 · 신고 제목 · 설명은 싣지 않는다(잠금 화면 푸시).
 */
import { after } from "next/server";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { closeNotificationIncident, enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const MAINTENANCE_URGENT_EVENT = "maintenance.urgent";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export type MaintenanceUrgentInput = {
  organizationId: string;
  maintenanceId: string;
  actorUserId: string;
  propertyName: string;
  roomLabel: string;
  isBuildingOnly: boolean;
};

export async function notifyMaintenanceUrgent(service: Service, input: MaintenanceUrgentInput): Promise<EnqueueResult> {
  const catalog = await getOrgBuildingCatalog(input.organizationId);
  return enqueueNotification(service, {
    organizationId: input.organizationId,
    eventKey: MAINTENANCE_URGENT_EVENT,
    actorUserId: input.actorUserId,
    buildingId: catalog.lookup(input.propertyName)?.id ?? null,
    href: `/mobile/requests/maintenance/${input.maintenanceId}`,
    sourceType: "maintenance_report",
    sourceId: input.maintenanceId,
    dedupeKey: `maintenance_urgent:${input.maintenanceId}`,
    payload: {
      maintenanceId: input.maintenanceId,
      buildingName: input.propertyName,
      roomLabel: input.roomLabel,
      isBuildingOnly: input.isBuildingOnly,
    },
  });
}

export async function closeMaintenanceUrgentIncident(
  service: Service,
  input: { organizationId: string; maintenanceId: string },
): Promise<boolean> {
  return closeNotificationIncident(service, {
    organizationId: input.organizationId,
    eventKey: MAINTENANCE_URGENT_EVENT,
    sourceId: input.maintenanceId,
  });
}

function runAfterResponse(label: string, task: () => Promise<unknown>) {
  const run = () =>
    Promise.resolve()
      .then(task)
      .catch((error: unknown) => {
      console.error(`[notifications] ${label} failed`, error instanceof Error ? error.message : "unknown");
    });
  try {
    after(run);
  } catch {
    void run();
  }
}

export function scheduleMaintenanceUrgentNotification(input: MaintenanceUrgentInput): void {
  runAfterResponse("maintenance urgent", () => notifyMaintenanceUrgent(getSupabaseServiceClient(), input));
}

/** 상태 변경 · 강제 처리 · 삭제 뒤에 부른다. 긴급이 아니었거나 이미 닫힌 사건이면 아무 일도 없다. */
export function scheduleMaintenanceUrgentClose(input: { organizationId: string; maintenanceId: string }): void {
  runAfterResponse("maintenance urgent close", () => closeMaintenanceUrgentIncident(getSupabaseServiceClient(), input));
}
