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

import type { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { isMissingColumnError } from "@/lib/notifications/b1-schema-fallback";
import { buildNotificationViews, loadNotificationActorNames } from "@/lib/notifications/brief";
import type { FollowTarget } from "@/lib/notifications/catalog";
import { loadFollowId } from "@/lib/notifications/follow-views";
import { incidentIdsOf, loadIncidentSnapshots } from "@/lib/notifications/incident-state";
import {
  deleteNotificationsInChunks,
  listNotificationsPage,
  parseNotificationCursor,
  type NotificationCursor,
  markAllNotificationsRead as markAllNotificationsReadInOrg,
  markAllNotificationsReadReturningIds,
  markNotificationRead,
  markNotificationsReadInChunks,
  markNotificationsUnreadInChunks,
  MARK_ALL_UNDO_LIMIT,
  countUnreadNotifications,
} from "@/lib/notifications/queries";
import type { InboxPage } from "@/lib/notifications/inbox-pages";
import { notificationScopeForSession } from "@/lib/notifications/session-gate";
import { getOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import type { Database } from "@/types/database";

type Db = SupabaseClient<Database>;
export type InboxOutcome<R> = { result: R; changed: boolean };

const FOLLOW_TARGETS: readonly FollowTarget[] = ["person", "building", "reservation", "maintenance"];
const UNAUTHORIZED = { ok: false as const, error: "unauthorized" };

function same<R>(result: R): InboxOutcome<R> {
  return { result, changed: false };
}

/** 클라이언트가 보낸 id 목록 — 문자열 · 중복 제거 · 한 번에 `cap`건까지. */
function sanitizeIds(ids: unknown, cap: number): string[] {
  if (!Array.isArray(ids)) return [];
  return Array.from(new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))).slice(0, cap);
}

/**
 * 모바일 알림함 「더 보기」 — 커서보다 오래된 한 쪽. 첫 쪽(`/mobile/notifications`)과 같은 범위 · 같은 줄 만들기
 * (회사 시간대 · 건물 이름 · 보낸 사람 · 사건 상태)를 쓴다. 읽기만 하므로 화면 캐시는 건드리지 않는다.
 */
export async function loadOlderNotificationsForSession(
  session: AppSession | null,
  db: () => Promise<Db>,
  rawCursor: unknown,
  /** 건물 이름 읽기 — 목록 캐시가 `next/cache` 를 쓰므로 core 가 직접 부르지 않고 호출부가 넘긴다. */
  loadBuildings: typeof notificationBuildingsFor,
): Promise<({ ok: true } & InboxPage) | { ok: false; error: "unauthorized" | "invalid" | "failed" }> {
  const scope = notificationScopeForSession(session);
  if (!session || !scope) return { ok: false, error: "unauthorized" };
  const before: NotificationCursor | null = parseNotificationCursor(rawCursor);
  if (!before) return { ok: false, error: "invalid" };
  const locale = session.user.preferredLanguage;
  try {
    const client = await db();
    const [feed, buildings, orgLocale] = await Promise.all([
      listNotificationsPage(client, scope, { before }).then(async (page) => {
        const [actorNames, incidents] = await Promise.all([
          loadNotificationActorNames(client, page.items),
          loadIncidentSnapshots({
            organizationId: scope.organizationId,
            userId: scope.userId,
            incidentIds: incidentIdsOf(page.items),
          }),
        ]);
        return { ...page, actorNames, incidents };
      }),
      loadBuildings(scope.organizationId, locale),
      getOrgLocale(scope.organizationId),
    ]);
    if (feed.schemaUnavailable) return { ok: false, error: "failed" };
    const { views } = buildNotificationViews(feed.items, {
      locale,
      timeZone: orgLocale.timezone,
      actorNames: feed.actorNames,
      buildings,
      checkin: { surface: "mobile", canViewCheckin: session.capabilities.includes("checkin.view") },
    });
    return { ok: true, items: views, incidents: feed.incidents, nextCursor: feed.nextCursor };
  } catch (error) {
    console.error("[notifications] load older failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "failed" };
  }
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
  const clean = sanitizeIds(ids, MARK_ALL_UNDO_LIMIT);
  if (!clean.length) return same({ ok: true as const });
  const ok = await markNotificationsReadInChunks(await db(), clean, scope);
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
  const ids = sanitizeIds(rawIds, MARK_ALL_UNDO_LIMIT);
  if (!ids.length) return same({ ok: true as const });
  const ok = await deleteNotificationsInChunks(await db(), ids, scope);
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

/**
 * B1 앱 아이콘 숫자(24b §1-4 · B-6) — 종 배지와 같은 범위의 안 읽은 수 + 내 「앱 아이콘 숫자」 켬 여부.
 * 화면은 읽음 · 지우기 · 실시간 갱신 뒤 이 값으로 `navigator.setAppBadge` / `clearAppBadge`(badgeOn false 면 지움)를 부른다.
 * 웹 푸시는 배지만 바꾸는 조용한 푸시가 없어 **닫힌 다른 기기**는 다음 푸시 · 앱 열 때 맞춰진다.
 */
export async function getNotificationBadgeForSession(session: AppSession | null, db: () => Promise<Db>) {
  const scope = notificationScopeForSession(session);
  if (!scope) return UNAUTHORIZED;
  const client = await db();
  const [unread, pref] = await Promise.all([
    countUnreadNotifications(client, scope).catch(() => null),
    client
      .from("notification_preferences")
      .select("badge_count, tab_badge, desktop_sound")
      .eq("organization_id", scope.organizationId)
      .eq("user_id", scope.userId)
      .eq("event_key", "*")
      .maybeSingle(),
  ]);
  // 못 읽으면 실패로 — 화면 · SW 는 배지를 건드리지 않는다(틀린 숫자로 지우거나 붙이지 않게). B1 칸이 아직 없으면(마이그레이션 전) 켬으로.
  if (unread === null || (pref.error && !isMissingColumnError(pref.error))) return { ok: false as const, error: "failed" };
  // B1 화면: 대시보드 탭 제목 「(3) Foldy」 켬(null = 켬) · 열린 탭 소리(null = 급한 것만) — 탭 배지 훅이 같이 쓴다.
  const row = pref.error ? null : pref.data;
  const desktopSound = row?.desktop_sound === "off" || row?.desktop_sound === "immediate" ? row.desktop_sound : ("urgent" as const);
  return {
    ok: true as const,
    badge: unread,
    badgeOn: row ? row.badge_count !== "off" : true,
    tabBadge: row?.tab_badge !== false,
    desktopSound,
  };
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
