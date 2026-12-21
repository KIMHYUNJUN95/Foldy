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

// Capacitor는 시작·종료 높이만 보낸다. Did가 늦거나 빠져도 마지막 높이에서 멈춘다.
export function observeIOSKeyboard(host: EventTarget, change: (height: number, moving: boolean) => void) {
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
  function receive(event: Event) {
    const show = event.type.endsWith("Show");
    const next = show ? ("keyboardHeight" in event ? event.keyboardHeight : null) : 0;
    if (typeof next !== "number" || !Number.isFinite(next) || next < 0) return;
    const start = event.type.startsWith("keyboardWill");
    // 첫 프레임 전이나 마지막 프레임 뒤에도 취소된 동작의 완료 알림이 올 수 있다.
    // 이후 별도의 Did만 오는 경우를 위해 반전 보호는 두 전환 시간으로 제한한다.
    const now = performance.now();
    if (start) {
      if (pending !== undefined && pending !== show) reversedAt = now;
      pending = show;
      if (target === next) return;
    } else {
      if (show !== (target > 0) && (moving || now - reversedAt < maxDuration * 2)) return;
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
  view?.document.addEventListener("visibilitychange", finish);
  reduced?.addEventListener("change", finish);
  return () => {
    cancel();
    for (const event of events) host.removeEventListener(event, receive);
    view?.document.removeEventListener("visibilitychange", finish);
    reduced?.removeEventListener("change", finish);
  };
}
