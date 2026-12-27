// 앱을 켜면 항상 홈 — 하단 탭의 순서는 첫 화면을 정하지 않는다. 순수 함수.

export const HOME_HREF = '/mobile';

/** 홈이 뜨는 자리. 홈이 하단 탭에 없는 사람은 메뉴 자리(`menuPane`)에서 `menuHref` 로 연다(그때 고른 탭은 없다). */
export type HomeScreen = { id: string; menuHref: string };

export function homeScreen(tabs: readonly { id: string; href: string }[], menuPane: string): HomeScreen {
  const tab = tabs.find((item) => item.href === HOME_HREF);
  return tab ? { id: tab.id, menuHref: '' } : { id: menuPane, menuHref: HOME_HREF };
}

/** 보고 있는 화면이 홈인가(Android 뒤로: 홈이면 나가고, 아니면 홈으로). `path` = 그 화면의 지금 주소. */
export function isHomeScreen(home: HomeScreen, activeId: string, path: string | undefined): boolean {
  // 홈 탭은 그 탭의 첫 화면까지 뒤로 간 다음에 여기로 온다.
  if (!home.menuHref && activeId === home.id) return true;
  return path?.split(/[?#]/)[0] === HOME_HREF;
}

/**
 * 홈으로 갈 때 메뉴 자리를 새로 열어야 하는가 — 홈이 그 자리에 뜨는 사람인데 지금 다른 화면이 있을 때.
 * 주소만 홈으로 바꾸면 보던 화면이 기록에 남아, 뒤로가 홈과 그 화면 사이를 맴돌고 앱을 나가지 못한다.
 */
export function reopensMenuPane(home: HomeScreen, menuPath: string | undefined): boolean {
  return home.menuHref !== '' && !isHomeScreen(home, home.id, menuPath);
}
