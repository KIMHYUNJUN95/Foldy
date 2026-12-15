import "server-only";

/**
 * 셀프 체크인 기기 끊김 알림 원본(연결 묶음 2, 24a §3-1 `checkin.device_offline`).
 *
 * - 매분 보내기 크론(`/api/notifications/dispatch`)이 부른다 — 틱 함수가 후보 · 되살아남이 있을 때만 그 라우트를 부른다.
 * - 후보 = 등록이 살아 있는 기기 중 마지막 핑이 15분~24시간 전이고 이번 끊김을 아직 알리지 않은 기기
 *   (`notification_device_offline_candidates`). 기기가 0대인 회사는 후보가 없다.
 * - 끊김 한 번에 한 번: 넣은 뒤(또는 회사가 껐거나 받는 사람이 없어도) `offline_notified_at` 을 찍는다. 같은 끊김은 다시 후보가
 *   되지 않고, dedupe 키(기기 + 마지막 핑 시각)도 같아 두 번 들어가지 않는다. 넣기가 실패하면 찍지 않아 다음 틱이 다시 한다.
 * - 닫기(`notification_device_offline_recover`, 후보보다 먼저): 기기 기준으로 마지막 핑보다 앞선 안 읽은 끊김 알림을 모두 닫고
 *   지난 표시를 지운다 — 되살아남 · 표시 찍기와 핑이 엇갈림 · 또 끊김(예전 알림을 닫은 뒤 새 알림)이 다 같은 길. 등록을 끊은 기기는 전부 닫는다.
 * - 회사 단위 「셀프 체크인 끔」 칸은 아직 없다(organization_features 에 키 없음) — 회사 알림 설정 끔 · 등록 끊음 · 비활성 회사만 뺀다.
 * - 알림 글에는 기기 이름 · 건물(정규 이름, 화면이 번역)만.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { checkinPropertyName } from "@/lib/checkin/model";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification, type EnqueueInput } from "@/lib/notifications/enqueue";
import type { Database } from "@/types/database";

type Service = SupabaseClient<Database>;

export type DeviceOfflineCandidate = {
  organization_id: string;
  device_id: string;
  property_key: string;
  last_seen_at: string;
};

export type DeviceOfflineRunResult = { recovered: number; candidates: number; queued: number; skipped: number; failed: number };

export function deviceOfflineDedupeKey(deviceId: string, lastSeenAt: string): string {
  const ms = Date.parse(lastSeenAt);
  return `checkin_device_offline:${deviceId}:${Number.isFinite(ms) ? ms : lastSeenAt}`;
}

/** 순수 — 후보 한 줄 → 넣을 알림. 건물을 모르면(사전에서 지워짐) 저장된 건물 키를 그대로. */
export function deviceOfflineEvent(
  candidate: DeviceOfflineCandidate,
  deviceName: string,
  buildingName: string | null,
): EnqueueInput {
  return {
    organizationId: candidate.organization_id,
    eventKey: "checkin.device_offline",
    href: "/admin/checkin/devices",
    sourceType: "checkin_device",
    sourceId: candidate.device_id,
    dedupeKey: deviceOfflineDedupeKey(candidate.device_id, candidate.last_seen_at),
    payload: {
      deviceId: candidate.device_id,
      deviceName,
      buildingName: buildingName ?? candidate.property_key,
      lastSeenAt: candidate.last_seen_at,
    },
  };
}

export async function runDeviceOfflineCheck(
  service: Service,
  options: { limit?: number; deadlineMs?: number; contextCache?: RecipientContextCache } = {},
): Promise<DeviceOfflineRunResult> {
  const result: DeviceOfflineRunResult = { recovered: 0, candidates: 0, queued: 0, skipped: 0, failed: 0 };
  const recovered = await service.rpc("notification_device_offline_recover", { p_limit: options.limit ?? 200 });
  // 마이그레이션 전 배포(함수 없음)면 건너뛴다 — 다른 보내기는 그대로.
  if (recovered.error) {
    console.error("[notifications] device offline recover failed", recovered.error.code ?? "unknown");
    return result;
  }
  result.recovered = recovered.data ?? 0;

  const { data, error } = await service.rpc("notification_device_offline_candidates", { p_limit: options.limit ?? 100 });
  if (error) {
    console.error("[notifications] device offline candidates failed", error.code ?? "unknown");
    return result;
  }
  const candidates = (data ?? []) as DeviceOfflineCandidate[];
  result.candidates = candidates.length;
  for (const candidate of candidates) {
    if (options.deadlineMs !== undefined && Date.now() > options.deadlineMs) break;
    try {
      const device = await service
        .schema("checkin")
        .from("devices")
        .select("name")
        .eq("organization_id", candidate.organization_id)
        .eq("id", candidate.device_id)
        .maybeSingle();
      if (device.error) throw new Error(`device_read_failed:${device.error.code ?? "unknown"}`);
      const catalog = await getOrgBuildingCatalog(candidate.organization_id);
      const event = deviceOfflineEvent(candidate, device.data?.name ?? "", checkinPropertyName(candidate.property_key, catalog));
      const enqueued = await enqueueNotification(service, event, { contextCache: options.contextCache });
      if (enqueued.status === "failed") {
        result.failed += 1;
        continue;
      }
      if (enqueued.status === "queued") result.queued += 1;
      else result.skipped += 1;
      const marked = await service.rpc("notification_device_offline_mark", {
        p_organization_id: candidate.organization_id,
        p_device_id: candidate.device_id,
        p_last_seen_at: candidate.last_seen_at,
      });
      if (marked.error) console.error("[notifications] device offline mark failed", marked.error.code ?? "unknown");
    } catch (caught) {
      result.failed += 1;
      console.error("[notifications] device offline failed", caught instanceof Error ? caught.message : "unknown");
    }
  }
  return result;
}
