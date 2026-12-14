"use client";

// 「이 기기에서 알림 받기」 한 줄(단계 N2, docs/planning/24 §8) — 관리자 종 팝오버 · 알림 화면이 같이 쓴다.
// 웹 푸시를 못 쓰는 곳(앱 · 서비스 워커 없음 · VAPID 공개 키 없음 · 브라우저 미지원)에서는 아무것도 그리지 않는다.
// N4(4차 시안 9): 처음 한 번 「켜기 안내」 — 폰은 시트, PC(종 팝오버)는 카드. 「나중에」는 이 기기에 기억(localStorage).
// 막혀 있으면 「이 기기에서 알림이 꺼져 있어요」 + 「허용하는 방법 보기」. 나머지 알림 고르기는 설정 화면(settingsHref)으로만.
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { getPushSubscriptionState, removePushSubscription, savePushSubscription } from "@/actions/push-subscriptions";
import { isNativeApp } from "@/lib/native-app";

export type PushRowCopy = {
  pushOff: string;
  pushOn: string;
  pushTurnOn: string;
  pushTurnOff: string;
  pushDenied: string;
  pushFailed: string;
  /** N4 켜기 안내 글 — 없으면 예전 한 줄만 그린다. */
  intro?: PushIntroCopy;
};

export type PushIntroCopy = {
  pushTitle: string;
  pushBody: string;
  pushAlways: string;
  pushTurnOn: string;
  pushLater: string;
  pushRestNote: string;
  pushBlockedTitle: string;
  pushBlockedBody: string;
  pushBlockedHow: string;
  pushHowSteps: string;
};

/** 「나중에」를 누른 기기 — 안내를 다시 띄우지 않는다(한 줄은 그대로 남아 언제든 켤 수 있다). */
export const PUSH_INTRO_LATER_KEY = "foldy.push-intro.later.v1";

function introDismissed(): boolean {
  try {
    return window.localStorage.getItem(PUSH_INTRO_LATER_KEY) === "1";
  } catch {
    return false;
  }
}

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

export function PushSubscribeRow({
  copy,
  className,
  settingsHref = null,
  presentation = "card",
}: {
  copy: PushRowCopy;
  className?: string;
  /** 「나머지 알림은 설정에서 고를 수 있어요」 링크 — 모바일은 모바일 설정, 대시보드는 대시보드 설정. */
  settingsHref?: string | null;
  /** 켜기 안내를 어떻게 보일지 — 폰 알림 화면은 시트, 종 팝오버는 카드. */
  presentation?: "sheet" | "card";
}) {
  const [state, setState] = useState<State>("hidden");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [intro, setIntro] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const titleId = useId();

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
      if (!alive) return;
      setState(active ? "on" : "off");
      if (!active && copy.intro && !introDismissed()) setIntro(true);
    })();
    return () => {
      alive = false;
    };
  }, [copy.intro]);

  function later() {
    try {
      window.localStorage.setItem(PUSH_INTRO_LATER_KEY, "1");
    } catch {
      // 저장이 막힌 브라우저 — 이번만 닫는다.
    }
    setIntro(false);
  }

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
      if (result.ok) {
        setState("on");
        setIntro(false);
      } else setFailed(true);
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
  const n4 = copy.intro;

  // 막힘 — 기기 설정에서만 풀 수 있다. 방법은 눌러서 펼친다.
  if (state === "denied" && n4) {
    return (
      <div className={className ? `nfw-pin ${className}` : "nfw-pin"} data-kind="blocked">
        <b className="nfw-pin__t">{n4.pushBlockedTitle}</b>
        <p className="nfw-pin__b">{n4.pushBlockedBody}</p>
        <button
          aria-expanded={howOpen}
          className="nfw-tbtn nfw-pin__how"
          onClick={() => setHowOpen((v) => !v)}
          type="button"
        >
          {n4.pushBlockedHow}
        </button>
        {howOpen ? <p className="nfw-pin__b nfw-pin__steps">{n4.pushHowSteps}</p> : null}
      </div>
    );
  }

  if (intro && n4 && state === "off") {
    const body = (
      <>
        <b className="nfw-pin__t" id={titleId}>
          {n4.pushTitle}
        </b>
        <p className="nfw-pin__b">{n4.pushBody}</p>
        <p className="nfw-pin__always">{n4.pushAlways}</p>
        {failed ? (
          <p className="nfw-push__err nfw-pin__b" role="alert">
            {copy.pushFailed}
          </p>
        ) : null}
        <div className="nfw-pin__acts">
          <button className="nfw-pin__on" disabled={busy} onClick={turnOn} type="button">
            {n4.pushTurnOn}
          </button>
          <button className="nfw-tbtn" disabled={busy} onClick={later} type="button">
            {n4.pushLater}
          </button>
        </div>
        {settingsHref ? (
          <Link className="nfw-pin__rest" href={settingsHref}>
            {n4.pushRestNote}
          </Link>
        ) : null}
      </>
    );
    if (presentation === "sheet") {
      return (
        <BottomSheet ariaLabelledBy={titleId} dismissDisabled={busy} onClose={later}>
          {() => <div className="nfw-pin" data-kind="sheet">{body}</div>}
        </BottomSheet>
      );
    }
    return (
      <div className={className ? `nfw-pin ${className}` : "nfw-pin"} role="group" aria-labelledby={titleId}>
        {body}
      </div>
    );
  }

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
