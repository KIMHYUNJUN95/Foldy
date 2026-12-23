// 웹 화면의 프로세스가 죽었을 때 — 숨은 화면은 메모리가 모자라면 기기가 흔히 죽인다. 오류가 아니라 다시 볼 때 새로 읽는다.

export const CRASH_WINDOW_MS = 30_000;

export function paneAfterCrash(state: { visible: boolean; lastCrashAt: number | null; now: number }): 'reload' | 'reload-when-shown' | 'failed' {
  if (!state.visible) return 'reload-when-shown';
  // 새로 읽자마자 또 죽는 화면은 끝없이 되풀이하지 않는다.
  return state.lastCrashAt !== null && state.now - state.lastCrashAt < CRASH_WINDOW_MS ? 'failed' : 'reload';
}
