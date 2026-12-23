// 웹 푸시 브라우저 쪽 도우미 — 「이 기기에서 알림 받기」 줄(push-subscribe-row)과 알림 설정 상태 카드(use-web-push)가 같이 쓴다.
// 앱(Capacitor) · 서비스 워커 없음 · VAPID 공개 키 없음 · 브라우저 미지원이면 `registration()` 이 null — 화면은 「여기서는 못 씀」.
import { isNativeApp } from "@/lib/native-app";
import { isStaffAppClient } from "@/lib/staff-app";

export const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export function subscriptionInput(sub: PushSubscription) {
  const json = sub.toJSON();
  return {
    endpoint: sub.endpoint,
    p256dh: json.keys?.p256dh ?? "",
    auth: json.keys?.auth ?? "",
    userAgent: navigator.userAgent,
  };
}

export async function registration(): Promise<ServiceWorkerRegistration | null> {
  // 앱(지금 Capacitor · 새 직원 앱)은 서비스 워커를 쓰지 않는다 — 웹 푸시도 시도하지 않는다(알림은 앱이 맡는다).
  if (!VAPID_PUBLIC_KEY || isNativeApp() || isStaffAppClient()) return null;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}
