"use client";

// 「이 기기에서 알림 받기」 한 줄(단계 N2, docs/planning/24 §8) — 관리자 종 팝오버 · 알림 화면이 같이 쓴다.
// 웹 푸시를 못 쓰는 곳(앱 · 서비스 워커 없음 · VAPID 공개 키 없음 · 브라우저 미지원)에서는 아무것도 그리지 않는다.
// 큰 알림 설정 화면은 N4.
import { useEffect, useState } from "react";
import { getPushSubscriptionState, removePushSubscription, savePushSubscription } from "@/actions/push-subscriptions";
import { isNativeApp } from "@/lib/native-app";

export type PushRowCopy = {
  pushOff: string;
  pushOn: string;
  pushTurnOn: string;
  pushTurnOff: string;
  pushDenied: string;
  pushFailed: string;
};

type State = "hidden" | "off" | "on" | "denied";

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function subscriptionInput(sub: PushSubscription) {
  const json = sub.toJSON();
  return {
    endpoint: sub.endpoint,
    p256dh: json.keys?.p256dh ?? "",
    auth: json.keys?.auth ?? "",
    userAgent: navigator.userAgent,
  };
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!VAPID_PUBLIC_KEY || isNativeApp()) return null;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

export function PushSubscribeRow({ copy, className }: { copy: PushRowCopy; className?: string }) {
  const [state, setState] = useState<State>("hidden");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const reg = await registration().catch(() => null);
      if (!reg) return;
      if (Notification.permission === "denied") {
        if (alive) setState("denied");
        return;
      }
      const sub = await reg.pushManager.getSubscription().catch(() => null);
      // 기기 구독이 있어도 서버 줄이 지금 사람 · 회사 것이 아니면 「꺼짐」 — 켜기를 누르면 이 사람 것으로 바뀐다.
      const res = sub ? await getPushSubscriptionState({ endpoint: sub.endpoint }).catch(() => null) : null;
      const active = Boolean(res?.ok && res.active);
      if (alive) setState(active ? "on" : "off");
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    setFailed(false);
    try {
      if (typeof Notification === "undefined") return;
      // 허락 창은 누른 순간(다른 await 전)에 — Safari 는 사용자 동작 안에서 부른 것만 띄운다.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await registration();
      if (!reg) return;
      const subscribe = () =>
        reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
      let sub = (await reg.pushManager.getSubscription()) ?? (await subscribe());
      let result = await savePushSubscription(subscriptionInput(sub));
      // 이 기기 구독이 다른 사람 · 다른 회사 것 — 끊고 새 주소로 한 번 더(앞 줄은 죽은 주소가 되어 서버가 지운다).
      if (!result.ok && result.errorKey === "taken") {
        await sub.unsubscribe().catch(() => false);
        sub = await subscribe();
        result = await savePushSubscription(subscriptionInput(sub));
      }
      if (result.ok) setState("on");
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setFailed(false);
    try {
      const reg = await registration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const result = await removePushSubscription({ endpoint: sub.endpoint });
        if (!result.ok) {
          setFailed(true);
          return;
        }
        await sub.unsubscribe().catch(() => false);
      }
      setState("off");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (state === "hidden") return null;
  return (
    <div className={className ? `nfw-push ${className}` : "nfw-push"}>
      <div className="nfw-push__t">
        <span>{state === "on" ? copy.pushOn : copy.pushOff}</span>
        {state === "denied" ? <small>{copy.pushDenied}</small> : null}
        {failed ? (
          <small className="nfw-push__err" role="alert">
            {copy.pushFailed}
          </small>
        ) : null}
      </div>
      {state === "denied" ? null : (
        <button
          className="nfw-tbtn"
          data-tone={state === "on" ? undefined : "pri"}
          disabled={busy}
          onClick={state === "on" ? turnOff : turnOn}
          type="button"
        >
          {state === "on" ? copy.pushTurnOff : copy.pushTurnOn}
        </button>
      )}
    </div>
  );
}
