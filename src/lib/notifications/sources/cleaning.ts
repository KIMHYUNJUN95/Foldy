import "server-only";

/**
 * 청소 알림 원본(연결 묶음 2, 24a §3-1).
 *
 * - `cleaning.assignment_changed` — 배정 · 해제 · 재배정 · 하루 취소 · 취소 요청 거절 뒤 그 사람에게(`recipientUserIds` = 당사자 하나,
 *   바꾼 사람은 엔진이 뺀다). 예약 취소로 배정된 방이 사라지면(`room_cancelled`) 당사자 + `cleaning.assign`.
 *   바뀔 때마다 한 번(키에 바꾼 시각) · 지난 날짜(회사 시간대)는 보내지 않는다.
 *   일괄 배정(제안대로 넣기 · 달 적용 · 방 추가 + 사람)은 사람마다 하나로 묶는다(`assignedNotices` — 여러 날이면 첫날 ~ 마지막 날).
 *   예약 취소는 `notifyCleaningRoomCancelled` 가 그 예약의 퇴실 날 배정 방이 목록에서 사라졌는지 보고 배정된 사람마다(키는 예약마다 하나).
 * - `cleaning.overdue` — 회사 시간대 기준 시각(회사 설정, 기본 16:00)이 지나도 안 끝난 배정 방이 있는 사람마다 하루 한 번.
 *   받는 사람 = 당사자 + `cleaning.assign`. 매시 확인(daily-checks)이 부르고, 키(날짜 · 사람)로 한 번만.
 * - 알림에는 건물(정규 이름) · 방 · 날짜만 — 손님 이름은 싣지 않는다(잠금 화면 푸시).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { physicalKeyOf } from "@/lib/cleaning-assign/room-key";
import { getCanonicalPropertyName, getCanonicalRoomLabel } from "@/lib/room-label-normalization";
import { loadAssignDayRooms } from "@/lib/cleaning-assign/rooms";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { describeUndelivered, scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import type { CleaningAssignmentChangeKind } from "@/lib/notifications/types";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { zonedToday } from "@/lib/zoned-date";

type Service = SupabaseClient<Database>;

export const CLEANING_ASSIGNMENT_CHANGED_EVENT = "cleaning.assignment_changed";
export const CLEANING_OVERDUE_EVENT = "cleaning.overdue";
/** 회사 설정이 없을 때 「청소 넘김」 기준 시각(16:00) — settings-model DEFAULT_REFERENCE_TIMES 와 같은 값. */
export const CLEANING_OVERDUE_DEFAULT_MINUTES = 16 * 60;

export type CleaningRoomRef = { propertyName: string; roomLabel: string };

export type CleaningAssignmentChange = {
  organizationId: string;
  actorUserId: string | null;
  userId: string;
  kind: CleaningAssignmentChangeKind;
  workDate: string;
  /** 여러 날 묶음(달 적용)의 마지막 날 — 하루면 없다. */
  lastWorkDate?: string;
  rooms: readonly CleaningRoomRef[];
  /** 키 끝 — 없으면 바꾼 시각(ms). 예약 취소는 예약 id(같은 취소가 두 길로 와도 한 번, 배정 담당은 방마다 한 번). */
  dedupeStamp?: string;
};

/** 사건 하나의 키 — 바뀔 때마다 새 키(같은 방을 넣었다 뺐다 다시 넣어도 매번 알림). 엔진이 받는 사람 id 를 붙인다. */
export function cleaningAssignmentDedupeKey(change: CleaningAssignmentChange, stamp: number | string): string {
  const first = change.rooms[0];
  const room = first ? `${first.propertyName}|${first.roomLabel}` : "day";
  return `cleaning_assignment_changed:${change.kind}:${change.workDate}:${room}:${stamp}`;
}

type AssignedRow = { work_date: string; user_id: string; property_name: string; room_label: string };

