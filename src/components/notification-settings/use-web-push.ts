"use client";

import { useCallback, useEffect, useState } from "react";

import {
  getPushSubscriptionState,
  listPushDevices,
  removePushSubscription,
  savePushSubscription,
  updatePushDevice,
} from "@/actions/push-subscriptions";
import { VAPID_PUBLIC_KEY, keyBytes, registration, subscriptionInput } from "@/components/notifications/web-push-client";

/**
 * 알림 설정 맨 위 상태 카드(B1 결정 ②)의 이 기기 웹 푸시 상태.
 * - loading → unsupported(앱 · 서비스 워커 없음 · 키 없음) / denied(브라우저가 막음) / off / on / paused(「받는 기기」에서 끈 기기).
 * - 켜기: 꺼 둔 기기면 줄을 다시 켜고(등록은 enabled 를 되살리지 않는다), 아니면 허락 → 구독 → 서버 저장(다른 사람 줄이면 새 주소로 한 번 더).
 * - 끄기: 「이 기기에서 알림 받기」 줄과 같다 — 서버 줄을 지우고 구독을 끊는다.
 * - 시험: 서버를 거치지 않는 이 기기 안 시험 알림(서비스 워커 showNotification).
 */
export type WebPushState = "loading" | "unsupported" | "denied" | "off" | "on" | "paused";
export type WebPushOutcome = "on" | "off" | "denied" | "failed" | "paused";

export function useWebPush() {
  const [state, setState] = useState<WebPushState>("loading");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const reg = await registration().catch(() => null);
      if (!alive) return;
      if (!reg) {
        setState("unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        setState("denied");
        return;
      }
      const sub = await reg.pushManager.getSubscription().catch(() => null);
      const res = sub ? await getPushSubscriptionState({ endpoint: sub.endpoint }).catch(() => null) : null;
      if (!alive) return;
      setEndpoint(sub?.endpoint ?? null);
      if (res?.ok && res.active) setState(res.enabled ? "on" : "paused");
      else setState("off");
    })();
    return () => {
      alive = false;
    };
  }, []);

  const turnOn = useCallback(async (): Promise<WebPushOutcome> => {
    setBusy(true);
    try {
      if (state === "paused" && endpoint) {
        const list = await listPushDevices({ currentEndpoint: endpoint });
        const mine = list.ok ? list.devices.find((d) => d.isThisDevice) : undefined;
        if (!mine) return "failed";
        const res = await updatePushDevice({ deviceId: mine.id, enabled: true });
        if (!res.ok) return "failed";
        setState("on");
        return "on";
      }
      if (typeof Notification === "undefined") return "failed";
      // 허락 창은 누른 순간(다른 await 전)에 — Safari 는 사용자 동작 안에서 부른 것만 띄운다.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        const next = permission === "denied" ? "denied" : "off";
        setState(next);
        return next;
      }
      const reg = await registration();
      if (!reg) return "failed";
      const subscribe = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
      let sub = (await reg.pushManager.getSubscription()) ?? (await subscribe());
      let result = await savePushSubscription(subscriptionInput(sub));
      if (!result.ok && result.errorKey === "taken") {
        await sub.unsubscribe().catch(() => false);
        sub = await subscribe();
        result = await savePushSubscription(subscriptionInput(sub));
      }
      if (!result.ok) return "failed";
      setEndpoint(sub.endpoint);
      // 예전에 꺼 둔 줄을 다시 잡은 경우 — 등록은 enabled 를 바꾸지 않으므로 서버에 한 번 더 묻는다.
      const check = await getPushSubscriptionState({ endpoint: sub.endpoint }).catch(() => null);
      const paused = Boolean(check?.ok && check.active && !check.enabled);
      setState(paused ? "paused" : "on");
      return paused ? "paused" : "on"; // 서버 줄이 꺼져 있으면 실패 알림 없이 상태 카드 안내만
    } catch {
      return "failed";
    } finally {
      setBusy(false);
    }
  }, [endpoint, state]);

  const turnOff = useCallback(async (): Promise<WebPushOutcome> => {
    setBusy(true);
    try {
      const reg = await registration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const result = await removePushSubscription({ endpoint: sub.endpoint });
        if (!result.ok) return "failed";
        await sub.unsubscribe().catch(() => false);
      }
      setEndpoint(null);
      setState("off");
      return "off";
    } catch {
      return "failed";
    } finally {
      setBusy(false);
    }
  }, []);

  const testSend = useCallback(async (title: string, body: string): Promise<boolean> => {
    try {
      const reg = await registration();
      if (!reg) return false;
      await reg.showNotification(title, { body, icon: "/icons/icon-192.png", tag: "foldy-test" });
      return true;
    } catch {
      return false;
    }
  }, []);

  return { state, endpoint, busy, turnOn, turnOff, testSend };
}
