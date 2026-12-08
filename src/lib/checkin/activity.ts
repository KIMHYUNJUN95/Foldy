import "server-only";

import { logActivityAfterResponse } from "@/lib/activity-log";
import type { ActivityChange } from "@/lib/activity-log-model";
import { checkinPropertyName } from "@/lib/checkin/model";
import type { Json } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";

/**
 * 셀프 체크인 활동 로그(docs/product/57 §7 — 3단계 체크인). 체크인 자체 감사(`checkin.audit_log`)는 그대로 두고,
 * 관리자 로그 화면에 보일 「누가 무엇을 바꿨나」만 한 줄 더 남긴다.
 * - **손님 이름 · 여권 · 사진 · 영상 · 체크인 코드 · 방 비밀번호 · PIN 값 · 등록 코드 값은 남기지 않는다.** 대상은 건물 이름 · 기기 이름까지.
 * - 이름은 `checkinGate` 에 없어서 비운다 — DB 가 profiles.name 으로 채운다.
 */

type CheckinActor = { organizationId: string; userId: string };

export async function logCheckinActivity(
  actor: CheckinActor,
  action: string,
  options: {
    targetType: string;
    targetId?: string | null;
    propertyKey?: string | null;
    targetLabel?: string | null;
    changes?: ActivityChange[];
    metadata?: Record<string, Json>;
  },
): Promise<void> {
  const buildingName = options.propertyKey ? (checkinPropertyName(options.propertyKey, await getOrgBuildingCatalog(actor.organizationId)) ?? null) : null;
  await logActivityAfterResponse({
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    feature: "checkin",
    action,
    targetType: options.targetType,
    targetId: options.targetId ?? null,
    targetLabel: options.targetLabel ?? buildingName,
    changes: options.changes,
    metadata: {
      ...(buildingName ? { building_name: buildingName } : {}),
      ...(options.propertyKey ? { property_key: options.propertyKey } : {}),
      ...(options.metadata ?? {}),
    },
  });
}
