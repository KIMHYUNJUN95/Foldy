"use server";

// 알림 읽음 · 지우기 — 모바일 알림 화면(`/mobile/notifications`)과 대시보드 알림 화면(`/admin/notifications`)이 함께 쓴다
// (N2.5, 2026-12-11 — 예전 `src/app/mobile/notifications/actions.ts` 를 여기로 옮겼다). 가드는 redirect 하지 않고
// `unauthorized` 를 돌려준다(공유 액션 규칙). 모든 쿼리는 받는 사람 = 나 · 회사 = 세션 회사로 다시 건다(RLS 도 같은 조건).

import { revalidatePath } from "next/cache";
import { hiddenNotificationSourceTypes } from "@/config/features";
import {
  deleteNotifications as deleteNotificationsInDb,
  markAllNotificationsRead as markAllNotificationsReadInOrg,
  markAllNotificationsReadReturningIds,
  markNotificationRead,
  markNotificationsReadByIds,
  markNotificationsUnreadInChunks,
  MARK_ALL_UNDO_LIMIT,
  type NotificationScope,
} from "@/lib/notifications/queries";
import { loadIncidentSnapshots } from "@/lib/notifications/incident-state";
import { loadFollowId } from "@/lib/notifications/follow-views";
import type { FollowTarget } from "@/lib/notifications/catalog";

const FOLLOW_TARGETS: readonly FollowTarget[] = ["person", "building", "reservation", "maintenance"];
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

async function getNotificationScope(): Promise<NotificationScope | null> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return null;
  return {
    userId: session.user.id,
    organizationId: session.organization.id,
    excludeSourceTypes: hiddenNotificationSourceTypes(session),
  };
}

function revalidateNotificationScreens() {
  revalidatePath("/mobile/notifications");
  revalidatePath("/admin/notifications");
}

/** 클라이언트가 보낸 id 목록 — 문자열 · 중복 제거 · 한 번에 `cap`건까지(기본 200). */
function sanitizeIds(ids: unknown, cap = 200): string[] {
  if (!Array.isArray(ids)) return [];
  return Array.from(new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))).slice(0, cap);
}

export async function markNotificationAsRead(notificationId: string) {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };
  if (typeof notificationId !== "string" || !notificationId) return { ok: false as const, error: "invalid" };

  const supabase = await getSupabaseServerClient();
  const updated = await markNotificationRead(supabase, notificationId, scope);
  revalidateNotificationScreens();

  return { ok: updated as boolean };
}

/** 밀어서 「읽음」 · 묶음 줄 · 대시보드 줄 누르기 — 여러 건을 한 번에. 내 알림만. */
export async function markNotificationsAsRead(ids: string[]) {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };
  const clean = sanitizeIds(ids);
  if (!clean.length) return { ok: true as const };

  const supabase = await getSupabaseServerClient();
  const ok = await markNotificationsReadByIds(supabase, clean, scope);
  if (!ok) return { ok: false as const, error: "save_failed" };

  revalidateNotificationScreens();
  return { ok: true as const };
}

/**
 * 「실행 취소」 — 방금 읽음으로 바꾼 알림을 다시 안 읽음으로. 내 알림만, read_at 칸만.
 * 「모두 읽음」이 돌려준 id 수(최대 `MARK_ALL_UNDO_LIMIT`)까지 받아 200건씩 나눠 되돌린다 — 토스트 숫자 = 되돌린 수.
 */
export async function markNotificationsAsUnread(ids: string[]) {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };
  const clean = sanitizeIds(ids, MARK_ALL_UNDO_LIMIT);
  if (!clean.length) return { ok: true as const };

  const supabase = await getSupabaseServerClient();
  const ok = await markNotificationsUnreadInChunks(supabase, clean, scope);
  if (!ok) return { ok: false as const, error: "save_failed" };

  revalidateNotificationScreens();
  return { ok: true as const };
}

export async function deleteNotifications(rawIds: string[]) {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };
  const ids = sanitizeIds(rawIds);
  if (!ids.length) return { ok: true as const };

  const supabase = await getSupabaseServerClient();
  const ok = await deleteNotificationsInDb(supabase, ids, scope);
  if (!ok) return { ok: false as const, error: "delete_failed" };

  revalidateNotificationScreens();
  return { ok: true as const };
}

export async function markAllNotificationsRead() {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };

  const supabase = await getSupabaseServerClient();
  const updated = await markAllNotificationsReadInOrg(supabase, scope);
  if (!updated) return { ok: false as const, error: "save_failed" };

  revalidateNotificationScreens();
  return { ok: true as const };
}

/**
 * 대시보드 알림 화면 「모두 읽음」 — 읽음이 된 id 를 돌려준다. 「실행 취소」는 이 id 만 되돌린다
 * (그 사이 다른 곳에서 읽은 알림까지 안 읽음으로 바꾸지 않게).
 */
export async function markAllNotificationsReadWithUndo() {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };

  const supabase = await getSupabaseServerClient();
  const ids = await markAllNotificationsReadReturningIds(supabase, scope);
  if (ids === null) return { ok: false as const, error: "save_failed" };

  revalidateNotificationScreens();
  return { ok: true as const, ids };
}

/**
 * 급한 알림 사건 하나의 지금 상태(N4) — 시트 · 대시보드 줄 · PC 토스트가 맡기 뒤 · 열려 있는 동안 다시 읽는다.
 * 내가 받은 사건만(`loadIncidentSnapshots` 가 받는 사람 = 나로 거른다). 없거나 못 읽으면 `snapshot: null`.
 */
export async function getNotificationIncident(incidentId: string) {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };
  if (typeof incidentId !== "string" || !incidentId) return { ok: false as const, error: "invalid" };
  const snapshots = await loadIncidentSnapshots({
    organizationId: scope.organizationId,
    userId: scope.userId,
    incidentIds: [incidentId],
  });
  return { ok: true as const, snapshot: snapshots[incidentId] ?? null };
}

/**
 * N4 「따라가기」 되돌리기용 — 방금 따라가기 한 줄의 id(내 것 · 세션 회사 것만). `followNotificationTarget` 은 id 를 돌려주지 않는다.
 */
export async function getNotificationFollowId(input: { targetType: FollowTarget; targetId: string }) {
  const scope = await getNotificationScope();
  if (!scope) return { ok: false as const, error: "unauthorized" };
  if (!FOLLOW_TARGETS.includes(input?.targetType) || typeof input.targetId !== "string" || !input.targetId) {
    return { ok: false as const, error: "invalid" };
  }
  const id = await loadFollowId({
    organizationId: scope.organizationId,
    userId: scope.userId,
    targetType: input.targetType,
    targetId: input.targetId.trim(),
  });
  return { ok: true as const, id };
}
