import "server-only";

/**
 * 알림함(읽음 · 안 읽음 · 지우기 · 사건 상태 · 따라가기 id) 서버 함수(core) — 세션 객체 + DB 클라이언트를 받는 순수 함수(문서 23 §6-1).
 * 웹은 `src/actions/notifications.ts` 껍데기가 쿠키 세션 · 쿠키 Supabase 클라이언트를 넘기고, 나중의 앱 API 는 Bearer 세션 · 그 토큰의
 * 클라이언트를 넘긴다. 모든 쿼리는 받는 사람 = 나 · 회사 = 세션 회사(`notificationScopeForSession`, RLS 도 같은 조건).
 * 목록 · 안 읽은 수는 `listNotificationsForUser` · `countUnreadNotifications`(queries.ts)에 같은 범위를 넘기면 된다.
 *
 * 돌려주는 `changed` = 화면 캐시를 다시 그려야 하는지(웹 껍데기의 revalidate 판정용). `result` 가 바깥에 보이는 값.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { FollowTarget } from "@/lib/notifications/catalog";
import { loadFollowId } from "@/lib/notifications/follow-views";
import { loadIncidentSnapshots } from "@/lib/notifications/incident-state";
import {
  deleteNotifications as deleteNotificationsInDb,
  markAllNotificationsRead as markAllNotificationsReadInOrg,
  markAllNotificationsReadReturningIds,
  markNotificationRead,
  markNotificationsReadByIds,
  markNotificationsUnreadInChunks,
  MARK_ALL_UNDO_LIMIT,
} from "@/lib/notifications/queries";
import { notificationScopeForSession } from "@/lib/notifications/session-gate";
import type { AppSession } from "@/lib/session";
import type { Database } from "@/types/database";

type Db = SupabaseClient<Database>;
export type InboxOutcome<R> = { result: R; changed: boolean };

const FOLLOW_TARGETS: readonly FollowTarget[] = ["person", "building", "reservation", "maintenance"];
const UNAUTHORIZED = { ok: false as const, error: "unauthorized" };

function same<R>(result: R): InboxOutcome<R> {
  return { result, changed: false };
}

/** 클라이언트가 보낸 id 목록 — 문자열 · 중복 제거 · 한 번에 `cap`건까지(기본 200). */
function sanitizeIds(ids: unknown, cap = 200): string[] {
  if (!Array.isArray(ids)) return [];
  return Array.from(new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))).slice(0, cap);
}

export async function markNotificationAsReadForSession(session: AppSession | null, db: () => Promise<Db>, notificationId: string) {
  const scope = notificationScopeForSession(session);
  if (!scope) return same(UNAUTHORIZED);
  if (typeof notificationId !== "string" || !notificationId) return same({ ok: false as const, error: "invalid" });
  const updated = await markNotificationRead(await db(), notificationId, scope);
  return { result: { ok: updated as boolean }, changed: true };
}

/** 밀어서 「읽음」 · 묶음 줄 · 대시보드 줄 누르기 — 여러 건을 한 번에. 내 알림만. */
export async function markNotificationsAsReadForSession(session: AppSession | null, db: () => Promise<Db>, ids: string[]) {
  const scope = notificationScopeForSession(session);
  if (!scope) return same(UNAUTHORIZED);
  const clean = sanitizeIds(ids);
  if (!clean.length) return same({ ok: true as const });
  const ok = await markNotificationsReadByIds(await db(), clean, scope);
  if (!ok) return same({ ok: false as const, error: "save_failed" });
  return { result: { ok: true as const }, changed: true };
}

/**
 * 「실행 취소」 — 방금 읽음으로 바꾼 알림을 다시 안 읽음으로. 내 알림만, read_at 칸만.
 * 「모두 읽음」이 돌려준 id 수(최대 `MARK_ALL_UNDO_LIMIT`)까지 받아 200건씩 나눠 되돌린다 — 토스트 숫자 = 되돌린 수.
 */
export async function markNotificationsAsUnreadForSession(session: AppSession | null, db: () => Promise<Db>, ids: string[]) {
  const scope = notificationScopeForSession(session);
  if (!scope) return same(UNAUTHORIZED);
  const clean = sanitizeIds(ids, MARK_ALL_UNDO_LIMIT);
  if (!clean.length) return same({ ok: true as const });
  const ok = await markNotificationsUnreadInChunks(await db(), clean, scope);
  if (!ok) return same({ ok: false as const, error: "save_failed" });
  return { result: { ok: true as const }, changed: true };
}

export async function deleteNotificationsForSession(session: AppSession | null, db: () => Promise<Db>, rawIds: string[]) {
  const scope = notificationScopeForSession(session);
  if (!scope) return same(UNAUTHORIZED);
  const ids = sanitizeIds(rawIds);
  if (!ids.length) return same({ ok: true as const });
  const ok = await deleteNotificationsInDb(await db(), ids, scope);
  if (!ok) return same({ ok: false as const, error: "delete_failed" });
  return { result: { ok: true as const }, changed: true };
}

export async function markAllNotificationsReadForSession(session: AppSession | null, db: () => Promise<Db>) {
  const scope = notificationScopeForSession(session);
  if (!scope) return same(UNAUTHORIZED);
  const updated = await markAllNotificationsReadInOrg(await db(), scope);
  if (!updated) return same({ ok: false as const, error: "save_failed" });
  return { result: { ok: true as const }, changed: true };
}

/**
 * 「모두 읽음」 — 읽음이 된 id 를 돌려준다. 「실행 취소」는 이 id 만 되돌린다
 * (그 사이 다른 곳에서 읽은 알림까지 안 읽음으로 바꾸지 않게).
 */
export async function markAllNotificationsReadWithUndoForSession(session: AppSession | null, db: () => Promise<Db>) {
  const scope = notificationScopeForSession(session);
  if (!scope) return same(UNAUTHORIZED);
  const ids = await markAllNotificationsReadReturningIds(await db(), scope);
  if (ids === null) return same({ ok: false as const, error: "save_failed" });
  return { result: { ok: true as const, ids }, changed: true };
}

/** 급한 알림 사건 하나의 지금 상태(N4) — 내가 받은 사건만(`loadIncidentSnapshots` 가 받는 사람 = 나로 거른다). 없거나 못 읽으면 `snapshot: null`. */
export async function getNotificationIncidentForSession(session: AppSession | null, incidentId: string) {
  const scope = notificationScopeForSession(session);
  if (!scope) return UNAUTHORIZED;
  if (typeof incidentId !== "string" || !incidentId) return { ok: false as const, error: "invalid" };
  const snapshots = await loadIncidentSnapshots({
    organizationId: scope.organizationId,
    userId: scope.userId,
    incidentIds: [incidentId],
  });
  return { ok: true as const, snapshot: snapshots[incidentId] ?? null };
}

/** N4 「따라가기」 되돌리기용 — 방금 따라가기 한 줄의 id(내 것 · 세션 회사 것만). */
export async function getNotificationFollowIdForSession(
  session: AppSession | null,
  input: { targetType: FollowTarget; targetId: string },
) {
  const scope = notificationScopeForSession(session);
  if (!scope) return UNAUTHORIZED;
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
