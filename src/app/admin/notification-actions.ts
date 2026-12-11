"use server";

import type { PushRowCopy } from "@/components/notifications/push-subscribe-row";
import { getDictionary } from "@/lib/i18n";
import { hiddenNotificationSourceTypes } from "@/config/features";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  countUnreadNotifications,
  listNotificationsForUser,
  markAllNotificationsRead,
} from "@/lib/notifications/queries";
import { buildNotificationViews, loadNotificationActorNames } from "@/lib/notifications/brief";
import type { NotificationView } from "@/lib/notifications/grouping";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";

/** 종 팝오버 글자 — 로그인한 사람의 언어로 서버에서 정해 함께 보낸다. */
export type AdminNotifCopy = {
  unreadShort: string;
  unread: string;
  more: string;
  less: string;
  objectMore: string;
  viewAll: string;
} & PushRowCopy;

/** `userId` = 보는 사람 — 벨이 내 알림만 실시간 구독할 때 쓴다(2026-10-29). `organizationId` = 세션 회사 — 다른 회사 알림 신호를 버린다(PMS 0-F 4단계). */
export type AdminNotifData = {
  unread: number;
  items: NotificationView[];
  copy: AdminNotifCopy | null;
  userId: string | null;
  organizationId: string | null;
};

async function scopeFromSession() {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return null;
  return {
    scope: {
      userId: session.user.id,
      organizationId: session.organization.id,
      excludeSourceTypes: hiddenNotificationSourceTypes(session),
    },
    locale: session.user.preferredLanguage,
    canViewCheckin: session.capabilities.includes("checkin.view"),
  };
}

// 관리자 콘솔 벨 팝오버 — 최근 알림(화이트 리디자인 행, 클라이언트에서 묶음) + 실제 안 읽은 수.
export async function getAdminNotifications(): Promise<AdminNotifData> {
  const ctx = await scopeFromSession();
  if (!ctx) return { unread: 0, items: [], copy: null, userId: null, organizationId: null };
  const supabase = await getSupabaseServerClient();
  const w = getDictionary(ctx.locale).mobile.notifications.w;
  const copy: AdminNotifCopy = {
    unreadShort: w.unreadShort,
    unread: w.unread,
    more: w.more,
    less: w.less,
    objectMore: w.objectMore,
    viewAll: w.viewAll,
    pushOff: w.pushOff,
    pushOn: w.pushOn,
    pushTurnOn: w.pushTurnOn,
    pushTurnOff: w.pushTurnOff,
    pushDenied: w.pushDenied,
    pushFailed: w.pushFailed,
  };
  try {
    const [list, unread] = await Promise.all([
      listNotificationsForUser(supabase, ctx.scope, { limit: 20 }),
      countUnreadNotifications(supabase, ctx.scope),
    ]);
    const actorNames = await loadNotificationActorNames(supabase, list.items);
    const { views } = buildNotificationViews(list.items, {
      locale: ctx.locale,
      actorNames,
      buildings: await notificationBuildingsFor(ctx.scope.organizationId, ctx.locale),
      checkin: { surface: "admin", canViewCheckin: ctx.canViewCheckin },
    });
    return { unread, items: views, copy, userId: ctx.scope.userId, organizationId: ctx.scope.organizationId };
  } catch {
    return { unread: 0, items: [], copy, userId: ctx.scope.userId, organizationId: ctx.scope.organizationId };
  }
}

export async function markAllAdminNotificationsRead(): Promise<{ ok: boolean }> {
  const ctx = await scopeFromSession();
  if (!ctx) return { ok: false };
  const supabase = await getSupabaseServerClient();
  try {
    await markAllNotificationsRead(supabase, ctx.scope);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
