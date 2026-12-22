import { requestSwipeRate } from "@/lib/swipe-back/refresh-rate";

export const SHEET_KEYBOARD_RESIZE = "foldy:sheet-keyboard-resize";

// iOS KeyboardResize.None에서는 visualViewport가 줄지 않을 수도 있다.
// 같은 키보드가 두 경로에 잡혀도 가려지는 높이를 더하지 않는다.
export function keyboardViewport(
  hostHeight: number,
  viewport: Pick<VisualViewport, "height" | "scale" | "offsetTop">,
  nativeHeight: number,
  origin = 0,
  localHeight = hostHeight,
) {
  const height = Math.min(viewport.height * Math.max(1, viewport.scale || 1), hostHeight - nativeHeight);
  if (hostHeight - height <= 1) return { top: 0, bottom: localHeight };
  const bottom = Math.max(0, Math.min(localHeight, height + viewport.offsetTop - origin));
  const top = Math.max(0, Math.min(bottom, viewport.offsetTop - origin));
  return { top, bottom };
}

type KeyboardHost = EventTarget & {
  innerHeight?: number;
  webkit?: { messageHandlers?: { [key: string]: unknown; foldyKeyboard?: { postMessage(message: "sync"): void } } };
};

// 새 앱은 UIKit 위치가 기준이다. 응답하기 전과 기존 앱에서는 Capacitor 알림으로 보간한다.
export function observeIOSKeyboard(host: KeyboardHost, change: (height: number, moving: boolean) => void) {
  const view = typeof window !== "undefined" && host === window ? window : null;
  const reduced = view?.matchMedia?.("(prefers-reduced-motion: reduce)");
  let height = 0;
  let target = 0;
  let moving = false;
  let pending: boolean | undefined;
  let reversedAt = -Infinity;
  const maxDuration = 250;
  let frame: number | undefined;
  let release: (() => void) | undefined;
  function cancel() {
    if (frame !== undefined) view?.cancelAnimationFrame(frame);
    frame = undefined;
    release?.();
    release = undefined;
  }
  function finish() {
    cancel();
    if (!moving && height === target) return;
    moving = false;
    height = target;
    change(height, false);
  }
  let subscribed = false;
  let tracking = false;
  let recovery: ReturnType<typeof setTimeout> | undefined;
  let fallbackHeight: number | undefined;

  function clearRecovery() {
    clearTimeout(recovery);
    recovery = undefined;
    fallbackHeight = undefined;
  }

  function syncGuide() {
    const bridge = host.webkit?.messageHandlers?.foldyKeyboard;
    if (!bridge) return;
    subscribed = true;
    try {
      bridge.postMessage("sync");
    } catch {
      subscribed = false;
      tracking = false;
    }
  }

  // 프레임마다 타이머를 다시 만들지 않는다. 위치 전송이 멎으면 한 번 재요청한다.
  let lastSignal = 0;
  function watchGuide() {
    lastSignal = performance.now();
    recovery ??= setTimeout(checkGuide, 150);
  }
  function checkGuide() {
    const left = 150 - (performance.now() - lastSignal);
    if (left > 0) {
      recovery = setTimeout(checkGuide, left);
      return;
    }
    const requestedAt = lastSignal;
    recovery = setTimeout(() => {
      recovery = undefined;
      if (lastSignal !== requestedAt) {
        checkGuide();
        return;
      }
      tracking = false;
      target = fallbackHeight ?? height;
      fallbackHeight = undefined;
      finish();
    }, 100);
    syncGuide();
  }

  function guideFrame(event: Event) {
    if (!subscribed || !("detail" in event)) return;
    const detail = event.detail as { height?: unknown; moving?: unknown } | null;
    const next = detail?.height;
    if (typeof next !== "number" || !Number.isFinite(next) || next < 0 ||
        next > (host.innerHeight ?? Infinity) || typeof detail?.moving !== "boolean") return;
    tracking = true;
    cancel();
    pending = undefined;
    reversedAt = -Infinity;
    target = next;
    if (detail.moving) watchGuide();
    else clearRecovery();
    if (height === next && moving === detail.moving) return;
    height = next;
    moving = detail.moving;
    change(height, moving);
  }

  function resume() {
    if (!tracking) finish();
    if (!view?.document.hidden) syncGuide();
  }
  function motionChanged() {
    if (!tracking) finish();
  }
  function receive(event: Event) {
    const show = event.type.endsWith("Show");
    const next = show ? ("keyboardHeight" in event ? event.keyboardHeight : null) : 0;
    if (typeof next !== "number" || !Number.isFinite(next) || next < 0) return;
    if (tracking) {
      if (moving || height !== next) {
        fallbackHeight = next;
        watchGuide();
      } else clearRecovery();
      return;
    }
    // 위치 재요청 실패 뒤에는 새 알림이 이전 복구 타이머보다 우선한다.
    const interrupted = recovery !== undefined;
    if (interrupted) clearRecovery();
    const start = event.type.startsWith("keyboardWill");
    // 첫 프레임 전이나 마지막 프레임 뒤에도 취소된 동작의 완료 알림이 올 수 있다.
    // 이후 별도의 Did만 오는 경우를 위해 반전 보호는 두 전환 시간으로 제한한다.
    const now = performance.now();
    if (start) {
      if (pending !== undefined && pending !== show) reversedAt = now;
      pending = show;
      if (!interrupted && target === next) return;
    } else {
      if (!interrupted && show !== (target > 0) && (moving || now - reversedAt < maxDuration * 2)) return;
      pending = undefined;
    }
    target = next;
    if (!start || !view || reduced?.matches || view.document.hidden || next === height) {
      finish();
      return;
    }
    cancel();
    moving = true;
    const from = height;
    const begin = view.performance.now();
    const duration = Math.min(maxDuration, 120 + Math.abs(target - from) * 0.5);
    release = requestSwipeRate(view);
    const tick = (now: number) => {
      const t = Math.max(0, (now - begin) / duration);
      if (t >= 1) return finish();
      const progress = t * t * (3 - 2 * t);
      const value = Math.round(from + (target - from) * progress);
      frame = view.requestAnimationFrame(tick);
      if (value !== height && value !== target) {
        height = value;
        change(height, true);
      }
    };
    frame = view.requestAnimationFrame(tick);
  }
  const events = ["keyboardWillShow", "keyboardDidShow", "keyboardWillHide", "keyboardDidHide"];
  for (const event of events) host.addEventListener(event, receive);
  host.addEventListener("foldy:keyboard-frame", guideFrame);
  host.addEventListener("foldy:keyboard-ready", syncGuide);
  view?.document.addEventListener("visibilitychange", resume);
  reduced?.addEventListener("change", motionChanged);
  syncGuide();
  return () => {
    cancel();
    for (const event of events) host.removeEventListener(event, receive);
    clearTimeout(recovery);
    host.removeEventListener("foldy:keyboard-frame", guideFrame);
    host.removeEventListener("foldy:keyboard-ready", syncGuide);
    view?.document.removeEventListener("visibilitychange", resume);
    reduced?.removeEventListener("change", motionChanged);
  };
}