/**
 * 일괄로 새로 들어간 배정 줄 → 사람마다 「배정됨」 하나(방마다 · 날마다 보내지 않는다). 방은 날짜 순 · 같은 방은 한 번
 * (방 수 = 서로 다른 방 — 한 방 20일이 「외 19곳」이 되지 않게), 여러 날이면 첫날 ~ 마지막 날(`lastWorkDate`).
 */
export function assignedNotices(organizationId: string, actorUserId: string, rows: readonly AssignedRow[]): CleaningAssignmentChange[] {
  const byUser = new Map<string, AssignedRow[]>();
  for (const row of rows) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
  return [...byUser].map(([userId, list]) => {
    const sorted = [...list].sort((a, b) => a.work_date.localeCompare(b.work_date));
    const workDate = sorted[0]!.work_date;
    const lastWorkDate = sorted[sorted.length - 1]!.work_date;
    return {
      organizationId,
      actorUserId,
      userId,
      kind: "assigned" as const,
      workDate,
      ...(lastWorkDate !== workDate ? { lastWorkDate } : {}),
      rooms: [...new Map(sorted.map((r) => [`${r.property_name}|${r.room_label}`, { propertyName: r.property_name, roomLabel: r.room_label }])).values()],
    };
  });
}

export async function notifyCleaningAssignmentChanged(
  service: Service,
  change: CleaningAssignmentChange,
  options: { now?: Date } = {},
): Promise<EnqueueResult | null> {
  const now = options.now ?? new Date();
  const { timezone } = await readOrgLocale(service, change.organizationId);
  if (change.workDate < zonedToday(timezone, now)) return null;
  const first = change.rooms[0] ?? null;
  const roomCancelled = change.kind === "room_cancelled";
  const catalog = roomCancelled && first ? await getOrgBuildingCatalog(change.organizationId) : null;
  return enqueueNotification(service, {
    organizationId: change.organizationId,
    eventKey: CLEANING_ASSIGNMENT_CHANGED_EVENT,
    actorUserId: change.actorUserId,
    // 예약 취소 = 당사자 + 배정 담당(카탈로그 규칙). 그 밖은 당사자 한 사람만.
    ...(roomCancelled ? { subjectUserIds: [change.userId] } : { recipientUserIds: [change.userId] }),
    // 당사자 알림은 건물 범위로 줄이지 않는다(배정된 사람이 자기 일을 놓치지 않게). 예약 취소만 배정 담당을 건물로 줄인다.
    buildingId: catalog && first ? (catalog.lookup(first.propertyName)?.id ?? null) : null,
    href: "/mobile/shift",
    sourceType: "cleaning_assignment",
    sourceId: change.userId,
    dedupeKey: cleaningAssignmentDedupeKey(change, change.dedupeStamp ?? now.getTime()),
    payload: {
      kind: change.kind,
      workDate: change.workDate,
      ...(change.lastWorkDate ? { lastWorkDate: change.lastWorkDate } : {}),
      buildingName: first?.propertyName ?? "",
      roomLabel: first?.roomLabel ?? "",
      roomCount: change.rooms.length,
    },
    now,
  });
}

const notifiable = (changes: readonly CleaningAssignmentChange[]) => changes.filter((c) => c.userId && c.userId !== c.actorUserId);

/** 액션이 쓰기 · 활동 기록을 마친 뒤 부른다 — 응답 다음에(`after`) 넣고, 실패해도 배정은 그대로(로그만). */
export function scheduleCleaningAssignmentChanged(changes: readonly CleaningAssignmentChange[]): void {
  const list = notifiable(changes);
  if (list.length === 0) return;
  scheduleNotificationSource("cleaning assignment changed", async () => {
    await notifyCleaningAssignmentChanges(getSupabaseServiceClient(), list);
    return null;
  });
}

