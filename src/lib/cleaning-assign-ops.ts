import "server-only";

import { cancelledUserIds, changed, ensureApplication, isEditableDate, isFieldMember, isUuid, type AssignFail, type AssignOk } from "@/actions/cleaning-assign-guards";
import { cleaningPersonNames, logCleaningActivity } from "@/lib/cleaning-activity";
import { canAddPerson, canRemovePerson, ghostAssignRoom, personHasRoomRecord } from "@/lib/cleaning-assign/room-rules";
import { loadAssignDayRooms, loadDaySessionRows } from "@/lib/cleaning-assign/rooms";
import { scheduleCleaningAssignmentChanged } from "@/lib/notifications/sources/cleaning";
import { buildSessionRoomLabel } from "@/lib/room-label-normalization";
import type { AppSession } from "@/lib/session";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 방 하나에 사람 넣기 · 빼기의 **본체** — 웹 액션(`src/actions/cleaning-assign-room.ts` · PC 배정 화면과 모바일 청소 현황판)과
 * 앱 API(`/api/app/v1/cleaning/board/assign` · `unassign`)가 같은 함수를 부른다(docs/planning/23a §7-27).
 *
 * **서버 액션 파일이 아니다**(`"use server"` 없음). 누가 하는지(`session`)와 DB 클라이언트를 인자로 받는다 — 쿠키를 읽지 않는다.
 * 부르는 쪽이 먼저 `cleaning.assign` 권한을 확인한다(웹 `assigner()` · 앱 API `allowBoard`). 쓰기는 service-role 클라이언트로 하고,
 * 회사는 늘 `session.organization.id` 다(입력으로 받지 않는다). 읽기 함수가 던지면 부르는 쪽이 받는다(웹은 `guardAssignAction`).
 * docs/product/37-cleaning-shift-assignment.md 「4-2-f」 · 07-cleaning-workflow.md 「모바일 청소 현황판」
 */

export type AssignActor = AppSession;
export type AssignClient = ReturnType<typeof getSupabaseServiceClient>;
export type AssignRoomInput = { date: string; roomKey: string; userId: string };

/** 방에 사람 넣기 — 대기 방에만. 같은 사람을 두 번 넣으면 DB 유일 제약이 막고 `conflict`. */
export async function assignToRoomCore(session: AssignActor, supabase: AssignClient, input: AssignRoomInput): Promise<AssignOk | AssignFail> {
  if (!isEditableDate(input.date) || !isUuid(input.userId) || typeof input.roomKey !== "string") return { ok: false, reason: "invalid" };
  const organizationId = session.organization.id;
  const [rooms, member, cancelled] = await Promise.all([
    loadAssignDayRooms(supabase, organizationId, input.date, session.user.id),
    isFieldMember(organizationId, input.userId),
    cancelledUserIds(organizationId, input.date, [input.userId]),
  ]);
  const room = rooms.find((item) => item.roomKey === input.roomKey);
  // 대기 방에만 넣는다(문서 45 A1~A6) — 청소 중 · 끝난 방, 미룸 · 처리 끝(되돌린 뒤에), 예약 취소된 방(목록에 없음)은 받지 않는다.
  if (!member) return { ok: false, reason: "invalid" };
  // 화면을 그린 뒤 방이 바뀐 경우 — 입력이 틀린 게 아니다(`stale`, 새로 읽고 안내).
  if (!room || !canAddPerson(room)) return { ok: false, reason: "stale" };
  if (cancelled === null) return { ok: false, reason: "error" };
  if (cancelled.has(input.userId)) return { ok: false, reason: "cancelled" };
  const result = await supabase.from("cleaning_assignments").insert({
    created_by: session.user.id,
    organization_id: organizationId,
    property_name: room.propertyName,
    room_key: room.roomKey,
    room_label: room.roomLabel,
    user_id: input.userId,
    work_date: input.date,
  });
  if (result.error) {
    if (result.error.code === "23505") return { ok: false, reason: "conflict" };
    console.error("[cleaning-assign] assign failed", { code: result.error.code });
    return { ok: false, reason: "error" };
  }
  if (!(await ensureApplication(organizationId, input.userId, input.date, session.user.id))) {
    // 신청 줄 없는 배정을 남기지 않는다.
    const undone = await supabase.from("cleaning_assignments").delete().eq("organization_id", organizationId).eq("work_date", input.date).eq("room_key", room.roomKey).eq("user_id", input.userId);
    if (undone.error) console.error("[cleaning-assign] assign rollback failed", { code: undone.error.code });
    return { ok: false, reason: "error" };
  }
  const names = await cleaningPersonNames(session.organization.id, [input.userId]);
  await logCleaningActivity(session, "cleaning_assign.assign", {
    targetType: "cleaning_room",
    targetLabel: room.sessionRoomLabel,
    changes: [{ field: "assignee", before: null, after: names.get(input.userId) ?? null }],
    metadata: { room: room.sessionRoomLabel, date: input.date, user_id: input.userId },
  });
  scheduleCleaningAssignmentChanged([
    {
      organizationId,
      actorUserId: session.user.id,
      userId: input.userId,
      kind: "assigned",
      workDate: input.date,
      rooms: [{ propertyName: room.propertyName, roomLabel: room.roomLabel }],
    },
  ]);
  await changed(session.organization.id);
  return { ok: true };
}

