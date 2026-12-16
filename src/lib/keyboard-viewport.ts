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

// Capacitor Keyboard.m은 window 이벤트 자체에 keyboardHeight를 넣는다.
export function observeIOSKeyboard(host: EventTarget, change: (height: number) => void) {
  const show = (event: Event) => {
    const value = "keyboardHeight" in event && event.keyboardHeight;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) change(value);
  };
  const hide = () => change(0);
  const events = { keyboardWillShow: show, keyboardDidShow: show, keyboardWillHide: hide, keyboardDidHide: hide };
  for (const [name, handler] of Object.entries(events)) host.addEventListener(name, handler);
  return () => {
    for (const [name, handler] of Object.entries(events)) host.removeEventListener(name, handler);
  };
}