/** 여러 사람 몫을 차례로 — 한 사람이 실패해도 나머지는 넣고, 실패 · 덜 넣음은 사람마다 로그(사람 id · 내용 없이). */
export async function notifyCleaningAssignmentChanges(
  service: Service,
  changes: readonly CleaningAssignmentChange[],
  options: { now?: Date } = {},
): Promise<{ results: (EnqueueResult | null)[]; failed: number }> {
  const results: (EnqueueResult | null)[] = [];
  let failed = 0;
  for (const change of changes) {
    try {
      const result = await notifyCleaningAssignmentChanged(service, change, options);
      results.push(result);
      const undelivered = describeUndelivered(result);
      if (undelivered) console.error("[notifications] cleaning assignment changed not delivered", { kind: change.kind, ...undelivered });
    } catch (error) {
      failed += 1;
      results.push(null);
      console.error("[notifications] cleaning assignment changed failed", {
        kind: change.kind,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }
  return { results, failed };
}

/**
 * 예약 줄 → 배정 방 키. 배정 화면이 방을 만드는 길(`getCleaningTargets` 의 정규 건물 · 방 → `loadAssignDayRooms` 의
 * `physicalKeyOf(정규 건물, 정규 방)`)과 같은 두 단계 — 배정 `room_key` 와 같은 모양이어야 찾는다.
 */
export function reservationRoomKey(propertyName: string, roomLabel: string): string {
  const canonicalProperty = getCanonicalPropertyName(propertyName);
  return physicalKeyOf(canonicalProperty, getCanonicalRoomLabel(canonicalProperty, roomLabel)).roomKey;
}

export type CleaningRoomCancelledInput = { organizationId: string; reservationId: string; actorUserId: string | null };

/**
 * 예약 취소 뒤 — 그 예약의 퇴실 날(회사 시간대 오늘 이후) 그 방에 배정된 사람이 있고, 그날 목록에서 방이 사라졌으면
 * (같은 날 다른 예약 · 수기 방으로 남아 있지 않으면) 배정된 사람마다 `room_cancelled`. 바꾼 사람(수기 취소) 본인은 뺀다.
 * 배정은 지우지 않는다(배정 화면이 「취소된 방」으로 보여 주고 사람이 뺀다) — 알림만.
 */
export async function notifyCleaningRoomCancelled(
  service: Service,
  input: CleaningRoomCancelledInput,
  options: { now?: Date } = {},
): Promise<{ notified: number; failed: number }> {
  const none = { notified: 0, failed: 0 };
  const reservation = await service
    .from("reservations")
    .select("status, property_name, room_label, check_out_date")
    .eq("organization_id", input.organizationId)
    .eq("id", input.reservationId)
    .maybeSingle();
  if (reservation.error) throw new Error(`reservation_read_failed:${reservation.error.code ?? "unknown"}`);
  const row = reservation.data;
  if (!row || row.status !== "cancelled" || !row.property_name || !row.room_label || !row.check_out_date) return none;
  const now = options.now ?? new Date();
  const { timezone } = await readOrgLocale(service, input.organizationId);
  if (row.check_out_date < zonedToday(timezone, now)) return none;
  const roomKey = reservationRoomKey(row.property_name, row.room_label);
  const assignments = await service
    .from("cleaning_assignments")
    .select("user_id, property_name, room_label")
    .eq("organization_id", input.organizationId)
    .eq("work_date", row.check_out_date)
    .eq("room_key", roomKey);
  if (assignments.error) throw new Error(`cleaning_assignments_read_failed:${assignments.error.code ?? "unknown"}`);
  if ((assignments.data ?? []).length === 0) return none;
  const listed = await loadAssignDayRooms(service, input.organizationId, row.check_out_date, null);
  if (listed.some((room) => room.roomKey === roomKey)) return none;
  const changes = notifiable(
    (assignments.data ?? []).map((a) => ({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      userId: a.user_id,
      kind: "room_cancelled" as const,
      workDate: row.check_out_date!,
      rooms: [{ propertyName: a.property_name, roomLabel: a.room_label }],
      dedupeStamp: input.reservationId,
    })),
  );
  if (changes.length === 0) return none;
  const { failed } = await notifyCleaningAssignmentChanges(service, changes, { now });
  return { notified: changes.length, failed };
}

/** 예약 취소 저장 뒤(웹훅 · 수기 취소) 응답 다음에 — 실패해도 취소 · 웹훅 응답은 그대로(로그만). */
export function scheduleCleaningRoomCancelled(input: CleaningRoomCancelledInput): void {
  scheduleNotificationSource("cleaning room cancelled", async () => {
    await notifyCleaningRoomCancelled(getSupabaseServiceClient(), input);
    return null;
  });
}

export type CleaningOverdueTarget = { userId: string; rooms: CleaningRoomRef[] };

/**
 * 안 끝난 배정 방 → 사람별 묶음. 방이 「끝남」 · 처리 끝 · 미룸이면 뺀다. 2인 방에서 내 몫을 끝냈으면(완료 세션) 나는 빠진다.
 * 그날 목록에 없는 방(예약 취소 등)은 뺀다.
 */
export function overdueTargets(
  rooms: readonly { roomKey: string; propertyName: string; roomLabel: string; status: string; resolvedHold: boolean; deferredUntil: string | null }[],
  assignments: readonly { user_id: string; room_key: string }[],
  completed: readonly { staff_user_id: string; room_key: string | null }[],
): CleaningOverdueTarget[] {
  const open = new Map(
    rooms.filter((r) => r.status !== "done" && !r.resolvedHold && !r.deferredUntil).map((r) => [r.roomKey, r] as const),
  );
  const finished = new Set(completed.filter((s) => s.room_key).map((s) => `${s.staff_user_id}|${s.room_key}`));
  const byUser = new Map<string, CleaningRoomRef[]>();
  for (const a of assignments) {
    const room = open.get(a.room_key);
    if (!room || finished.has(`${a.user_id}|${a.room_key}`)) continue;
    const list = byUser.get(a.user_id) ?? [];
    list.push({ propertyName: room.propertyName, roomLabel: room.roomLabel });
    byUser.set(a.user_id, list);
  }
  return [...byUser].map(([userId, list]) => ({ userId, rooms: list }));
}

export async function runCleaningOverdueCheck(
  service: Service,
  input: { organizationId: string; dayKey: string; contextCache?: RecipientContextCache; now?: Date },
): Promise<EnqueueResult[]> {
  const assignments = await service
    .from("cleaning_assignments")
    .select("user_id, room_key")
    .eq("organization_id", input.organizationId)
    .eq("work_date", input.dayKey);
  if (assignments.error) throw new Error(`cleaning_assignments_read_failed:${assignments.error.code ?? "unknown"}`);
  // 그날 배정이 없는 회사(빈 회사 포함)는 방 목록을 읽지 않는다.
  if ((assignments.data ?? []).length === 0) return [];

  const [rooms, completed] = await Promise.all([
    loadAssignDayRooms(service, input.organizationId, input.dayKey, null),
    service
      .from("cleaning_sessions")
      .select("staff_user_id, room_key")
      .eq("organization_id", input.organizationId)
      .eq("cleaning_date", input.dayKey)
      .eq("status", "completed"),
  ]);
  if (completed.error) throw new Error(`cleaning_sessions_read_failed:${completed.error.code ?? "unknown"}`);

  const results: EnqueueResult[] = [];
  for (const target of overdueTargets(rooms, assignments.data ?? [], completed.data ?? [])) {
    const first = target.rooms[0]!;
    results.push(
      await enqueueNotification(
        service,
        {
          organizationId: input.organizationId,
          eventKey: CLEANING_OVERDUE_EVENT,
          subjectUserIds: [target.userId],
          href: "/mobile/cleaning",
          sourceType: "cleaning_assignment",
          sourceId: target.userId,
          dedupeKey: `cleaning_overdue:${input.dayKey}:${target.userId}`,
          payload: {
            dayKey: input.dayKey,
            roomCount: target.rooms.length,
            buildingName: first.propertyName,
            roomLabel: first.roomLabel,
          },
          now: input.now,
        },
        { contextCache: input.contextCache },
      ),
    );
  }
  return results;
}
