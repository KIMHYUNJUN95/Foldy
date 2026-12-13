import "server-only";

/**
 * 분실물 알림(N3, 24a 2순위) — `lost_item.dispose_soon`(폐기 며칠 전) · `lost_item.disposed`(폐기됨). 받는 사람 = 분실물 처리
 * 권한자(건물 범위). 손님 이름 · 메모는 싣지 않는다 — 품목 이름 · 건물(정규 이름) · 방 · 날짜만.
 *
 * - 폐기 임박: 매일 확인(daily-checks)이 보관 시계(`lostItemClock`, 14일 · 3일 전)로 고른다. 폐기 예정일마다 한 번(연장하면 새로).
 * - 폐기: 관리자가 폐기하면 바로 · 자동 폐기(DB pg_cron `lostfound_auto_dispose`, 처리한 사람 없음)는 매일 확인이 찾아서.
 *   둘 다 같은 dedupe 키(`lost_item_disposed:<id>`) 라 한 번만. 90일 뒤 지우기(purge)는 알리지 않는다(이미 지운 기록).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { lostItemClock, type LostItemStatus } from "@/lib/lost-found-constants";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

type Service = SupabaseClient<Database>;

export type LostItemNoticeRow = {
  id: string;
  organization_id: string;
  status: LostItemStatus;
  found_at: string;
  hold_until: string | null;
  item_name: string;
  property_name: string | null;
  room_label: string;
};

const IN_PROGRESS: readonly LostItemStatus[] = ["registered", "stored", "disposal_scheduled"];

function place(row: LostItemNoticeRow) {
  return { itemName: row.item_name, buildingName: row.property_name ?? "", roomLabel: row.room_label };
}

export function lostItemDisposeSoonEvents(
  rows: readonly LostItemNoticeRow[],
  todayKey: string,
  buildingIdOf: (propertyName: string | null) => string | null,
): EnqueueInput[] {
  const events: EnqueueInput[] = [];
  for (const row of rows) {
    if (!IN_PROGRESS.includes(row.status)) continue;
    const clock = lostItemClock(row, todayKey);
    if (!clock || !clock.isDueSoon) continue;
    events.push({
      organizationId: row.organization_id,
      eventKey: "lost_item.dispose_soon",
      buildingId: buildingIdOf(row.property_name),
      href: `/mobile/requests/lost-found/${row.id}`,
      sourceType: "lost_item",
      sourceId: row.id,
      dedupeKey: `lost_item_dispose_soon:${row.id}:${clock.dueDate}`,
      payload: { itemId: row.id, ...place(row), dueDate: clock.dueDate, daysLeft: clock.daysLeft },
    });
  }
  return events;
}

export function lostItemDisposedEvent(
  row: LostItemNoticeRow,
  options: { actorUserId: string | null; buildingId: string | null },
): EnqueueInput {
  return {
    organizationId: row.organization_id,
    eventKey: "lost_item.disposed",
    actorUserId: options.actorUserId,
    buildingId: options.buildingId,
    href: `/mobile/requests/lost-found/${row.id}`,
    sourceType: "lost_item",
    sourceId: row.id,
    dedupeKey: `lost_item_disposed:${row.id}`,
    payload: { itemId: row.id, ...place(row), auto: options.actorUserId === null },
  };
}

const NOTICE_SELECT = "id, organization_id, status, found_at, hold_until, item_name, property_name, room_label";

export async function notifyLostItemDisposed(
  service: Service,
  input: { organizationId: string; itemId: string; actorUserId: string },
): Promise<EnqueueResult | null> {
  const { data, error } = await service
    .from("lost_items")
    .select(NOTICE_SELECT)
    .eq("organization_id", input.organizationId)
    .eq("id", input.itemId)
    .maybeSingle();
  if (error) throw new Error(`lost_item_read_failed:${error.code ?? "unknown"}`);
  if (!data || data.status !== "disposed") return null;
  const catalog = await getOrgBuildingCatalog(input.organizationId);
  const row = data as LostItemNoticeRow;
  return enqueueNotification(
    service,
    lostItemDisposedEvent(row, { actorUserId: input.actorUserId, buildingId: catalog.lookup(row.property_name ?? "")?.id ?? null }),
  );
}

export function scheduleLostItemDisposedNotification(input: { organizationId: string; itemId: string; actorUserId: string }): void {
  scheduleNotificationSource("lost item disposed", () => notifyLostItemDisposed(getSupabaseServiceClient(), input));
}

/** 자동 폐기를 찾는 창 — 하루 한 번 도는 DB 작업 뒤 매시 확인이 두 번은 볼 수 있게 넉넉히. */
export const AUTO_DISPOSED_LOOKBACK_MS = 48 * 60 * 60 * 1000;

export type LostItemCheckResult = { queued: number; skipped: number; failed: number };

function tally(result: LostItemCheckResult, outcome: EnqueueResult) {
  if (outcome.status === "queued") result.queued += 1;
  else if (outcome.status === "failed") result.failed += 1;
  else result.skipped += 1;
}

/** 한 회사의 분실물 매일 확인. `checkDueSoon` 이 false(회사 기준 시각 전)면 자동 폐기만 본다. */
export async function runLostItemChecks(
  service: Service,
  input: { organizationId: string; todayKey: string; now: Date; checkDueSoon: boolean; contextCache?: RecipientContextCache },
): Promise<LostItemCheckResult> {
  const enqueueOptions = { contextCache: input.contextCache };
  const result: LostItemCheckResult = { queued: 0, skipped: 0, failed: 0 };
  const catalog = await getOrgBuildingCatalog(input.organizationId);
  const buildingIdOf = (name: string | null) => (name ? (catalog.lookup(name)?.id ?? null) : null);

  if (input.checkDueSoon) {
    const { data, error } = await service
      .from("lost_items")
      .select(NOTICE_SELECT)
      .eq("organization_id", input.organizationId)
      .in("status", [...IN_PROGRESS]);
    if (error) throw new Error(`lost_items_read_failed:${error.code ?? "unknown"}`);
    for (const event of lostItemDisposeSoonEvents((data ?? []) as LostItemNoticeRow[], input.todayKey, buildingIdOf)) {
      tally(result, await enqueueNotification(service, event, enqueueOptions));
    }
  }

  const since = new Date(input.now.getTime() - AUTO_DISPOSED_LOOKBACK_MS).toISOString();
  const { data: disposed, error: disposedError } = await service
    .from("lost_items")
    .select(NOTICE_SELECT)
    .eq("organization_id", input.organizationId)
    .eq("status", "disposed")
    .is("handled_by", null)
    .gte("handled_at", since);
  if (disposedError) throw new Error(`lost_items_read_failed:${disposedError.code ?? "unknown"}`);
  for (const row of (disposed ?? []) as LostItemNoticeRow[]) {
    tally(
      result,
      await enqueueNotification(
        service,
        lostItemDisposedEvent(row, { actorUserId: null, buildingId: buildingIdOf(row.property_name) }),
        enqueueOptions,
      ),
    );
  }
  return result;
}
