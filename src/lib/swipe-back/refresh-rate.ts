/** iOS 셸에는 겹친 동작 중 첫 시작과 마지막 종료만 알린다. 웹과 이전 앱은 그대로 동작한다. */
type RateBridge = { postMessage: (state: "start" | "stop") => void };
type Host = Window & { webkit?: { messageHandlers?: { foldySwipeRate?: RateBridge } } };
const users = new WeakMap<Window, { count: number; bridge: RateBridge; expiresAt: number }>();
const noop = () => {};

export function requestSwipeRate(host: Window): () => void {
  let entry = users.get(host);
  // AppDelegate도 여섯 초 뒤 자동 해제한다. 오래된 해제 함수가 새 요청을 멈추지 않게 한다.
  if (entry && performance.now() >= entry.expiresAt) {
    users.delete(host);
    entry = undefined;
  }
  if (!entry) {
    try {
      const bridge = (host as Host).webkit?.messageHandlers?.foldySwipeRate;
      if (!bridge) return noop;
      bridge.postMessage("start");
      entry = { count: 0, bridge, expiresAt: performance.now() + 6000 };
      users.set(host, entry);
    } catch {
      return noop;
    }
  }
  const active = entry;
  active.count++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (users.get(host) !== active || --active.count > 0) return;
    users.delete(host);
    try {
      active.bridge.postMessage("stop");
    } catch {
      // 웹뷰가 교체되면 앱의 자동 해제에 맡긴다.
    }
  };
}
