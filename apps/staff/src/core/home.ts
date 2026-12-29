// 앱을 켜면 항상 홈 — 하단 탭의 순서는 첫 화면을 정하지 않는다. 순수 함수.

export const HOME_HREF = '/mobile';
/** 네이티브 홈의 자리 id — 하단 탭의 홈과 같은 id 다. */
export const HOME_SCREEN_ID = 'home';

/** 네이티브 홈이 여는 주소 — 홈 첫 화면 하나뿐(`/mobile/...` 하위 화면은 웹). */
export function matchHome(path: string): { target: null } | null {
  return path === HOME_HREF ? { target: null } : null;
}

/** 홈이 뜨는 자리. 홈이 하단 탭에 없는 사람은 메뉴 자리(`menuPane`)에서 `menuHref` 로 연다(그때 고른 탭은 없다). */
export type HomeScreen = { id: string; menuHref: string };

export function homeScreen(tabs: readonly { id: string; href: string }[], menuPane: string, native = false): HomeScreen {
  // 네이티브 홈은 하단 탭에 없어도 제 자리를 갖는다.
  if (native) return { id: HOME_SCREEN_ID, menuHref: '' };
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

/**
 * 서버 스위치가 바뀌었을 때 홈 자리를 지금 바꿔도 되는가. 바꾸면 그 자리의 화면이 새로 만들어지므로, 하던 일이 있으면 끝날 때까지 미룬다.
 * `path` = 웹 홈 탭의 지금 주소(그 탭이 홈 자리가 아니거나 아직 안 열렸으면 undefined) — 하위 화면이면 쓰던 글이 있을 수 있다.
 * `sheet` = 바꾸면 사라질 웹 시트 · 통화가 떠 있다.
 */
export function homeCanSwitch(state: { toNative: boolean; path: string | undefined; sheet: boolean; keyboard: boolean }): boolean {
  if (state.sheet || state.keyboard) return false;
  return !state.toNative || state.path === undefined || state.path === HOME_HREF;
}

type HomeSeat = { active: string; opened: readonly string[]; tabs: readonly { id: string; href: string }[]; menuPane: string };

/**
 * 홈 자리를 바꾼 뒤의 화면 목록. `cleared` = 그 자리의 주소 · 시트 표시를 지울 자리들.
 * `menuHref` = 메뉴 자리를 이 주소로 새로 연다('' = 비움), null 이면 그대로 둔다.
 */
export function swapHome(state: HomeSeat & { toNative: boolean; /** 메뉴 자리의 지금 주소. */ menuPath: string | undefined }) {
  const web = homeScreen(state.tabs, state.menuPane);
  const native = homeScreen(state.tabs, state.menuPane, true);
  // 홈이 뜨는 메뉴 자리에 다른 화면이 있으면 그 화면은 홈이 아니다 — 건드리지 않는다.
  const webIsHome = web.menuHref === '' || state.menuPath === HOME_HREF;
  const from = state.toNative ? (webIsHome ? web.id : null) : native.id;
  const to = state.toNative ? native.id : web.id;
  const watching = from !== null && state.active === from;
  // 보고 있지 않은 웹 홈은 메뉴 자리를 뺏지 않고, 갈 때 연다.
  const seat = state.toNative || watching || web.menuHref === '' ? to : null;
  const opened = [...new Set(state.opened.flatMap((id) => (id !== from ? [id] : seat ? [seat] : [])))];
  const takesMenu = !state.toNative && watching && web.menuHref !== '';
  return {
    active: watching ? to : state.active,
    opened,
    cleared: [...new Set([...(from ? [from] : []), ...(takesMenu ? [to] : [])])],
    menuHref: takesMenu ? HOME_HREF : state.toNative && from === state.menuPane ? '' : null,
  };
}
