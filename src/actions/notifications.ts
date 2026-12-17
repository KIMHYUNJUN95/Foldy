"use server";

// 알림 읽음 · 지우기 — 모바일 알림 화면(`/mobile/notifications`)과 대시보드 알림 화면(`/admin/notifications`)이 함께 쓴다
// (N2.5, 2026-12-11 — 예전 `src/app/mobile/notifications/actions.ts` 를 여기로 옮겼다). 가드는 redirect 하지 않고
// `unauthorized` 를 돌려준다(공유 액션 규칙). 껍데기만 — 쿠키 세션 · 쿠키 Supabase 클라이언트를 `src/lib/notifications/inbox-core.ts`
// (범위 · 검사 · 쿼리, 문서 23 §6-1)에 넘기고, 바뀐 게 있으면 화면을 다시 그린다.

import { revalidatePath } from "next/cache";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import type { FollowTarget } from "@/lib/notifications/catalog";
import {
  deleteNotificationsForSession,
  getNotificationBadgeForSession,
  getNotificationFollowIdForSession,
  getNotificationIncidentForSession,
  loadOlderNotificationsForSession,
  markAllNotificationsReadForSession,
  markAllNotificationsReadWithUndoForSession,
  markNotificationAsReadForSession,
  markNotificationsAsReadForSession,
  markNotificationsAsUnreadForSession,
  type InboxOutcome,
} from "@/lib/notifications/inbox-core";
import type { NotificationCursor } from "@/lib/notifications/queries";
import { getCurrentAppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

function revalidated<O extends InboxOutcome<unknown>>(outcome: O): O["result"] {
  if (outcome.changed) {
    revalidatePath("/mobile/notifications");
    revalidatePath("/admin/notifications");
  }
  return outcome.result;
}

/** 모바일 알림함 「더 보기」 — 커서보다 오래된 한 쪽(내 알림 · 세션 회사만). 읽기만 — 다시 그리지 않는다. */
export async function loadOlderNotifications(cursor: NotificationCursor) {
  return loadOlderNotificationsForSession(await getCurrentAppSession(), getSupabaseServerClient, cursor, notificationBuildingsFor);
}

export async function markNotificationAsRead(notificationId: string) {
  return revalidated(await markNotificationAsReadForSession(await getCurrentAppSession(), getSupabaseServerClient, notificationId));
}

/** 밀어서 「읽음」 · 묶음 줄 · 대시보드 줄 누르기 — 여러 건을 한 번에. 내 알림만. */
export async function markNotificationsAsRead(ids: string[]) {
  return revalidated(await markNotificationsAsReadForSession(await getCurrentAppSession(), getSupabaseServerClient, ids));
}

/** 「실행 취소」 — 방금 읽음으로 바꾼 알림을 다시 안 읽음으로(최대 `MARK_ALL_UNDO_LIMIT`). */
export async function markNotificationsAsUnread(ids: string[]) {
  return revalidated(await markNotificationsAsUnreadForSession(await getCurrentAppSession(), getSupabaseServerClient, ids));
}

export async function deleteNotifications(rawIds: string[]) {
  return revalidated(await deleteNotificationsForSession(await getCurrentAppSession(), getSupabaseServerClient, rawIds));
}

export async function markAllNotificationsRead() {
  return revalidated(await markAllNotificationsReadForSession(await getCurrentAppSession(), getSupabaseServerClient));
}

/** 대시보드 알림 화면 「모두 읽음」 — 읽음이 된 id 를 돌려준다(「실행 취소」는 이 id 만 되돌린다). */
export async function markAllNotificationsReadWithUndo() {
  return revalidated(await markAllNotificationsReadWithUndoForSession(await getCurrentAppSession(), getSupabaseServerClient));
}

/** 급한 알림 사건 하나의 지금 상태(N4) — 시트 · 대시보드 줄 · PC 토스트가 맡기 뒤 · 열려 있는 동안 다시 읽는다. */
export async function getNotificationIncident(incidentId: string) {
  return getNotificationIncidentForSession(await getCurrentAppSession(), incidentId);
}

/** N4 「따라가기」 되돌리기용 — 방금 따라가기 한 줄의 id. `followNotificationTarget` 은 id 를 돌려주지 않는다. */
export async function getNotificationFollowId(input: { targetType: FollowTarget; targetId: string }) {
  return getNotificationFollowIdForSession(await getCurrentAppSession(), input);
}

/** B1 앱 아이콘 숫자 — 안 읽은 수 + 내 「앱 아이콘 숫자」 켬 여부(읽음 · 지우기 · 실시간 갱신 뒤 화면이 setAppBadge 에 쓴다). */
export async function getNotificationBadge() {
  return getNotificationBadgeForSession(await getCurrentAppSession(), getSupabaseServerClient);
}