/** 방에서 사람 빼기 — 기록이 있는 사람은 빠지지 않는다(`has_record`). 배정 줄이 없으면 `conflict`. */
export async function unassignFromRoomCore(session: AssignActor, supabase: AssignClient, input: AssignRoomInput): Promise<AssignOk | AssignFail> {
  if (!isEditableDate(input.date) || !isUuid(input.userId) || typeof input.roomKey !== "string") return { ok: false, reason: "invalid" };
  const organizationId = session.organization.id;
  // 기록이 있는 사람은 그 방에서 빠지지 않는다(문서 45 표 2). 예약 취소된 방은 목록에 없다 — 배정 줄로 같은 판단을 한다(A6).
  const [rooms, assignment, sessions] = await Promise.all([
    loadAssignDayRooms(supabase, organizationId, input.date, session.user.id),
    supabase.from("cleaning_assignments").select("room_key, property_name, room_label").eq("organization_id", organizationId).eq("work_date", input.date).eq("room_key", input.roomKey).eq("user_id", input.userId).maybeSingle(),
    loadDaySessionRows(supabase, organizationId, input.date, input.userId),
  ]);
  if (assignment.error) return { ok: false, reason: "error" };
  if (!assignment.data) return { ok: false, reason: "conflict" };
  const listed = rooms.find((item) => item.roomKey === input.roomKey);
  const room = listed ?? { ...ghostAssignRoom({ propertyName: assignment.data.property_name, roomKey: assignment.data.room_key, roomLabel: assignment.data.room_label }), cancelled: true };
  if (personHasRoomRecord(sessions, room, input.userId)) return { ok: false, reason: "has_record" };
  if (!canRemovePerson(room, false)) return { ok: false, reason: "stale" };
  const result = await supabase
    .from("cleaning_assignments")
    .delete()
    .eq("organization_id", organizationId)
    .eq("work_date", input.date)
    .eq("room_key", input.roomKey)
    .eq("user_id", input.userId)
    .select("id");
  if (result.error) {
    console.error("[cleaning-assign] unassign failed", { code: result.error.code });
    return { ok: false, reason: "error" };
  }
  if ((result.data ?? []).length === 0) return { ok: false, reason: "conflict" };
  const placeLabel = buildSessionRoomLabel(assignment.data.property_name, assignment.data.room_label);
  const names = await cleaningPersonNames(session.organization.id, [input.userId]);
  await logCleaningActivity(session, "cleaning_assign.unassign", {
    targetType: "cleaning_room",
    targetLabel: placeLabel,
    changes: [{ field: "assignee", before: names.get(input.userId) ?? null, after: null }],
    metadata: { room: placeLabel, date: input.date, user_id: input.userId },
  });
  scheduleCleaningAssignmentChanged([
    {
      organizationId,
      actorUserId: session.user.id,
      userId: input.userId,
      kind: "unassigned",
      workDate: input.date,
      rooms: [{ propertyName: assignment.data.property_name, roomLabel: assignment.data.room_label }],
    },
  ]);
  await changed(session.organization.id);
  return { ok: true };
}
