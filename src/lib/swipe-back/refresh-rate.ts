/** iOS 셸에 시작/종료만 알린다. 웹, 기존 앱, Android에서는 브리지 없이 동작한다. */
type RateBridge = { postMessage: (state: "start" | "stop") => void };
type Host = Window & { webkit?: { messageHandlers?: { foldySwipeRate?: RateBridge } } };

export function requestSwipeRate(host: Window): () => void {
  try {
    const bridge = (host as Host).webkit?.messageHandlers?.foldySwipeRate;
    if (bridge) {
      bridge.postMessage("start");
      return () => {
        try {
          bridge.postMessage("stop");
        } catch {
          // 화면이 이미 교체됐다면 앱의 자동 해제에 맡긴다.
        }
      };
    }
  } catch {
    // 브리지 오류가 뒤로가기를 막지 않게 한다.
  }
  return () => {};
}
