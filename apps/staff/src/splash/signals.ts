// 로고 화면이 다른 화면에서 받는 신호 — 첫 화면이 열렸다 · 로그인 단추의 자리 · 지금 로고를 다시 틀어도 되는가.
// 화면을 다시 그릴 일이 없는 값이라 상태로 두지 않는다(첫 화면이 열린 것만 구독한다).
import { useSyncExternalStore } from 'react';

/** 단추 가운데(창 기준). */
export type Spot = { x: number; y: number };

let shownEpoch: number | null = null;
const listeners = new Set<() => void>();

/** 이 사람 · 이 회사(`epoch`)의 첫 문서가 열렸다(못 열었어도 — 오류 화면을 로고로 가리지 않는다). */
export function markPageShown(epoch: number): void {
  if (shownEpoch === epoch) return;
  shownEpoch = epoch;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function usePageShown(epoch: number): boolean {
  return useSyncExternalStore(subscribe, () => shownEpoch) === epoch;
}

/** 단추가 사라지기 직전에 잰 것만 쓴다 — 오래된 자리에서 떠오르지 않게. */
const SPOT_FRESH_MS = 1500;
let spot: (Spot & { at: number }) | null = null;

export function rememberLoginSpot(next: Spot | null): void {
  spot = next && { ...next, at: Date.now() };
}

export function takeLoginSpot(): Spot | null {
  const last = spot;
  spot = null;
  return last && Date.now() - last.at < SPOT_FRESH_MS ? { x: last.x, y: last.y } : null;
}

let browsing = false;

/** 앱 안 브라우저를 열었다 — Android 는 그동안 앱이 뒤로 간 것으로 치지만 사람은 앱을 떠나지 않았다. 돌아올 때 한 번 로고를 틀지 않는다. */
export function markBrowsing(): void {
  browsing = true;
}

export function takeBrowsing(): boolean {
  const was = browsing;
  browsing = false;
  return was;
}

let calm = false;

/** 앱 틀만 켠다: 탭 화면을 보고 있고 시트 · 메뉴 · 자판이 없을 때. */
export function setCalm(next: boolean): void {
  calm = next;
}

export const isCalm = () => calm;
