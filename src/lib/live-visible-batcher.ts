import { createLiveChangeBatcher, type LiveChangeBatcher } from "./live-refresh-schedule";

// 신호 수신 직후 앱을 가리거나 연결이 끊길 수 있어 타이머가 끝날 때 다시 확인한다.
export function createVisibleBatcher(options: Parameters<typeof createLiveChangeBatcher>[0]): LiveChangeBatcher {
  const ready = () => document.visibilityState === "visible" && navigator.onLine !== false;
  let needsCatchUp = false;
  const batcher = createLiveChangeBatcher({
    ...options,
    flush(keys) {
      if (!ready()) batcher.add(keys, false);
      else if (needsCatchUp) catchUp();
      else options.flush(keys);
    },
    catchUp,
  });

  function catchUp() {
    needsCatchUp = !ready();
    if (!needsCatchUp) options.catchUp();
  }

  return {
    ...batcher,
    onVisible() {
      batcher.onVisible();
      if (needsCatchUp && ready()) batcher.onReconnect();
    },
  };
}
