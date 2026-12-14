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
import { toAdminNotificationViews, type AdminNotificationView } from "@/lib/notifications/admin-views";
import { notificationBuildingsFor } from "@/lib/buildings/catalog";
import { getOrgLocale } from "@/lib/org-locale";
import { incidentIdsOf, loadIncidentSnapshots } from "@/lib/notifications/incident-state";
import type { IncidentSnapshot } from "@/lib/notifications/urgent";
import type { UrgentCopy } from "@/components/notifications/urgent-incident-sheet";

/** 종 팝오버 글자 — 로그인한 사람의 언어로 서버에서 정해 함께 보낸다. */
export type AdminNotifCopy = {
  unreadShort: string;
  unread: string;
  more: string;
  less: string;
  objectMore: string;
  viewAll: string;
  /** N4 — PC 토스트(긴급 맡기 · 남은 시간 · 닫기) 글. */
  n4: UrgentCopy;
} & PushRowCopy;

/** `userId` = 보는 사람 — 벨이 내 알림만 실시간 구독할 때 쓴다(2026-10-29). `organizationId` = 세션 회사 — 다른 회사 알림 신호를 버린다(PMS 0-F 4단계). */
export type AdminNotifData = {
  unread: number;
  /** 대시보드 주소로 바꾼 줄(N2.5) — `/mobile` 주소는 없다. 대시보드에 같은 화면이 없으면 `/admin/notifications?id=`. */
  items: AdminNotificationView[];
  copy: AdminNotifCopy | null;
  userId: string | null;
  organizationId: string | null;
  /** N4 — 목록 안 급한 알림의 사건 상태(사건 id → 상태). PC 토스트의 「내가 맡을게요」 · 남은 시간에 쓴다. */
  incidents: Record<string, IncidentSnapshot>;
  /** 보는 사람 이름 — 맡은 직후 「내가 맡음」 표시용. */
  viewerName: string;
  /** 목록 읽기가 실패했다 — 벨은 지난 목록을 그대로 두고, 토스트 기준(처음 받은 줄)도 만들지 않는다. */
  failed?: boolean;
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
    viewerName: session.user.name ?? "",
    canViewCheckin: session.capabilities.includes("checkin.view"),
  };
}

// 관리자 콘솔 벨 팝오버 — 최근 알림(화이트 리디자인 행, 클라이언트에서 묶음) + 실제 안 읽은 수.
export async function getAdminNotifications(): Promise<AdminNotifData> {
  const ctx = await scopeFromSession();
  if (!ctx) return { unread: 0, items: [], copy: null, userId: null, organizationId: null, incidents: {}, viewerName: "" };
  const supabase = await getSupabaseServerClient();
  const w = getDictionary(ctx.locale).mobile.notifications.w;
  const copy: AdminNotifCopy = {
    unreadShort: w.unreadShort,
    unread: w.unread,
    more: w.more,
    less: w.less,
    objectMore: w.objectMore,
    viewAll: w.viewAll,
    n4: w.n4,
    pushOff: w.pushOff,
    pushOn: w.pushOn,
    pushTurnOn: w.pushTurnOn,
    pushTurnOff: w.pushTurnOff,
    pushDenied: w.pushDenied,
    pushFailed: w.pushFailed,
    intro: {
      pushTitle: w.n4.pushTitle,
      pushBody: w.n4.pushBody,
      pushAlways: w.n4.pushAlways,
      pushTurnOn: w.n4.pushTurnOn,
      pushLater: w.n4.pushLater,
      pushRestNote: w.n4.pushRestNote,
      pushBlockedTitle: w.n4.pushBlockedTitle,
      pushBlockedBody: w.n4.pushBlockedBody,
      pushBlockedHow: w.n4.pushBlockedHow,
      pushHowSteps: w.n4.pushHowSteps,
    },
  };
  try {
    const [list, unread] = await Promise.all([
      listNotificationsForUser(supabase, ctx.scope, { limit: 20 }),
      countUnreadNotifications(supabase, ctx.scope),
    ]);
    const [actorNames, buildings, incidents, orgLocale] = await Promise.all([
      loadNotificationActorNames(supabase, list.items),
      notificationBuildingsFor(ctx.scope.organizationId, ctx.locale),
      loadIncidentSnapshots({
        organizationId: ctx.scope.organizationId,
        userId: ctx.scope.userId,
        incidentIds: incidentIdsOf(list.items),
      }),
      // 회사 시간대 — 줄 시각 · 펼친 전체 시각(도쿄 고정 없음, 2026-12-14). 실패면 아래 catch(지난 목록 유지).
      getOrgLocale(ctx.scope.organizationId),
    ]);
    const timeZone = orgLocale.timezone;
    const { views } = buildNotificationViews(list.items, {
      locale: ctx.locale,
      timeZone,
      actorNames,
      buildings,
      checkin: { surface: "admin", canViewCheckin: ctx.canViewCheckin },
    });
    const items = toAdminNotificationViews(list.items, views, { locale: ctx.locale, timeZone, buildings });
    const base = { userId: ctx.scope.userId, organizationId: ctx.scope.organizationId, viewerName: ctx.viewerName };
    return { unread, items, copy, incidents, ...base };
  } catch {
    return {
      unread: 0,
      items: [],
      copy,
      incidents: {},
      userId: ctx.scope.userId,
      organizationId: ctx.scope.organizationId,
      viewerName: ctx.viewerName,
      failed: true,
    };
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
