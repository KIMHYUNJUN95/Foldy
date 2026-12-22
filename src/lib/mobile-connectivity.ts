import { hasNativePlugin } from "@/lib/native-app";

// 앱 연결 표시와 복귀 처리가 같은 OS 신호를 본다. 마지막 구독 해제 뒤 응답은 무시한다.
let nativeConnected: boolean | undefined;
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

export function isConnected() {
  return nativeConnected ?? navigator.onLine;
}

function watch() {
  let disposed = false;
  let remove: (() => void) | undefined;
  const notify = () => listeners.forEach(listener => listener());
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  if (hasNativePlugin("Network")) {
    void (async () => {
      try {
        const { Network } = await import("@capacitor/network");
        if (disposed) return;
        let observed = false;
        const listener = await Network.addListener("networkStatusChange", status => {
          if (disposed) return;
          observed = true;
          nativeConnected = status.connected;
          notify();
        });
        if (disposed) {
          await listener.remove();
          return;
        }
        remove = () => void listener.remove().catch(() => {});
        const initial = await Network.getStatus();
        if (!disposed && !observed) {
          nativeConnected = initial.connected;
          notify();
        }
      } catch {
        // 첫 OS 신호 전에는 브라우저 상태를 사용한다.
      }
    })();
  }
  return () => {
    disposed = true;
    remove?.();
    nativeConnected = undefined;
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function subscribeConnectivity(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) stop = watch();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}
