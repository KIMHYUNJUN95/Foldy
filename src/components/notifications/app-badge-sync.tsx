"use client";

import { useCallback, useEffect, useRef } from "react";

import { getNotificationBadge } from "@/actions/notifications";
import { useSession } from "@/components/providers/session-provider";
import { useLiveRefresh } from "@/components/shared/live-refresh";
import { notificationLiveSources } from "@/lib/live-sources";

import { BADGE_SYNC_EVENT, setDeviceAppBadge } from "./app-badge";

/**
 * 모바일 앱 아이콘 숫자 맞추기(B1, 문서 24b §8) — 그리는 것이 없다.
 * 처음 · 앱으로 돌아올 때 · 내 알림이 바뀔 때(실시간) · 읽음 · 지우기 뒤(`requestBadgeSync`) · 서비스 워커 `foldy-push` · `foldy-badge` 메시지.
 * 「숫자 끔」이면 0(지우기). `setAppBadge` 가 없는 브라우저에서는 아무것도 안 한다.
 */
export function AppBadgeSync() {
  const { session } = useSession();
  const userId = session?.user.id ?? null;
  const organizationId = session?.organization.id ?? null;
  const badgeOn = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const res = await getNotificationBadge();
      if (!res.ok) return;
      badgeOn.current = res.badgeOn;
      setDeviceAppBadge(res.badgeOn ? res.badge : 0);
    } catch {
      // 못 읽으면 숫자를 건드리지 않는다.
    }
  }, []);

  useLiveRefresh(userId ? notificationLiveSources(userId, organizationId) : [], refresh);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; badge?: number | null } | null;
      if (!data || (data.type !== "foldy-push" && data.type !== "foldy-badge")) return;
      if (typeof data.badge === "number") setDeviceAppBadge(badgeOn.current ? data.badge : 0);
      else void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onSync = () => void refresh();
    void refresh();
    navigator.serviceWorker?.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(BADGE_SYNC_EVENT, onSync);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(BADGE_SYNC_EVENT, onSync);
    };
  }, [refresh]);

  return null;
}
