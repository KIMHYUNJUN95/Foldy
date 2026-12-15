/**
 * 앱 아이콘 숫자(B1, 문서 24b §8) — 모바일 · 대시보드가 같이 쓰는 조각.
 * - `setDeviceAppBadge`: 설치한 앱(PWA)에서만 있는 `navigator.setAppBadge` · `clearAppBadge` — 없으면 아무것도 안 한다.
 * - `requestBadgeSync`: 읽음 · 지우기 · 모두 읽음 뒤 「숫자를 다시 읽어 달라」 창 이벤트. 탭 제목(`AdminTabBadge`) · 모바일 `AppBadgeSync` 가 듣는다.
 */
export const BADGE_SYNC_EVENT = "foldy:badge-sync";

export function requestBadgeSync() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(BADGE_SYNC_EVENT));
}

type BadgeNavigator = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/** 0 이하면 지운다. 「숫자 끔」은 부르는 쪽이 0 으로 넘긴다. */
export function setDeviceAppBadge(count: number) {
  if (typeof navigator === "undefined") return;
  const nav = navigator as BadgeNavigator;
  if (typeof nav.setAppBadge !== "function") return;
  const run = count > 0 ? nav.setAppBadge(count) : (nav.clearAppBadge?.() ?? nav.setAppBadge(0));
  void Promise.resolve(run).catch(() => {});
}
